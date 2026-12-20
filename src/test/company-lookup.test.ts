import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  discoverLeadCompaniesByName,
  hasCvrRegister,
  isMalformedCvr,
  lookupCompanyByCvr,
  lookupLeadCompanyByCvr,
  LookupUnavailableError,
  normalizeCvr,
  rankCompanies,
  searchCompaniesByName,
  searchLeadCompaniesByName,
  type LookupCompany,
  type LookupDeps,
} from '../../supabase/functions/_shared/companyLookup';

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | Error;

function setup(routes: Record<string, Reply | Reply[]>, env: Record<string, string> = {}) {
  const store = new Map<string, unknown>();
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const deps: LookupDeps = {
    env: (name) => env[name],
    cache: {
      get: async (key) => store.get(key) ?? null,
      set: async (key, value) => { store.set(key, value); },
    },
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url: decodeURIComponent(url), headers: init.headers as Record<string, string> });
      const match = Object.keys(routes).find((part) => decodeURIComponent(url).includes(part));
      if (!match) throw new Error('unexpected request');
      const entry = routes[match];
      const reply = Array.isArray(entry) ? (entry.length > 1 ? entry.shift()! : entry[0]) : entry;
      if (reply instanceof Error) throw reply;
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: reply.headers });
    }) as unknown as typeof fetch,
  };
  return { deps, calls, store, countTo: (part: string) => calls.filter((c) => c.url.includes(part)).length };
}

const KEY = { CVRLOOKUP_API_KEY: 'cvr_secret' };

const cvrlookupCompany = {
  success: true,
  data: {
    cvr: '10000001', companyName: 'Testselskabet ApS', status: 'ACTIVE',
    companyType: { longDescription: 'Anpartsselskab' },
    address: { street: 'Prøvegade', houseNumber: '1', floor: '2', door: 'tv', postalCode: '1234', city: 'Testby' },
    industry: { code: '620100', description: 'Computerprogrammering' },
    employeeInfo: { employees: 12 },
    contact: { phone: '12345678', mandatoryEmail: 'eboks@example.com', website: 'example.com' },
    foundedDate: '2020-01-01',
    advertisingProtection: true,
  },
};

const cvrapiCompany = {
  vat: 24256790, name: 'NOVO NORDISK A/S', address: 'Novo Alle 1', zipcode: '2880', city: 'Bagsværd',
  phone: '44448888', email: null, startdate: '28/11 - 1931', enddate: null, protected: false,
  creditbankrupt: false, companydesc: 'Aktieselskab', employees: 27151,
};

function gleifRecord(name: string, cvr: string, register = 'RA000170', status = 'ACTIVE') {
  return {
    attributes: {
      entity: {
        legalName: { name }, registeredAs: cvr, registeredAt: { id: register }, status,
        legalAddress: { addressLines: ['Novo Alle 1'], postalCode: '2880', city: 'Bagsværd' },
      },
    },
  };
}

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('CVR number parsing', () => {
  it.each(['24256790', 'DK24256790', 'dk 24 25 67 90', ' DK-24256790 '])('accepts %s', (input) => {
    expect(normalizeCvr(input)).toBe('24256790');
  });

  it('rejects other lengths without mistaking names for numbers', () => {
    expect(normalizeCvr('2425679')).toBeNull();
    expect(isMalformedCvr('DK123')).toBe(true);
    expect(isMalformedCvr('123456789')).toBe(true);
    expect(isMalformedCvr('24256790')).toBe(false);
    expect(isMalformedCvr('3F Aarhus')).toBe(false);
  });
});

