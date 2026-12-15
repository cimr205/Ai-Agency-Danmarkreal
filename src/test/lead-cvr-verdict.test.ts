import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cvrVerdict, type CvrEnrichment } from '../../supabase/functions/_shared/leadCvr';
import { inLeadView, leadVerdict } from '@/hooks/api/useLeadGen';

const matched = (over: Record<string, unknown> = {}): CvrEnrichment => ({
  status: 'matched', cvr: '11111111', name: 'Holm Tømrer ApS', matched_on: ['website_cvr', 'domain'],
  advertising_protected: false, company_status: 'ACTIVE', phone: { status: 'none' }, owners: [], owners_unknown: false,
  industry: 'Tømrer- og bygningssnedkervirksomhed', town: '8000 Aarhus C', fetched_at: '2026-12-12T00:00:00Z',
  source: 'cvrlookup.dk', ...over,
} as CvrEnrichment);
const search = { terms: ['tømrer', 'tømrerfirma', 'snedker'], city: 'Aarhus', allVariants: true };

describe('cvrVerdict', () => {
  it('verifies an active, unprotected company of the right trade in the town', () => {
    expect(cvrVerdict(matched(), search)).toEqual({ status: 'verified' });
    expect(cvrVerdict(matched({ town: '8000 Aarhus C' }), { ...search, city: undefined })).toEqual({ status: 'verified' });
  });

  it('rejects what must not or cannot be contacted for this search', () => {
    expect(cvrVerdict(matched({ advertising_protected: true }), search)).toEqual({ status: 'rejected', reason: 'advertising_protected' });
    expect(cvrVerdict(matched({ company_status: 'DISSOLVED' }), search)).toEqual({ status: 'rejected', reason: 'inactive' });
    expect(cvrVerdict(matched({ industry: 'Reklamebureauer' }), search)).toEqual({ status: 'rejected', reason: 'other_industry' });
  });

  it('never verifies, but never hides, what the register cannot settle', () => {
    expect(cvrVerdict(matched({ advertising_protected: null }), search)).toEqual({ status: 'unconfirmed', reason: 'protection_unknown' });
    expect(cvrVerdict(matched({ town: '8260 Viby J' }), search)).toEqual({ status: 'unconfirmed', reason: 'other_town' });
    expect(cvrVerdict({ status: 'no_match', fetched_at: 'x', source: 'cvrlookup.dk' }, search)).toEqual({ status: 'unconfirmed', reason: 'no_match' });
    expect(cvrVerdict({ status: 'ambiguous', fetched_at: 'x', source: 'cvrlookup.dk' }, search)).toEqual({ status: 'unconfirmed', reason: 'ambiguous' });
  });

  it('only the user\'s own words never reject for the industry', () => {
    expect(cvrVerdict(matched({ industry: 'Reklamebureauer' }), { ...search, allVariants: false }))
      .toEqual({ status: 'unconfirmed', reason: 'industry_unclear' });
  });

  it('has no verdict while the register cannot answer', () => {
    expect(cvrVerdict({ status: 'unavailable', reason: 'rate_limited' }, search)).toBeNull();
  });
});

describe('page grouping', () => {
  const r = (verdict: unknown) => ({ metadata: verdict === undefined ? {} : { cvr_verdict: verdict } });

  it('reads the verdict, and treats anything else as being checked', () => {
    expect(leadVerdict(r({ status: 'verified' }))).toEqual({ group: 'verified', reason: null });
    expect(leadVerdict(r({ status: 'rejected', reason: 'inactive' }))).toEqual({ group: 'rejected', reason: 'inactive' });
    expect(leadVerdict(r(undefined)).group).toBe('checking');
    expect(leadVerdict(r({ status: 'weird' })).group).toBe('checking');
    expect(leadVerdict({ metadata: null }).group).toBe('checking');
  });

  it('shows verified and unchecked leads by default, never the rejected', () => {
    expect(inLeadView(r({ status: 'verified' }), 'quality')).toBe(true);
    expect(inLeadView(r(undefined), 'quality')).toBe(true);
    expect(inLeadView(r({ status: 'unconfirmed', reason: 'no_match' }), 'quality')).toBe(false);
    expect(inLeadView(r({ status: 'rejected', reason: 'inactive' }), 'quality')).toBe(false);
    expect(inLeadView(r({ status: 'rejected', reason: 'inactive' }), 'rejected')).toBe(true);
    expect(inLeadView(r({ status: 'rejected', reason: 'inactive' }), 'all')).toBe(true);
  });

  it('has a label for every view and reason, in every language', () => {
    const keys = ['view_quality', 'view_verified', 'view_checking', 'view_unconfirmed', 'view_rejected', 'view_all', 'emptyView',
      ...['no_match', 'ambiguous', 'other_town', 'industry_unclear', 'protection_unknown', 'advertising_protected', 'inactive', 'other_industry']
        .map((reason) => `reason_${reason}`)];
    for (const lang of ['en', 'da', 'de']) {
      const verdict = JSON.parse(readFileSync(`src/messages/${lang}.json`, 'utf8')).leadGen.verdict;
      for (const key of keys) expect(verdict[key], `${lang}: ${key}`).toBeTruthy();
    }
  });
});

describe('lead-gen-api CVR worker (source guards)', () => {
  const src = readFileSync('supabase/functions/lead-gen-api/index.ts', 'utf8');

  it('checks every lead, spread over runs, and stores the verdict', () => {
    expect(src).toMatch(/const CVR_MAX_RUNS = 24;/);
    expect(src).toContain('metadata.cvr_verdict = verdict');
    expect(src).toContain('startCvrWorker(sessionId, companyId, 0, { terms: queryVariants, allVariants: true })');
  });

  it('goes on after its own minute budget runs out, but not after the provider refuses', () => {
    expect(src).toContain('waitForBudget = result.reason === "budget_denied";');
    expect(src).toContain('if (left > 0 && (stopped ? waitForBudget : done > 0))');
  });

  it('a lookup started from the page never rejects for the industry', () => {
    expect(src).toContain('return { terms: [normalizeUserQuery(session.query), niche].filter(Boolean), city, allVariants: false };');
  });
});
