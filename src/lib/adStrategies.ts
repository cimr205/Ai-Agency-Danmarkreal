// The strategy catalogue the customer chooses from. "evidence" says how the
// idea is backed, never that it will work for this company. Sources were
// collected 2026-12-28.

export type Evidence = 'test' | 'platform' | 'practitioner';

export interface AdStrategy {
  id: string;
  /** true: the engine can run it; false: advice only */
  automated: boolean;
  evidence: Evidence;
  source: string;
}

const META_GUIDE = 'https://en-gb.facebook.com/business/ads/performance-marketing';

export const AD_STRATEGIES: AdStrategy[] = [
  { id: 'scale_winner', automated: true, evidence: 'practitioner', source: 'https://www.jonloomer.com/qvt/how-to-increase-facebook-ads-budget/' },
  { id: 'stop_loss', automated: true, evidence: 'practitioner', source: 'https://www.jonloomer.com/facebook-automated-rules/' },
  { id: 'protect_efficiency', automated: true, evidence: 'practitioner', source: 'https://www.jonloomer.com/facebook-automated-rules/' },
  { id: 'consolidation', automated: false, evidence: 'platform', source: META_GUIDE },
  { id: 'creative_diversification', automated: false, evidence: 'platform', source: META_GUIDE },
  { id: 'advantage_plus', automated: false, evidence: 'test', source: 'https://about.fb.com/news/2022/08/introducing-new-automation-tools-to-increase-sales-and-drive-growth/' },
  { id: 'retargeting', automated: false, evidence: 'test', source: 'https://www.gsb.stanford.edu/faculty-research/working-papers/experimental-investigation-effects-retargeted-advertising-role' },
  { id: 'dayparting', automated: false, evidence: 'practitioner', source: 'https://www.jonloomer.com/facebook-ad-scheduling/' },
  { id: 'revenue_scaling', automated: false, evidence: 'platform', source: META_GUIDE },
];