describe('lookupCompanyByCvr', () => {
  it('maps the primary source, keeps the key in a header and never uses mandatoryEmail', async () => {
    const { deps, calls } = setup({ 'cvrlookup.dk': { body: cvrlookupCompany } }, KEY);
    const result = await lookupCompanyByCvr('10000001', deps);
    expect(result).toMatchObject({ total: 1, partial: false });
    expect(result.results[0]).toMatchObject({
      name: 'Testselskabet ApS', cvr: '10000001', address: 'Prøvegade 1, 2. tv', zipcode: '1234', city: 'Testby',
      phone: '12345678', email: null, website: 'example.com', industrycode: '620100', employees: '12',
      companyform: 'Anpartsselskab', startdate: '2020-01-01', status: 'ACTIVE', advertising_protected: true,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].headers.Authorization).toBe('Bearer cvr_secret');
    expect(calls[0].url).not.toContain('cvr_secret');
  });

  it('returns owners, management and signature rule without addresses, and marks lower bounds', async () => {
    const data = {
      ...cvrlookupCompany.data,
      owners: [
        { name: 'Holding ApS', role: 'Ejer', address: 'Hemmelig Vej 1', cvr: '10000009', ownershipShare: '50%', ownershipInterval: { floor: 50, ceiling: 66.66, label: '50-66,66%' } },
        { name: 'Test Testesen', role: 'Reel ejer', ownershipShare: '100%', entityType: 'PERSON' },
        { name: 'Anden Ejer', ownershipShare: '15%' },
        { name: ' ', role: 'Ejer' },
      ],
      boardMembers: [
        { name: 'Test Testesen', role: 'Direktør', address: 'Hemmelig Vej 2' },
        { name: 'Test Testesen', role: 'Direktør' },
        { name: 'Formand Person', role: 'Bestyrelse', title: 'Formand' },
      ],
      signatureRule: 'Selskabet tegnes af direktøren',
      founders: [{ name: 'Stifter Person' }],
    };
    const { deps, store } = setup({ '/company/10000001': { body: { success: true, data } } }, KEY);
    const { results: [company] } = await lookupCompanyByCvr('10000001', deps);
    expect(company.people).toEqual({
      owners: [
        { name: 'Holding ApS', role: 'Ejer', share: '50-66,66%', share_is_minimum: false },
        { name: 'Test Testesen', role: 'Reel ejer', share: '100%', share_is_minimum: false },
        { name: 'Anden Ejer', role: null, share: '15%', share_is_minimum: true },
      ],
      management: [{ name: 'Test Testesen', role: 'Direktør' }, { name: 'Formand Person', role: 'Formand' }],
      signature_rule: 'Selskabet tegnes af direktøren',
    });
    expect(JSON.stringify([...store.values()])).not.toMatch(/Hemmelig|Stifter/);
  });

  it('leaves people out when the primary source has none, and never takes them from cvrapi', async () => {
    const none = setup({ '/company/10000001': { body: cvrlookupCompany } }, KEY);
    expect((await lookupCompanyByCvr('10000001', none.deps)).results[0]).not.toHaveProperty('people');
    const fallback = setup({ 'cvrapi.dk': { body: { ...cvrapiCompany, owners: [{ name: 'Ejer Person' }] } } });
    expect(JSON.stringify(await lookupCompanyByCvr('24256790', fallback.deps))).not.toContain('Ejer Person');
  });

  it('works without a key and maps cvrapi dates and status', async () => {
    const { deps, countTo } = setup({ 'cvrapi.dk': { body: cvrapiCompany } });
    const { results } = await lookupCompanyByCvr('24256790', deps);
    expect(results[0]).toMatchObject({ phone: '44448888', email: null, startdate: '1931-11-28', status: 'ACTIVE', source: 'cvrapi' });
    expect(countTo('cvrlookup.dk')).toBe(0);
  });

  it('treats a real 404 as not found and does not ask further sources', async () => {
    const { deps, calls } = setup({ 'cvrlookup.dk': { status: 404, body: { error: { code: 'COMPANY_NOT_FOUND' } } } }, KEY);
    expect((await lookupCompanyByCvr('99999999', deps)).results).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('falls back when the quota is used and then leaves that source alone', async () => {
    const { deps, countTo } = setup({
      'cvrapi.dk': { status: 403, body: { error: 'QUOTA_EXCEEDED' } },
      'api.gleif.org': { body: { data: [gleifRecord('NOVO NORDISK A/S', '24256790')] } },
    });
    const result = await lookupCompanyByCvr('24256790', deps);
    expect(result).toMatchObject({ partial: true, results: [{ source: 'gleif', email: null, phone: null }] });
    await lookupCompanyByCvr('12458339', deps).catch(() => {});
    expect(countTo('cvrapi.dk')).toBe(1);
  });

  it('never reports "not found" from a GLEIF miss, and does not cache it', async () => {
    const { deps, store } = setup({
      'cvrapi.dk': { status: 403, body: { error: 'QUOTA_EXCEEDED' } },
      'api.gleif.org': { body: { data: [] } },
    });
    await expect(lookupCompanyByCvr('45949923', deps)).rejects.toBeInstanceOf(LookupUnavailableError);
    expect(store.has('cvr:45949923')).toBe(false);
  });

  it('never returns a company with another CVR number', async () => {
    const { deps } = setup({ 'cvrlookup.dk': { body: cvrlookupCompany } }, KEY);
    await expect(lookupCompanyByCvr('24256790', deps)).rejects.toBeInstanceOf(LookupUnavailableError);
  });

  it('retries a temporary failure exactly once', async () => {
    const ok = setup({ 'cvrlookup.dk': [{ status: 503 }, { body: cvrlookupCompany }] }, KEY);
    expect((await lookupCompanyByCvr('10000001', ok.deps)).total).toBe(1);
    expect(ok.countTo('cvrlookup.dk')).toBe(2);

    const down = setup({ 'cvrlookup.dk': new Error('network'), 'cvrapi.dk': { status: 500 }, 'api.gleif.org': new Error('network') }, KEY);
    await expect(lookupCompanyByCvr('10000001', down.deps)).rejects.toBeInstanceOf(LookupUnavailableError);
    expect(down.calls).toHaveLength(6);
  });

  it('times out a hanging source without retrying it', async () => {
    vi.useFakeTimers();
    const { deps } = setup({});
    let calls = 0;
    deps.fetch = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      calls += 1;
      init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
    })) as unknown as typeof fetch;
    const assertion = expect(lookupCompanyByCvr('24256790', deps)).rejects.toBeInstanceOf(LookupUnavailableError);
    await vi.advanceTimersByTimeAsync(10_000);
    await assertion;
    expect(calls).toBe(2);
  });

  it('serves repeat lookups from the cache', async () => {
    const { deps, calls } = setup({ 'cvrlookup.dk': { body: cvrlookupCompany } }, KEY);
    await lookupCompanyByCvr('10000001', deps);
    await lookupCompanyByCvr('10000001', deps);
    expect(calls).toHaveLength(1);
  });
});

