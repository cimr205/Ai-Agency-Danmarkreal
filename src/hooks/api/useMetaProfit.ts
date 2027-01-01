import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface ProfitFigures {
  spend: number;
  leads: number;
  invoices: number;
  revenue: number;
  costs: number;
  missing_costs: number;
  other_currency: number;
}

export interface ProfitRow extends ProfitFigures {
  ad_id: string;
  ad_name: string;
  campaign_id: string | null;
  campaign_name: string | null;
}

export interface ProfitInvoice {
  id: string;
  number: string;
  paid_at: string | null;
  ad_id: string;
  revenue: number;
  currency: string;
  cost: number | null;
}

export interface MetaProfitResult {
  currency: string | null;
  spend_from: string | null;
  rows: ProfitRow[];
  invoices: ProfitInvoice[];
}

export function useMetaProfit(accountId: string | undefined, days: number) {
  return useQuery({
    queryKey: ['meta-profit', accountId, days],
    enabled: !!accountId,
    queryFn: async () => {
      const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toLocaleDateString('sv-SE');
      const { data, error } = await supabase.rpc('get_meta_profit', {
        p_account_id: accountId!, p_from: day(days - 1), p_to: day(0),
      });
      if (error) throw error;
      return data as unknown as MetaProfitResult;
    },
  });
}

export function useSetInvoiceCost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ invoiceId, amount }: { invoiceId: string; amount: number | null }) => {
      const { error } = await supabase.rpc('set_invoice_cost', { p_invoice_id: invoiceId, p_amount: amount as number });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['meta-profit'] }),
  });
}
