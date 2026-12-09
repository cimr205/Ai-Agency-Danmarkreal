import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { getMyCompanyId, getSessionUserId } from '@/lib/sessionContext';

export function usePipelineStages() {
  return useQuery({
    queryKey: ['pipeline-stages'],
    queryFn: async () => {
      const companyId = await getMyCompanyId();
      if (!companyId) return [];
      const { data, error } = await supabase
        .from('pipeline_stages')
        .select('*')
        .eq('company_id', companyId)
        .order('order_index', { ascending: true });
      if (error) throw error;
      return data || [];
    },
  });
}

export function useCreatePipelineStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; color: string; order_index: number }) => {
      const companyId = await getMyCompanyId();
      if (!companyId) throw new Error('No company');
      const { data, error } = await supabase
        .from('pipeline_stages')
        .insert({ ...input, company_id: companyId })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pipeline-stages'] }),
  });
}

export function useUpdatePipelineStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data: updateData }: { id: string; data: { name?: string; color?: string; order_index?: number } }) => {
      const { error } = await supabase.from('pipeline_stages').update(updateData).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pipeline-stages'] }),
  });
}

export function useDeletePipelineStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('pipeline_stages').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pipeline-stages'] }),
  });
}
