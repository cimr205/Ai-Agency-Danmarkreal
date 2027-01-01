import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { allRows } from '@/lib/allRows';

export function useTasks(opts: { archived?: boolean } = {}) {
  const archived = opts.archived ?? false;
  return useQuery({
    queryKey: ['tasks', { archived }],
    queryFn: async () => {
      // Every page: a fixed limit silently hid tasks past the thousandth.
      return allRows((from, to) => supabase
        .from('tasks')
        .select('*, assigned_profile:profiles!tasks_assigned_to_fkey(full_name, email), related:customers!tasks_lead_id_fkey(id, name, record_type)')
        .eq('archived', archived)
        .order('due_date', { ascending: true, nullsFirst: false })
        .order('id')
        .range(from, to));
    },
  });
}

const TASK_SELECT = '*, assigned_profile:profiles!tasks_assigned_to_fkey(full_name, email), related:customers!tasks_lead_id_fkey(id, name, record_type)';

export type TaskView = 'today' | 'overdue' | 'upcoming' | 'mine' | 'all' | 'completed' | 'archived';
export type TaskFilters = { view: TaskView; search?: string; assignee?: string; priority?: string; userId?: string };

// The filter methods used here. Typed by hand: the generated builder types recurse too deeply as a generic.
type Chain = { eq(c: string, v: unknown): Chain; gt(c: string, v: string): Chain; lt(c: string, v: string): Chain; or(f: string): Chain; ilike(c: string, p: string): Chain };

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The task page's views, applied in the database so only one page of rows is downloaded. */
export function applyView<Q>(query: Q, { view, search, assignee, priority, userId }: TaskFilters): Q {
  const done = (c: Chain) => c as unknown as Q;
  let q = (query as unknown as Chain).eq('archived', view === 'archived');
  if (search) q = q.ilike('title', `%${search.replace(/[\\%_]/g, '\\$&')}%`);
  if (assignee) q = q.eq('assigned_to', assignee);
  if (priority) q = q.eq('priority', priority);
  if (view === 'archived') return done(q);
  if (view === 'completed') return done(q.eq('status', 'completed'));
  q = q.or('status.is.null,status.neq.completed');
  if (view === 'mine') return done(q.eq('assigned_to', userId ?? '00000000-0000-0000-0000-000000000000'));
  // due_date is a date without a time, so compare with the viewer's calendar day.
  // A UTC timestamp would name yesterday just after midnight in Denmark.
  const today = localDate(new Date());
  if (view === 'today') return done(q.eq('due_date', today));
  if (view === 'overdue') return done(q.lt('due_date', today));
  if (view === 'upcoming') return done(q.gt('due_date', today));
  return done(q);
}

export function useTaskPage(filters: TaskFilters, page: number, pageSize: number) {
  return useQuery({
    queryKey: ['tasks', 'page', filters, page, pageSize],
    queryFn: async () => {
      const { data, error, count } = await applyView(supabase.from('tasks').select(TASK_SELECT, { count: 'exact' }), filters)
        .order('due_date', { ascending: true, nullsFirst: false })
        .order('id')
        .range(page * pageSize, (page + 1) * pageSize - 1);
      // Asking past the end (the last row on a page was just deleted) is not a failure.
      if (error?.code === 'PGRST103') return { rows: [], total: 0 };
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
    placeholderData: keepPreviousData,
  });
}

export function useTaskCounts(userId?: string) {
  return useQuery({
    queryKey: ['tasks', 'counts', userId],
    queryFn: async () => {
      const views = ['today', 'overdue', 'upcoming', 'mine', 'all', 'completed'] as const;
      const counts = await Promise.all(views.map(async (view) => {
        const { count, error } = await applyView(supabase.from('tasks').select('id', { count: 'exact', head: true }), { view, userId });
        if (error) throw error;
        return [view, count ?? 0] as const;
      }));
      return Object.fromEntries(counts) as Record<(typeof views)[number], number>;
    },
  });
}

export function useTeamProfiles() {
  return useQuery({
    queryKey: ['team-profiles'],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return [];
      const { data: profile } = await supabase.from('profiles').select('company_id').eq('user_id', session.user.id).single();
      if (!profile?.company_id) return [];
      const { data, error } = await supabase.from('profiles').select('user_id, full_name, email, avatar_url, created_at').eq('company_id', profile.company_id);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title: string; description?: string; due_date?: string; priority?: string; assigned_to?: string; lead_id?: string; deal_id?: string }) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');
      const { data: profile } = await supabase
        .from('profiles')
        .select('company_id')
        .eq('user_id', session.user.id)
        .single();
      if (!profile?.company_id) throw new Error('No company');
      const { data, error } = await supabase
        .from('tasks')
        // Unassigned tasks default to the creator, otherwise "Mine" never shows
        // the tasks you just made.
        .insert({ ...input, assigned_to: input.assigned_to || session.user.id, company_id: profile.company_id, created_by: session.user.id })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data: input }: { id: string; data: Record<string, unknown> }) => {
      // A status change must keep completed_at in step (QA RC-020): it was only
      // set by the bulk action, so tasks completed one by one had no timestamp.
      const updateData = 'status' in input && !('completed_at' in input)
        ? { ...input, completed_at: input.status === 'completed' ? new Date().toISOString() : null }
        : input;
      const { data, error } = await supabase
        .from('tasks')
        .update(updateData)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('tasks')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}

export function useBulkUpdateTasks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, data: updateData }: { ids: string[]; data: Record<string, unknown> }) => {
      const { error } = await supabase.from('tasks').update(updateData).in('id', ids);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}

export function useBulkDeleteTasks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const { error } = await supabase.from('tasks').delete().in('id', ids);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });
}
