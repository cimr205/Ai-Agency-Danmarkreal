import { useQuery, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { allRows, allRowsIn } from '@/lib/allRows';

// Reads the tables `supabase/functions/meta-sync/index.ts` already populates
// (meta_campaigns, meta_daily_insights) — the sync pipeline is real, only the
// UI never read from it. Aggregation (spend/ctr/cpc/conversions over the
// trailing 30 days, week-over-week trend) happens client-side, same pattern
// as useDashboard.ts, since this is a read-only summary with no atomicity
// requirement.

export interface MetaCampaignSummary {
  id: string;
  metaCampaignId: string;
  name: string;
  status: string | null;
  effectiveStatus: string | null;
  objective: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number;
  conversions: number;
  trend: 'up' | 'down' | 'flat';
  /** The ad account's currency; Meta reports its money in it. */
  currency?: string | null;
}

const WINDOW_DAYS = 30;

/** Everything on the Meta screen that a sync, connect, disconnect or publish can change. */
export function refreshMetaData(queryClient: QueryClient) {
  for (const key of ['meta-campaigns', 'campaign-attribution', 'meta-overview', 'meta-performance', 'meta-manage', 'meta-manage-accounts', 'meta-report', 'meta-publish-options']) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export function useMetaCampaigns() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ['meta-campaigns', profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async (): Promise<MetaCampaignSummary[]> => {
      const companyId = profile!.company_id!;

      const campaigns = await allRows((from, to) => supabase
        .from('meta_campaigns')
        .select('id, meta_campaign_id, name, status, effective_status, objective, meta_ad_accounts(currency)')
        .eq('company_id', companyId)
        .order('name', { ascending: true })
        .order('id')
        .range(from, to));
      if (!campaigns.length) return [];

      const since = new Date(Date.now() - WINDOW_DAYS * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const midpoint = new Date(Date.now() - (WINDOW_DAYS / 2) * 24 * 3600 * 1000).toISOString().slice(0, 10);

      const insights = await allRows((from, to) => supabase
        .from('meta_daily_insights')
        .select('campaign_id, insight_date, spend, impressions, clicks, conversions')
        .eq('company_id', companyId)
        .eq('level', 'ad')
        .gte('insight_date', since)
        .order('id')
        .range(from, to));

      return campaigns.map((c) => {
        const rows = insights.filter((i) => i.campaign_id === c.meta_campaign_id);
        const recent = rows.filter((r) => r.insight_date >= midpoint);
        const earlier = rows.filter((r) => r.insight_date < midpoint);
        const sum = (list: typeof rows, key: 'spend' | 'impressions' | 'clicks' | 'conversions') =>
          list.reduce((s, r) => s + Number(r[key] ?? 0), 0);

        const spend = sum(rows, 'spend');
        const impressions = sum(rows, 'impressions');
        const clicks = sum(rows, 'clicks');
        const conversions = sum(rows, 'conversions');
        const recentSpend = sum(recent, 'spend');
        const earlierSpend = sum(earlier, 'spend');

        return {
          id: c.id,
          metaCampaignId: c.meta_campaign_id,
          name: c.name,
          status: c.status,
          effectiveStatus: c.effective_status,
          objective: c.objective,
          currency: (c.meta_ad_accounts as { currency: string | null } | null)?.currency ?? null,
          spend,
          impressions,
          clicks,
          ctr: impressions > 0 ? (clicks / impressions) * 100 : 0,
          cpc: clicks > 0 ? spend / clicks : 0,
          conversions,
          trend: recentSpend > earlierSpend * 1.05 ? 'up' : recentSpend < earlierSpend * 0.95 ? 'down' : 'flat',
        };
      });
    },
    staleTime: 60_000,
  });
}

export interface CampaignAttribution {
  campaignId: string;
  leads: number;
  qualified: number;
  deals: number;
  won: number;
  revenue: number;
}

// Real campaign -> leads -> qualified -> deals -> won -> revenue chain, built
// from data that already exists (customers.campaign_id, which
// convert_lead_to_deal already copies from lead to the resulting customer
// row — see 20260901000001_atomic_lead_conversion.sql). No new backend
// columns; this is a client-side join the same way useDashboard.ts already
// aggregates client-side. Counts leads once (record_type='lead' rows only)
// to avoid double-counting the post-conversion customer row that shares the
// same campaign_id.
export function useCampaignAttribution() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ['campaign-attribution', profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async (): Promise<Record<string, CampaignAttribution>> => {
      const companyId = profile!.company_id!;
      const customers = await allRows((from, to) => supabase
        .from('customers')
        .select('id, campaign_id, record_type, status')
        .eq('company_id', companyId)
        .not('campaign_id', 'is', null)
        .order('id')
        .range(from, to));

      const customerCampaignMap = new Map<string, string>();
      const customerIds: string[] = [];
      customers.forEach((c) => {
        if (c.record_type === 'customer' && c.campaign_id) {
          customerCampaignMap.set(c.id, c.campaign_id);
          customerIds.push(c.id);
        }
      });

      const deals = await allRowsIn<{ customer_id: string | null; stage: string; value: number }>(customerIds, (ids, from, to) =>
        supabase.from('deals').select('customer_id, stage, value').in('customer_id', ids).order('id').range(from, to));

      const result: Record<string, CampaignAttribution> = {};
      const ensure = (id: string) => (result[id] ??= { campaignId: id, leads: 0, qualified: 0, deals: 0, won: 0, revenue: 0 });

      customers.forEach((c) => {
        if (!c.campaign_id || c.record_type !== 'lead') return;
        const bucket = ensure(c.campaign_id);
        bucket.leads++;
        if (c.status === 'qualified' || c.status === 'customer') bucket.qualified++;
      });

      deals.forEach((d) => {
        if (!d.customer_id) return;
        const campaignId = customerCampaignMap.get(d.customer_id);
        if (!campaignId) return;
        const bucket = ensure(campaignId);
        bucket.deals++;
        if (d.stage === 'won') {
          bucket.won++;
          bucket.revenue += Number(d.value || 0);
        }
      });

      return result;
    },
    staleTime: 60_000,
  });
}

