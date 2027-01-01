import type { MetaCampaignSummary } from "@/hooks/api/useMetaAdsData";

export type AdviceKind = "noConversions" | "lowCtr" | "noDelivery";
export interface Advice { campaignId: string; campaignName: string; kind: AdviceKind }

/** Plain rules on the last 30 days of synced figures, for running campaigns only. */
export function campaignAdvice(campaigns: MetaCampaignSummary[], limit = 5): Advice[] {
  return campaigns
    .filter((c) => (c.effectiveStatus ?? c.status) === "ACTIVE")
    .sort((a, b) => b.spend - a.spend)
    .flatMap((c) => {
      const kind: AdviceKind | null = c.impressions === 0 ? "noDelivery"
        : c.impressions >= 1000 && c.ctr < 0.8 ? "lowCtr"
        : c.clicks >= 100 && c.conversions === 0 ? "noConversions"
        : null;
      return kind ? [{ campaignId: c.id, campaignName: c.name, kind }] : [];
    })
    .slice(0, limit);
}
