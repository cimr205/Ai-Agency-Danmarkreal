import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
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