export interface MetaPerformance {
  hasData: boolean;
  clicks: number;
  conversions: number;
  /** Currency of the spend series. Accounts in other currencies are left out of it. */
  currency: string | null;
  days: { date: string; clicks: number; conversions: number; spend: number }[];
}

/** One point per calendar day, so days without delivery show as zero. */
export function dailySeries(
  rows: { insight_date: string; clicks: number; conversions: number; spend: number; currency: string | null }[],
  days: number,
  now = new Date(),
): MetaPerformance {
  const byCurrency = new Map<string, number>();
  rows.forEach((r) => { if (r.currency) byCurrency.set(r.currency, (byCurrency.get(r.currency) ?? 0) + Number(r.spend)); });
  const currency = [...byCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const series = Array.from({ length: days }, (_, i) => ({
    date: new Date(now.getTime() - (days - 1 - i) * 24 * 3600 * 1000).toISOString().slice(0, 10),
    clicks: 0, conversions: 0, spend: 0,
  }));
  const byDate = new Map(series.map((d) => [d.date, d]));
  let hasData = false;
  rows.forEach((r) => {
    const point = byDate.get(r.insight_date);
    if (!point) return;
    hasData = true;
    point.clicks += Number(r.clicks);
    point.conversions += Number(r.conversions);
    if (r.currency === currency) point.spend += Number(r.spend);
  });

  return {
    hasData,
    currency,
    clicks: series.reduce((s, d) => s + d.clicks, 0),
    conversions: series.reduce((s, d) => s + d.conversions, 0),
    days: series,
  };
}

export function useMetaPerformance(days: number) {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ['meta-performance', profile?.company_id, days],
    enabled: !!profile?.company_id,
    queryFn: async (): Promise<MetaPerformance> => {
      const since = new Date(Date.now() - (days - 1) * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const rows = await allRows((from, to) => supabase
        .from('meta_daily_insights')
        .select('insight_date, clicks, conversions, spend, meta_ad_accounts(currency)')
        .eq('company_id', profile!.company_id!)
        .eq('level', 'ad')
        .gte('insight_date', since)
        .order('id')
        .range(from, to));
      return dailySeries(rows.map((r) => ({ ...r, currency: (r.meta_ad_accounts as { currency: string | null } | null)?.currency ?? null })), days);
    },
    staleTime: 60_000,
  });
}
