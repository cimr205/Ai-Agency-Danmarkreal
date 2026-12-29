import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';

export type TenantOffer = Tables<'tenant_offers'>;
export type TenantOfferInput = Pick<TenantOffer, 'name' | 'description' | 'target_customers' | 'not_included' | 'price_note' | 'unit_price' | 'price_unit'>;

const KEY = ['tenant-offers'];

/** What the company sells. RLS limits this to the user's own company. */
export function useTenantOffers() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const { data, error } = await supabase.from('tenant_offers').select('*').order('created_at');
      if (error) throw error;
      return data as TenantOffer[];
    },
  });
}

/** Saves a draft. The server sets who created it, and sends an edited approved offer back to draft. */
export function useSaveTenantOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, companyId, values }: { id?: string; companyId: string; values: TenantOfferInput }) => {
      const { error } = id
        ? await supabase.from('tenant_offers').update(values).eq('id', id)
        : await supabase.from('tenant_offers').insert({ ...values, company_id: companyId });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

/** Approve or withdraw. Only owners and company admins can approve: the server checks it. */
export function useSetTenantOfferStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'approved' | 'withdrawn' | 'draft' }) => {
      const { data, error } = await supabase.from('tenant_offers').update({ status }).eq('id', id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Offer not found');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteTenantOffer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('tenant_offers').delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Not allowed');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
