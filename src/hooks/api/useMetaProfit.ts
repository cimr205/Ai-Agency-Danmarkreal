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

/** The last `days` Danish calendar days, today included, as the database counts them. */
export function copenhagenPeriod(days: number, now = new Date()) {
  const to = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Copenhagen' }).format(now);
  // Calendar arithmetic in UTC: no day is 23 or 25 hours long there.
  const from = new Date(`${to}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { p_from: from.toISOString().slice(0, 10), p_to: to };
}

export function useMetaProfit(accountId: string | undefined, days: number) {
  return useQuery({
    queryKey: ['meta-profit', accountId, days],
    enabled: !!accountId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_meta_profit', {
        p_account_id: accountId!, ...copenhagenPeriod(days),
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
