import { readFileSync } from 'node:fs';
import { industryFits } from '../../supabase/functions/_shared/leadDiscovery';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  discoverLeadCompaniesByName,
  lookupLeadCompanyByCvr,
  type LeadLookupDeps,
  type LookupCompany,
} from '../../supabase/functions/_shared/companyLookup';
import {
  cvrSearchTerms,
  describeOutcomes,
  discoverViaCvr,
  httpIssue,
  mergePlaces,
  onlyNoResults,
  OutcomeTally,
  topicVerdict,
  type CvrDiscoveryDeps,
} from '../../supabase/functions/_shared/leadSources';

const LEAD_GEN = readFileSync('supabase/functions/lead-gen-api/index.ts', 'utf8');

describe('source outcomes', () => {
  it('tells a rejected key, used-up credits and a rate limit apart', () => {
    expect(httpIssue(401)).toBe('key_rejected');
    expect(httpIssue(403)).toBe('key_rejected');
    expect(httpIssue(402)).toBe('no_credits');
    expect(httpIssue(429)).toBe('rate_limited');
    expect(httpIssue(504)).toBe('timeout');
    expect(httpIssue(410)).toBe('gone');
    expect(httpIssue(404)).toBe('gone');
    expect(httpIssue(500)).toBe('error');
  });

  it('reports the most common failure when no request got an answer', () => {
    const tally = new OutcomeTally('firecrawl');
    tally.fail('no_credits');
    tally.fail('no_credits');
    tally.fail('timeout');
    expect(tally.outcome(0)).toEqual({ source: 'firecrawl', status: 'failed', issue: 'no_credits' });
  });

  it('counts one answer as "no results", and found companies as found', () => {
    const tally = new OutcomeTally('google');
    tally.fail('timeout');
    tally.answer();
    expect(tally.outcome(0)).toEqual({ source: 'google', status: 'no_results' });
    expect(tally.outcome(4)).toEqual({ source: 'google', status: 'found', count: 4 });
  });

  it('describes every source in Danish', () => {
    expect(describeOutcomes([
      { source: 'firecrawl', status: 'failed', issue: 'no_credits' },
      { source: 'cvr', status: 'no_results' },
      { source: 'apify', status: 'failed', issue: 'timeout' },
      { source: 'google', status: 'failed', issue: 'not_configured' },
    ])).toBe('Firecrawl: ingen credits tilbage · CVR: ingen virksomheder fundet · Apify: svarede ikke i tide · Google Maps: ikke sat op');
  });

  it('only calls it "no results" when nothing failed for a technical reason', () => {
    const none = { source: 'cvr', status: 'no_results' } as const;
    const off = { source: 'google', status: 'failed', issue: 'not_configured' } as const;
    expect(onlyNoResults([none, off])).toBe(true);
    expect(onlyNoResults([off])).toBe(false);
    expect(onlyNoResults([none, { source: 'firecrawl', status: 'failed', issue: 'key_rejected' }])).toBe(false);
  });
});

describe('cvrSearchTerms', () => {
  it('keeps short trade words and drops sentences and repeats', () => {
    expect(cvrSearchTerms(['tømrer', 'Tømrer', 'tømrerfirma i aarhus med mange ansatte', 'snedker', 'byggefirma', 'murer']))
      .toEqual(['tømrer', 'snedker', 'byggefirma']);
  });
});

type Company = LookupCompany;
const company = (over: Partial<Company> = {}): Company => ({
  name: 'Holm Tømrer ApS', cvr: '11111111', address: 'Vestergade 12', zipcode: '8000', city: 'Aarhus C',
  phone: '86123456', email: 'info@holmtomrer.dk', website: 'holmtomrer.dk', industry: 'Tømrerforretninger',
  industrycode: '433200', employees: null, companyform: 'Anpartsselskab', status: 'ACTIVE', startdate: null,
  advertising_protected: false, source: 'cvrlookup', ...over,
});
const ok = (results: Company[]) => ({ status: 'ok' as const, results, fetched_at: '2026-12-10T00:00:00Z' });