describe('searchCompaniesByName', () => {
  it('returns several ranked hits with city and street from the primary source', async () => {
    const hit = (companyName: string, cvr: string, status: string) =>
      ({ companyName, cvr, status, address: { city: 'Testby', postalCode: '1234', fullAddress: 'Prøvegade 1, 1234 Testby' } });
    const { deps } = setup({
      '/company/search': { body: { success: true, data: { companies: [
        hit('Test Holding ApS', '10000003', 'ACTIVE'), hit('Test ApS', '10000001', 'ACTIVE'), hit('Test Gammel ApS', '10000002', 'DISSOLVED'),
      ] } } },
    }, KEY);
    const result = await searchCompaniesByName('  Test ', deps);
    expect(result.partial).toBe(false);
    expect(result.results.map((c) => c.cvr)).toEqual(['10000001', '10000003', '10000002']);
    expect(result.results[0]).toMatchObject({ address: 'Prøvegade 1', zipcode: '1234', city: 'Testby' });
  });

  it('never includes people in name hits', async () => {
    const companies = [{ ...cvrlookupCompany.data, owners: [{ name: 'Ejer Person' }] }];
    const { deps } = setup({ '/company/search': { body: { success: true, data: { companies } } } }, KEY);
    const result = await searchCompaniesByName('Testselskabet', deps);
    expect(result.results).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('Ejer Person');
  });

  it('combines GLEIF prefixes and words, drops other registers, and never spends cvrapi quota', async () => {
    const { deps, countTo } = setup({
      'autocompletions': { body: { data: [{ relationships: { 'lei-records': { data: { id: 'LEI1' } } } }] } },
      'filter[lei]=LEI1': { body: { data: [gleifRecord('NOVO NORDISK A/S', '24256790'), gleifRecord('Fond', '12458339', 'RA999999')] } },
      'filter[entity.legalName]': { body: { data: [gleifRecord('NOVO NORDISK A/S', '24256790')] } },
    });
    const result = await searchCompaniesByName('novo nor', deps);
    expect(result.partial).toBe(true);
    expect(result.results.map((c) => c.cvr)).toEqual(['24256790']);
    expect(countTo('cvrapi.dk')).toBe(0);
  });

  it('is unavailable, not empty, when only GLEIF answered with nothing', async () => {
    const { deps } = setup({ 'api.gleif.org': { body: { data: [] } } });
    await expect(searchCompaniesByName('lille frisør', deps)).rejects.toBeInstanceOf(LookupUnavailableError);
  });
});

