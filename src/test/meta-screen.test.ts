import { describe, expect, it } from 'vitest';
import { campaignAdvice } from '@/components/marketing/meta/campaignAdvice';
import { dailySeries, type MetaCampaignSummary } from '@/hooks/api/useMetaAdsData';
import { campaignSummary, conversionCount } from '../../supabase/functions/_shared/metaInsights';

const campaign = (over: Partial<MetaCampaignSummary>): MetaCampaignSummary => ({
  id: '1', metaCampaignId: 'm1', name: 'A', status: 'ACTIVE', effectiveStatus: 'ACTIVE', objective: null,
  spend: 100, impressions: 5000, clicks: 200, ctr: 4, cpc: 0.5, conversions: 5, trend: 'flat', ...over,
});

describe('campaignAdvice', () => {
  it('flags only running campaigns with a problem', () => {
    expect(campaignAdvice([
      campaign({ id: 'ok' }),
      campaign({ id: 'paused', effectiveStatus: 'PAUSED', impressions: 0 }),
      campaign({ id: 'silent', impressions: 0, spend: 0 }),
      campaign({ id: 'ignored', ctr: 0.2 }),
      campaign({ id: 'noleads', conversions: 0 }),
    ]).map((a) => [a.campaignId, a.kind])).toEqual([['ignored', 'lowCtr'], ['noleads', 'noConversions'], ['silent', 'noDelivery']]);
  });
});

describe('dailySeries', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  const row = (insight_date: string, spend: number, currency: string) => ({ insight_date, spend, currency, clicks: 10, conversions: 1 });

  it('fills every day and never adds two currencies together', () => {
    const result = dailySeries([row('2027-01-10', 100, 'DKK'), row('2027-01-10', 5, 'USD'), row('2026-12-01', 900, 'DKK')], 7, now);
    expect(result.days).toHaveLength(7);
    expect(result.days[6]).toEqual({ date: '2027-01-10', clicks: 20, conversions: 2, spend: 100 });
    expect(result).toMatchObject({ hasData: true, currency: 'DKK', clicks: 20, conversions: 2 });
  });

  it('reports no data when nothing falls in the period', () => {
    expect(dailySeries([], 7, now).hasData).toBe(false);
  });
});

describe('Meta insight helpers', () => {
  it('counts lead and purchase actions', () => {
    expect(conversionCount([{ action_type: 'link_click', value: '9' }, { action_type: 'lead', value: '2' }])).toBe(2);
    expect(conversionCount(undefined)).toBe(0);
  });

  it('summarises real figures per campaign, highest spend first', () => {
    const text = campaignSummary(
      [
        { meta_campaign_id: 'a', name: 'Quiet', objective: null, effective_status: 'PAUSED', currency: 'DKK' },
        { meta_campaign_id: 'b', name: 'Busy', objective: 'OUTCOME_TRAFFIC', effective_status: 'ACTIVE', currency: 'DKK' },
      ],
      [{ campaign_id: 'b', spend: 50, impressions: 1000, clicks: 20, conversions: 1 }],
    ).split('\n');
    expect(text[0]).toContain('Busy: ACTIVE, OUTCOME_TRAFFIC, spend 50.00 DKK');
    expect(text[0]).toContain('CTR 2.00%, CPC 2.50');
    expect(text[1]).toContain('no delivery in the last 30 days');
  });
});
