import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { computeOutcomeStats, type CallRow } from '@/lib/callOutcomeStats';

/** Call outcomes for the company's leads in the last `days` days. RLS limits it to the user's company. */
export function useCallOutcomeStats(days = 30) {
  return useQuery({
    queryKey: ['call-outcome-stats', days],
    queryFn: async () => {
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      const { data, error } = await supabase
        .from('power_dialer_calls')
        .select('lead_id, outcome, dialed_at, lead:customers!power_dialer_calls_lead_id_fkey(tags)')
        .gte('dialed_at', since)
        .order('dialed_at', { ascending: false })
        .limit(5000);
      if (error) throw error;
      const rows = (data ?? []) as unknown as CallRow[];
      return { stats: computeOutcomeStats(rows), truncated: rows.length >= 5000 };
    },
    staleTime: 60_000,
  });
}
