import { describe, expect, it } from 'vitest';
import { estimateTotal, filterListings, portalShareUrl, privacyLink, utmFrom, utmQuery, type PortalListing } from '@/lib/portal';
import { allRows } from '../../supabase/functions/_shared/portalPaging';
import { portalSitemap } from '../../supabase/functions/_shared/portalSitemap';
import { parseSubmission, publicResponse } from '../../supabase/functions/_shared/inboundForm';

describe('offer portal', () => {
  it('rounds net and VAT the way the database does', () => {
    expect(estimateTotal(40, 25, 10)).toBe(500);
    expect(estimateTotal(0.1, 25, 3)).toBe(0.38);
    expect(estimateTotal(20.15, 25, 0.5)).toBe(12.6);
    expect(estimateTotal(1, 25, 10_001)).toBeNull();
    expect(estimateTotal(null, 25, 1)).toBeNull();
    expect(estimateTotal(40, 25, Number.NaN)).toBeNull();
  });
  it('filters by city and words', () => {
    const rows = [{ offer_name: 'Vinduer', offer_description: '', company_name: 'A', category: 'Rengøring', city: 'Roskilde' },
      { offer_name: 'Maling', offer_description: '', company_name: 'B', category: 'Maler', city: 'Køge' }] as PortalListing[];
    expect(filterListings(rows, 'rengør', '').map((r) => r.company_name)).toEqual(['A']);
    expect(filterListings(rows, '', 'Køge').map((r) => r.company_name)).toEqual(['B']);
  });
  it('gives every company a shareable page on our site, with a privacy page when it has none', () => {
    expect(portalShareUrl('firma-abc123')).toBe('https://www.aiagencydanmark.dk/da/tilbud/firma-abc123');
    expect(privacyLink({ slug: 'firma-abc123', privacy_url: '' }, 'da')).toBe('/da/tilbud/firma-abc123/privatliv');
    expect(privacyLink({ slug: 'x', privacy_url: 'https://own.test/p' }, 'da')).toBe('https://own.test/p');
  });
  it('lists the portal, each company once and each offer in the sitemap', () => {
    const xml = portalSitemap('https://www.aiagencydanmark.dk/', [{ slug: 'a-1', offer_id: 'o1' }, { slug: 'a-1', offer_id: 'o2' }]);
    expect(xml.match(/<loc>/g)).toHaveLength(4);
    expect(xml).toContain('<loc>https://www.aiagencydanmark.dk/da/tilbud/a-1/o2</loc>');
  });
  it('reads every page of listings, not just the first', async () => {
    const all = [1, 2, 3, 4, 5];
    expect(await allRows(async (from, to) => ({ data: all.slice(from, to + 1), error: null }), 2)).toEqual(all);
    await expect(allRows(async () => ({ data: null, error: new Error('down') }))).rejects.toThrow('down');
  });
  it('carries only campaign parameters to the next page', () => {
    expect(utmQuery('?utm_source=facebook&x=1')).toBe('?utm_source=facebook');
    expect(utmQuery('?x=1')).toBe('');
  });
  it('keeps only campaign parameters from the address', () => {
    expect(utmFrom('?utm_source=google&utm_campaign=x&email=a@b.dk')).toEqual({ source: 'google', campaign: 'x' });
  });
  it('accepts a portal request without a form key, and refuses a malformed one', () => {
    const body = { portal: { slug: 'firma-abc123', offer_id: '11111111-1111-4111-8111-111111111111', quantity: 2, expected_total: 100 },
      submission_id: 'abcdefgh', fields: { name: 'K' }, consent: { contact: true } };
    const ok = parseSubmission(body);
    expect(ok.ok && ok.value.portal).toMatchObject({ slug: 'firma-abc123', quantity: 2, expectedTotal: 100, preferredTime: null });
    expect(parseSubmission({ ...body, portal: { ...body.portal, quantity: -1 } }).ok).toBe(false);
    expect(parseSubmission({ ...body, portal: { ...body.portal, offer_id: 'x' } }).ok).toBe(false);
    expect(publicResponse('price_changed').http).toBe(409);
    expect(parseSubmission({ ...body, portal: { ...body.portal, quantity: 10_001 } }).ok).toBe(false);
    const yes = parseSubmission({ ...body, consent: { contact: true, marketing: true } });
    expect(yes.ok && yes.value.consent.marketing).toBe(false);
  });
});