function cvrDeps(hits: Company[], full: Record<string, Company | null>, over: Partial<CvrDiscoveryDeps> = {}) {
  const search = vi.fn(async () => ok(hits));
  const lookup = vi.fn(async (cvr: string) => ok(full[cvr] ? [full[cvr]!] : []));
  return { search, lookup, deps: { search, lookup, shouldStop: async () => false, ...over } };
}

describe('discoverViaCvr', () => {
  it('finds active companies in the city with a website or phone', async () => {
    const hit = company({ phone: null, email: null, website: null, advertising_protected: null });
    const { deps } = cvrDeps([hit], { '11111111': company() });
    const { places, outcome } = await discoverViaCvr(['tømrer'], 'Aarhus', deps);
    expect(outcome).toEqual({ source: 'cvr', status: 'found', count: 1 });
    expect(places[0]).toMatchObject({
      place_id: 'cvr:11111111', name: 'Holm Tømrer ApS', cvr: '11111111', source: 'cvr',
      website: 'https://holmtomrer.dk', phone: '86123456',
      formatted_address: 'Vestergade 12, 8000 Aarhus C, Danmark',
    });
  });

  it('never keeps an advertising protected company, nor one whose protection is unknown', async () => {
    const { deps } = cvrDeps([company({ cvr: '1' }), company({ cvr: '2' })], {
      1: company({ cvr: '1', advertising_protected: true }),
      2: company({ cvr: '2', advertising_protected: null }),
    });
    const { places, outcome } = await discoverViaCvr(['tømrer'], 'Aarhus', deps);
    expect(places).toEqual([]);
    expect(outcome).toEqual({ source: 'cvr', status: 'no_results' });
  });

  it('leaves out other cities, closed companies and companies with no way to reach them', async () => {
    const { deps, lookup } = cvrDeps([
      company({ cvr: '1', zipcode: '9000', city: 'Aalborg' }),
      company({ cvr: '2', status: 'DISSOLVED' }),
      company({ cvr: '3' }),
    ], { 3: company({ cvr: '3', website: null, phone: null }) });
    expect((await discoverViaCvr(['tømrer'], 'Aarhus', deps)).places).toEqual([]);
    // Only the one candidate in the city was worth a lookup.
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('stops at once when the register is out of quota, and says so', async () => {
    const search = vi.fn(async () => ({ status: 'unavailable' as const, reason: 'quota_exceeded' as const }));
    const { places, outcome } = await discoverViaCvr(['tømrer', 'snedker'], 'Aarhus',
      { search, lookup: vi.fn(), shouldStop: async () => false });
    expect(places).toEqual([]);
    expect(outcome).toEqual({ source: 'cvr', status: 'failed', issue: 'no_credits' });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('keeps to its lookup limit and stops when time is up', async () => {
    const hits = Array.from({ length: 30 }, (_, i) => company({ cvr: String(10_000_000 + i) }));
    const full = Object.fromEntries(hits.map((h) => [h.cvr, h]));
    const limited = cvrDeps(hits, full);
    await discoverViaCvr(['tømrer'], 'Aarhus', limited.deps, 5);
    expect(limited.lookup).toHaveBeenCalledTimes(5);

    let calls = 0;
    const timed = cvrDeps(hits, full, { shouldStop: async () => ++calls > 3 });
    await discoverViaCvr(['tømrer'], 'Aarhus', timed.deps);
    expect(timed.lookup.mock.calls.length).toBeLessThan(3);
  });
});

describe('cvrlookup.dk discovery search', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  function deps(reply: { status?: number; body: unknown }) {
    const store = new Map<string, unknown>();
    const requests: Array<{ url: string; auth: string | null }> = [];
    const d: LeadLookupDeps = {
      env: (name) => (name === 'CVRLOOKUP_API_KEY' ? 'cvr_secret' : undefined),
      cache: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } },
      reserve: async () => true,
      fetch: (async (url: string, init?: RequestInit) => {
        requests.push({ url: decodeURIComponent(url), auth: new Headers(init?.headers).get('Authorization') });
        return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
      }) as unknown as typeof fetch,
    };
    return { d, requests, store };
  }

  it('asks for up to 50 active companies, with the key in the header', async () => {
    const { d, requests } = deps({ body: { success: true, data: { companies: [
      { cvr: '11111111', companyName: 'Holm Tømrer ApS', status: 'ACTIVE', address: { postalCode: '8000', city: 'Aarhus C' } },
      { cvr: '22222222', companyName: 'Gammel Tømrer ApS', status: 'DISSOLVED', address: {} },
    ] } } });
    const found = await discoverLeadCompaniesByName('  tømrer ', d);
    expect(found.status).toBe('ok');
    expect(found.status === 'ok' && found.results.map((c) => c.cvr)).toEqual(['11111111']);
    expect(requests[0].url).toContain('/company/search?q=tømrer&limit=50&status=active');
    expect(requests[0].url).not.toContain('cvr_secret');
    expect(requests[0].auth).toBe('Bearer cvr_secret');
  });

  it('reports a used-up quota so discovery can name it', async () => {
    const { d } = deps({ status: 429, body: { error: { code: 'QUOTA_EXCEEDED' } } });
    expect(await discoverLeadCompaniesByName('tømrer', d)).toEqual({ status: 'unavailable', reason: 'quota_exceeded' });
    // And the pause covers the full lookups too.
    expect(await lookupLeadCompanyByCvr('11111111', d)).toEqual({ status: 'unavailable', reason: 'quota_exceeded' });
  });
});

describe('lead-gen-api discovery (source guards)', () => {
  it('no longer ends every failure in the same "check your API keys" message', () => {
    expect(LEAD_GEN).not.toContain('all data sources (Firecrawl, Apify, Google Maps) returned no results');
    expect(LEAD_GEN).toContain('describeOutcomes(outcomes)');
  });

  it('gives Apify more than the 20 seconds a Google Maps run can never finish in', () => {
    expect(LEAD_GEN).not.toMatch(/timeout:\s*20_000,\s*method:\s*"POST"/);
    expect(LEAD_GEN).toMatch(/APIFY_MIN_MS = 30_000/);
  });

  it('keeps the Apify token out of the URL', () => {
    expect(LEAD_GEN).not.toMatch(/run-sync-get-dataset-items\?token=/);
  });

  it('asks the CVR register for Danish searches, together with Firecrawl', () => {
    expect(LEAD_GEN).toMatch(/Promise\.all\(\[\s*searchViaFirecrawl\([^)]*\),\s*country === "dk" \? viaCvr\(\)/);
    expect(LEAD_GEN).toContain('mergePlaces<PlaceResult>(web.places, register?.places ?? [])');
    expect(LEAD_GEN).toContain('discoverLeadCompaniesByName(term, deps)');
  });
});

describe('industryFits', () => {
  const tomrer = ['tømrer', 'tømrerfirma', 'snedker', 'tagdækker'];

  it('matches the register\'s industry names by word stem', () => {
    expect(industryFits('Tømrer- og bygningssnedkervirksomhed', ['tømrer'])).toBe(true);
    expect(industryFits('Tømrerforretninger', ['tømrerfirma'])).toBe(true);
    expect(industryFits('VVS- og blikkenslagerforretninger', ['VVS Randers'], 'Randers')).toBe(true);
    expect(industryFits('Frisørsaloner', ['frisør'])).toBe(true);
    expect(industryFits('Elinstallationsvirksomhed', ['elektriker', 'el-installatør'])).toBe(true);
  });

  it('says no to another trade', () => {
    expect(industryFits('Restauranter', tomrer)).toBe(false);
    expect(industryFits('Reklamebureauer', tomrer, 'Aarhus')).toBe(false);
  });

  it('ignores the city and words every industry name has', () => {
    expect(industryFits('Udlejning af erhvervsejendomme i Aarhus', ['Aarhus'], 'Aarhus')).toBeNull();
    expect(industryFits('Anden virksomhed', ['tømrer virksomhed'])).toBe(false);
  });

  it('is unknown without an industry or a search word', () => {
    expect(industryFits(null, tomrer)).toBeNull();
    expect(industryFits('', tomrer)).toBeNull();
    expect(industryFits('Restauranter', ['og', 'firma'])).toBeNull();
  });
});

describe('discoverViaCvr and the industry', () => {
  it('leaves out a company of another trade before looking it up', async () => {
    const kro = company({ cvr: '22222222', name: 'Tømrerkroen ApS', industry: 'Restauranter' });
    const { lookup, deps } = cvrDeps([kro, company()], { '11111111': company(), '22222222': kro });
    const { places } = await discoverViaCvr(['tømrer'], 'Aarhus', deps);
    expect(places.map((p) => p.cvr)).toEqual(['11111111']);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('keeps a company whose industry the search hit does not give', async () => {
    const hit = company({ industry: null });
    const { places } = await discoverViaCvr(['tømrer'], 'Aarhus', cvrDeps([hit], { '11111111': company() }).deps);
    expect(places).toHaveLength(1);
  });
});

describe('mergePlaces', () => {
  const web = [
    { name: 'Forside', website: 'https://www.holmtomrer.dk/' },
    { name: 'Forside', website: 'https://andersentag.dk' },
  ];

  it('adds the register\'s companies the web search did not find', () => {
    const cvr = [
      { name: 'Holm Tømrer ApS', website: 'https://holmtomrer.dk', cvr: '11111111' },
      { name: 'Nygaard Byg ApS', website: null, cvr: '33333333' },
    ];
    expect(mergePlaces(web, cvr).map((p) => p.name)).toEqual(['Forside', 'Forside', 'Nygaard Byg ApS']);
  });

  it('never merges the web results within themselves', () => {
    expect(mergePlaces(web, [])).toEqual(web);
  });

  it('knows a company by its CVR number or name too', () => {
    type Place = { name: string; website?: string | null; cvr?: string };
    const first: Place[] = [{ name: 'Holm Tømrer ApS', website: null, cvr: '11111111' }];
    expect(mergePlaces<Place>(first, [{ name: 'Other', cvr: '11111111' }, { name: 'holm tømrer aps' }])).toEqual(first);
  });
});

describe('topicVerdict', () => {
  it('keeps a page on topic without asking the register', () => {
    expect(topicVerdict(false, true, null)).toEqual({ offTopic: false, drop: null });
  });

  it('lets a fitting industry save a page that uses other words', () => {
    expect(topicVerdict(true, true, true)).toEqual({ offTopic: false, drop: null });
  });

  it('drops another industry even when the search has few variants (TipAarhus, 12 Dec)', () => {
    expect(topicVerdict(true, false, false)).toEqual({ offTopic: true, drop: 'other_industry' });
  });

  it('without the register: drops with enough variants, else scores down', () => {
    expect(topicVerdict(true, true, null)).toEqual({ offTopic: true, drop: 'off_topic' });
    expect(topicVerdict(true, false, null)).toEqual({ offTopic: true, drop: null });
  });
});

describe('lead-gen-api industry check (source guards)', () => {
  it('checks the industry only for pages that never mention the search, a few per run', () => {
    expect(LEAD_GEN).toContain('const industry = mentions ? null : await industryOf(place, webData.html);');
    expect(LEAD_GEN).toMatch(/industryLookups >= INDUSTRY_LOOKUPS_PER_RUN/);
    expect(LEAD_GEN).toContain('if (topic.drop) { skip(topic.drop); continue; }');
  });
});
