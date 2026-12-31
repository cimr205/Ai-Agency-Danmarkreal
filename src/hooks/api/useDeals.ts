import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';
import { allRows } from '@/lib/allRows';

type DealStage = string;

export type DealWithCustomer = Tables<'deals'> & { customers: Pick<Tables<'customers'>, 'name'> | null };

export function useDeals({ enabled = true } = {}) {
  return useQuery({
    enabled,
    queryKey: ['deals'],
    queryFn: async () => {
      const data = await allRows((from, to) => supabase
        .from('deals')
        .select('*, customers!deals_customer_id_fkey(name)')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data as unknown as DealWithCustomer[];
    },
  });
}

export function useCreateDeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { title: string; value: number; stage?: DealStage; customer_id?: string; expected_close_date?: string; notes?: string }) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');
      const { data: profile } = await supabase
        .from('profiles')
        .select('company_id')
        .eq('user_id', session.user.id)
        .single();
      if (!profile?.company_id) throw new Error('No company');
      const { data, error } = await supabase
        .from('deals')
        .insert({ ...input, company_id: profile.company_id, created_by: session.user.id })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['pipeline-summary'] });
    },
  });
}

export function useUpdateDeal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; stage?: DealStage; notes?: string; expected_close_date?: string | null; title?: string; value?: number; customer_id?: string | null }) => {
      const { stage, ...fieldUpdates } = updates;
      if (stage) {
        const { error: transitionError } = await supabase.rpc('transition_deal_stage', {
          p_deal_id: id,
          p_target_stage: stage,
        });
        if (transitionError) throw transitionError;
      }
      if (Object.keys(fieldUpdates).length) {
        const { error: updateError } = await supabase.from('deals').update(fieldUpdates).eq('id', id);
        if (updateError) throw updateError;
      }
      const { data, error } = await supabase
        .from('deals')
        .select('*, customers!deals_customer_id_fkey(name)')
        .eq('id', id)
        .single();
      if (error) throw error;
      return data as unknown as DealWithCustomer;
    },
    // Also after a failure: the stage and the fields are two writes, so the
    // first may have been saved even though the mutation as a whole failed.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['deals'] });
      qc.invalidateQueries({ queryKey: ['pipeline-summary'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });
}

export function usePipelineSummary() {
  return useQuery({
    queryKey: ['pipeline-summary'],
    queryFn: async () => {
      const data = await allRows((from, to) => supabase
        .from('deals')
        .select('stage, value')
        .order('id')
        .range(from, to));
      const stages: Record<string, { count: number; value: number }> = {};
      data.forEach(d => {
        if (!stages[d.stage]) stages[d.stage] = { count: 0, value: 0 };
        stages[d.stage].count++;
        stages[d.stage].value += Number(d.value || 0);
      });
      return stages;
    },
  });
}