it('ranks exact names first, then active companies, without duplicates', () => {
  const company = (name: string, cvr: string, status: LookupCompany['status']) => ({ name, cvr, status }) as LookupCompany;
  const ranked = rankCompanies([
    company('Min Eksempel ApS', '1', 'ACTIVE'),
    company('Eksempel Firma ApS', '2', 'DISSOLVED'),
    company('Eksempel Holding ApS', '3', 'ACTIVE'),
    company('Eksempel ApS', '4', 'DISSOLVED'),
    company('Eksempel ApS', '4', 'DISSOLVED'),
  ], 'eksempel');
  expect(ranked.map((c) => c.cvr)).toEqual(['4', '3', '1', '2']);
});

describe('lead lookups', () => {
  const found = { '/company/10000001': { body: cvrlookupCompany } };
  const allow = () => vi.fn(async () => true);

  it('returns the company and reserves budget once, not for cached answers', async () => {
    const { deps, countTo } = setup(found, KEY);
    const reserve = allow();
    const first = await lookupLeadCompanyByCvr('10000001', { ...deps, reserve });
    expect(first).toMatchObject({ status: 'ok', results: [{ cvr: '10000001', advertising_protected: true, source: 'cvrlookup' }] });
    expect(await lookupLeadCompanyByCvr('10000001', { ...deps, reserve })).toEqual(first);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(countTo('cvrlookup.dk')).toBe(1);
  });

  it('keeps the original fetch time for a cached answer, also when nothing was found', async () => {
    for (const [cvr, routes] of [['10000001', found], ['99999999', { '/company/': { status: 404, body: { error: { code: 'COMPANY_NOT_FOUND' } } } }]] as const) {
      const { deps } = setup(routes, KEY);
      const reserve = allow();
      let now = Date.parse('2026-12-01T10:00:00Z');
      const run = () => lookupLeadCompanyByCvr(cvr, { ...deps, reserve, now: () => now });
      expect(await run()).toMatchObject({ status: 'ok', fetched_at: '2026-12-01T10:00:00.000Z' });
      now = Date.parse('2026-12-01T20:00:00Z');
      expect(await run()).toMatchObject({ status: 'ok', fetched_at: '2026-12-01T10:00:00.000Z' });
      expect(reserve).toHaveBeenCalledTimes(1);
    }
  });

  it('only caches and returns ordinary owners, but leaves the normal lookup as it is', async () => {
    const person = (name: string, role?: string) => ({ name, role, ownershipShare: '10%' });
    const data = {
      ...cvrlookupCompany.data,
      owners: [
        person('Holding ApS', 'Ejer'), person('Lille Ejer', ' EJER '), person('Skjult Reel', 'Reel ejer'),
        person('Skjult Samlet', 'Ejer, reel ejer'), person('Skjult Engelsk', 'Beneficial owner'),
        person('Skjult Ukendt', 'Interessent'), person('Skjult Uden Rolle'),
      ],
      boardMembers: [{ name: 'Skjult Direktør', role: 'Direktør' }],
      signatureRule: 'Tegnes af Skjult Navn',
    };
    const routes = { '/company/10000001': { body: { success: true, data } } };
    const { deps, store } = setup(routes, KEY);
    const result = await lookupLeadCompanyByCvr('10000001', { ...deps, reserve: allow() });
    if (result.status !== 'ok') throw new Error('expected an answer');
    expect(result.results[0].people).toMatchObject({ owners: [{ name: 'Holding ApS' }, { name: 'Lille Ejer' }], management: [], signature_rule: null });
    expect(JSON.stringify([result, ...store.values()])).not.toContain('Skjult');

    const normal = setup(routes, KEY);
    expect(JSON.stringify(await lookupCompanyByCvr('10000001', normal.deps))).toContain('Skjult Reel');
  });

  it('leaves people out when no ordinary owner remains', async () => {
    const data = { ...cvrlookupCompany.data, owners: [{ name: 'Skjult Reel', role: 'Reel ejer' }], boardMembers: [{ name: 'Skjult Direktør', role: 'Direktør' }] };
    const { deps } = setup({ '/company/10000001': { body: { success: true, data } } }, KEY);
    const result = await lookupLeadCompanyByCvr('10000001', { ...deps, reserve: allow() });
    if (result.status !== 'ok') throw new Error('expected an answer');
    expect(result.results[0]).not.toHaveProperty('people');
  });

  it.each([
    ['is refused', async () => false],
    ['fails', async () => { throw new Error('database down'); }],
  ])('sends nothing when the budget %s', async (_name, reserve) => {
    const { deps, calls } = setup(found, KEY);
    expect(await lookupLeadCompanyByCvr('10000001', { ...deps, reserve })).toEqual({ status: 'unavailable', reason: 'budget_denied' });
    expect(calls).toHaveLength(0);
  });

  it('never falls back and never uses budget without a key', async () => {
    const { deps, calls } = setup({ 'cvrapi.dk': { body: cvrapiCompany } });
    const reserve = allow();
    expect(await lookupLeadCompanyByCvr('24256790', { ...deps, reserve })).toEqual({ status: 'unavailable', reason: 'not_configured' });
    expect(reserve).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('ignores answers another source put in the normal cache', async () => {
    const { deps, store, countTo } = setup(found, KEY);
    store.set('cvr:10000001', { results: [], total: 0, query: '10000001', partial: false });
    const result = await lookupLeadCompanyByCvr('10000001', { ...deps, reserve: allow() });
    expect(result).toMatchObject({ status: 'ok', results: [{ cvr: '10000001' }] });
    expect(countTo('cvrlookup.dk')).toBe(1);
  });

  it('tells a missing company from an unavailable source', async () => {
    const missing = setup({ '/company/': { status: 404, body: { error: { code: 'COMPANY_NOT_FOUND' } } } }, KEY);
    expect(await lookupLeadCompanyByCvr('99999999', { ...missing.deps, reserve: allow() })).toEqual({ status: 'ok', results: [], fetched_at: expect.any(String), source: 'cvrlookup.dk' });
    const wrong = setup({ '/company/': { body: cvrlookupCompany } }, KEY);
    expect(await lookupLeadCompanyByCvr('99999999', { ...wrong.deps, reserve: allow() })).toEqual({ status: 'unavailable', reason: 'error' });
  });

  it.each([
    [429, 'RATE_LIMIT_EXCEEDED', 'rate_limited'],
    [429, 'QUOTA_EXCEEDED', 'quota_exceeded'],
    [401, 'UNAUTHORIZED', 'key_rejected'],
  ])('reports %s %s as %s, and keeps the reason while paused', async (status, code, reason) => {
    const { deps, calls } = setup({ 'cvrlookup.dk': { status, body: { error: { code } } }, 'cvrapi.dk': { body: cvrapiCompany } }, KEY);
    const reserve = allow();
    expect(await lookupLeadCompanyByCvr('24256790', { ...deps, reserve })).toEqual({ status: 'unavailable', reason });
    expect(await searchLeadCompaniesByName('Novo', { ...deps, reserve })).toEqual({ status: 'unavailable', reason });
    expect(calls).toHaveLength(1);
    expect(reserve).toHaveBeenCalledTimes(1);
    // Autofill respects the same pause and uses its own fallback.
    expect((await lookupCompanyByCvr('24256790', deps)).results[0].source).toBe('cvrapi');
  });

  it('searches names at cvrlookup.dk only, without people', async () => {
    const companies = [{ ...cvrlookupCompany.data, owners: [{ name: 'Ejer Person' }] }];
    const { deps, countTo } = setup({ '/company/search': { body: { success: true, data: { companies } } } }, KEY);
    const result = await searchLeadCompaniesByName('  Testselskabet  ', { ...deps, reserve: allow() });
    expect(result).toMatchObject({ status: 'ok', results: [{ cvr: '10000001' }] });
    expect(JSON.stringify(result)).not.toContain('Ejer Person');
    expect(countTo('gleif')).toBe(0);
  });
});

describe('cvrbase.dk as the register', () => {
  const BASE = { CVRBASE_API_KEY: 'base_secret', CVRLOOKUP_API_KEY: 'cvr_secret' };
  const reserve = async () => true;
  const person = (name: string, role: string, roleDescription: string, share: string | null = null, validTo: string | null = null) =>
    ({ participantType: 'person', name, role, roleDescription, ownershipShareText: share, validTo });
  const full = (over: Record<string, unknown> = {}, participants: unknown[] = []) => ({
    company: {
      cvrNumber: 10000001, name: 'Testselskabet ApS', status: 'NORMAL', companyFormLabel: 'Anpartsselskab',
      foundingDate: '2020-01-01', industryCode: '433200', industryText: 'Tømrer- og bygningssnedkeraktiviteter',
      addressStreet: 'Prøvegade', addressHouseNumber: '1', addressFloor: '2', addressDoor: 'tv',
      addressZipcode: '1234', addressCity: 'Testby', phone: '12345678', email: null, website: 'example.com',
      adProtected: true, employeeCountInterval: 'ANTAL_1000_PLUS', employeeCountExact: null, ...over,
    },
    participants,
  });

  it('is used instead of cvrlookup.dk, with the key in a header only', async () => {
    const { deps, calls } = setup({ 'cvrbase.dk': { body: full() } }, BASE);
    const { results } = await lookupCompanyByCvr('10000001', deps);
    expect(results[0]).toMatchObject({
      name: 'Testselskabet ApS', cvr: '10000001', address: 'Prøvegade 1, 2. tv', zipcode: '1234', city: 'Testby',
      phone: '12345678', website: 'example.com', employees: '1000+', status: 'ACTIVE', startdate: '2020-01-01',
      advertising_protected: true, source: 'cvrbase',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].headers['x-api-key']).toBe('base_secret');
    expect(calls[0].url).not.toContain('base_secret');
  });

  it.each([
    ['AKTIV', 'ACTIVE'], ['UNDER_KONKURS', 'BANKRUPTCY'], ['UNDER_REKONSTRUKTION', 'RECONSTRUCTION'],
    ['OPLØST_EFTER_KONKURS', 'DISSOLVED'], ['OPHOERT', 'DISSOLVED'], ['TVANGSOPLØST', 'DISSOLVED'],
    ['UNDER_FRIVILLIG_LIKVIDATION', 'UNKNOWN'], [null, 'UNKNOWN'],
  ])('maps status %s to %s', async (status, expected) => {
    const { deps } = setup({ 'cvrbase.dk': { body: full({ status }) } }, BASE);
    expect((await lookupCompanyByCvr('10000001', deps)).results[0].status).toBe(expected);
  });

  it('keeps unknown advertising protection unknown', async () => {
    const { deps } = setup({ 'cvrbase.dk': { body: full({ adProtected: null }) } }, BASE);
    expect((await lookupCompanyByCvr('10000001', deps)).results[0].advertising_protected).toBeNull();
  });

  it('gives leads only current legal owners, never beneficial owners or management', async () => {
    const participants = [
      person('Legal Ejer', 'owner', 'owner', '33.33'),
      person('Tidligere Ejer', 'owner', 'owner', '50', '2021-01-01'),
      person('Reel Person', 'owner', 'Reel ejer', '66.67-89.99'),
      person('Register Person', 'EJERREGISTER', 'Reel ejer', '100'),
      person('Dir Ektør', 'director', 'Direktør'),
      person('Stif Ter', 'founder', 'founder'),
    ];
    const { deps } = setup({ 'cvrbase.dk': { body: full({}, participants) } }, BASE);
    const lead = await lookupLeadCompanyByCvr('10000001', { ...deps, reserve });
    expect(lead).toMatchObject({ status: 'ok', source: 'cvrbase.dk' });
    expect(lead.status === 'ok' && lead.results[0].people).toEqual({
      owners: [{ name: 'Legal Ejer', role: 'Ejer', share: '33,33%', share_is_minimum: true }],
      management: [], signature_rule: null,
    });
    const people = (await lookupCompanyByCvr('10000001', deps)).results[0].people!;
    expect(people.owners.map((o) => o.name)).toEqual(['Legal Ejer', 'Reel Person', 'Register Person']);
    expect(people.owners[1]).toMatchObject({ role: 'Reel ejer', share: '66,67-89,99%', share_is_minimum: false });
    expect(people.management).toEqual([{ name: 'Dir Ektør', role: 'Direktør' }]);
  });

  it('maps search hits without people or advertising protection', async () => {
    const hit = {
      cvr_number: 10000001, name: 'Tømrer Test ApS', status: 'NORMAL', address: 'Prøvegade 1, 8200 Aarhus N',
      zipcode: '8200', city: 'Aarhus N', industry_description: 'Tømrer', founding_date: 1079395200, owner_names: ['Hemmelig Person'],
    };
    const { deps, calls } = setup({ 'cvrbase.dk': { body: { hits: [hit, { ...hit, cvr_number: 10000002, status: 'OPHOERT' }] } } }, BASE);
    const found = await discoverLeadCompaniesByName('tømrer', { ...deps, reserve });
    expect(found).toMatchObject({ status: 'ok', results: [{ cvr: '10000001', address: 'Prøvegade 1', startdate: '2004-03-16', advertising_protected: null }] });
    expect(found.status === 'ok' && found.results).toHaveLength(1);
    expect(JSON.stringify(found)).not.toContain('Hemmelig');
    expect(calls[0].url).toContain('query=tømrer&suggest=true&perPage=50&status=NORMAL,AKTIV');
  });

  it('tells a missing company from a wrong address', async () => {
    const missing = setup({ 'cvrbase.dk': { status: 404, body: { error: 'Company with CVR 1 not found.' } } }, BASE);
    expect(await lookupLeadCompanyByCvr('10000001', { ...missing.deps, reserve })).toMatchObject({ status: 'ok', results: [] });
    const page = setup({ 'cvrbase.dk': { status: 404 } }, BASE);
    expect(await lookupLeadCompanyByCvr('10000001', { ...page.deps, reserve })).toEqual({ status: 'unavailable', reason: 'error' });
  });

  it.each([
    [401, undefined, 'key_rejected'], [403, undefined, 'key_rejected'],
    [429, { 'retry-after': '2' }, 'rate_limited'], [429, undefined, 'quota_exceeded'],
  ])('pauses after HTTP %s (%j) as %s', async (status, headers, reason) => {
    const { deps, countTo } = setup({ 'cvrbase.dk': { status, headers, body: { error: 'x' } } }, BASE);
    expect(await lookupLeadCompanyByCvr('10000001', { ...deps, reserve })).toEqual({ status: 'unavailable', reason });
    expect(await lookupLeadCompanyByCvr('10000002', { ...deps, reserve })).toEqual({ status: 'unavailable', reason });
    expect(countTo('cvrbase.dk')).toBe(1);
    expect(countTo('cvrlookup.dk')).toBe(0);
  });

  it('knows whether a register is configured', () => {
    expect(hasCvrRegister((name) => ({ CVRBASE_API_KEY: 'x' } as Record<string, string>)[name])).toBe(true);
    expect(hasCvrRegister((name) => ({ CVRLOOKUP_API_KEY: 'x' } as Record<string, string>)[name])).toBe(true);
    expect(hasCvrRegister(() => undefined)).toBe(false);
  });
});
