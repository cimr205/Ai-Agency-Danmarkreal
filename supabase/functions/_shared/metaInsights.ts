// Reading Meta's insight rows. No URL imports: the tests load this file directly.

type Action = { action_type?: string; value?: unknown };

/** "lead" and "purchase" are Meta's own de-duplicated totals; their sub-types would count twice. */
export function conversionCount(actions: unknown): number {
  if (!Array.isArray(actions)) return 0;
  return (actions as Action[])
    .filter((a) => a.action_type === "lead" || a.action_type === "purchase")
    .reduce((sum, a) => sum + (Number(a.value) || 0), 0);
}

export interface InsightRow { campaign_id: string | null; spend: number; impressions: number; clicks: number; conversions: number }
export interface CampaignRow { meta_campaign_id: string; name: string; objective: string | null; effective_status: string | null; currency: string | null }

/** One line of real figures per campaign, for the analyst prompt. Highest spend first. */
export function campaignSummary(campaigns: CampaignRow[], insights: InsightRow[], limit = 40): string {
  const totals = new Map<string, InsightRow>();
  for (const row of insights) {
    const key = String(row.campaign_id);
    const t = totals.get(key) ?? { campaign_id: key, spend: 0, impressions: 0, clicks: 0, conversions: 0 };
    t.spend += Number(row.spend) || 0;
    t.impressions += Number(row.impressions) || 0;
    t.clicks += Number(row.clicks) || 0;
    t.conversions += Number(row.conversions) || 0;
    totals.set(key, t);
  }
  return campaigns
    .map((c) => ({ c, t: totals.get(c.meta_campaign_id) }))
    .sort((a, b) => (b.t?.spend ?? 0) - (a.t?.spend ?? 0))
    .slice(0, limit)
    .map(({ c, t }) => {
      const head = `- ${c.name}: ${c.effective_status ?? "unknown"}, ${c.objective ?? "unknown objective"}`;
      if (!t) return `${head}, no delivery in the last 30 days`;
      const ctr = t.impressions ? (t.clicks / t.impressions) * 100 : 0;
      const cpc = t.clicks ? t.spend / t.clicks : 0;
      return `${head}, spend ${t.spend.toFixed(2)} ${c.currency ?? ""}, ${t.impressions} impressions, ${t.clicks} clicks, CTR ${ctr.toFixed(2)}%, CPC ${cpc.toFixed(2)}, ${t.conversions} leads/purchases`;
    })
    .join("\n");
}
