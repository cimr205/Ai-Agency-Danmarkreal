import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LookupCompany } from '../../supabase/functions/_shared/companyLookup';
import {
  checkPhone,
  createPacer,
  CVR_MATCHER,
  enrichWithCvr,
  foldCompanyName,
  matchSignals,
  MAX_DETAIL_LOOKUPS,
  MAX_LOOKUPS_PER_LEAD,
  needsCvrLookup,
  pickCvrMatch,
  type CvrLeadInput,
} from '../../supabase/functions/_shared/leadCvr';
import { toCrmLead } from '../../supabase/functions/_shared/leadDiscovery';

const company = (over: Partial<LookupCompany> = {}): LookupCompany => ({
  name: 'Holm VVS ApS', cvr: '11111111', address: 'Vestergade 12', zipcode: '8900', city: 'Randers',
  phone: '86123456', email: 'info@holmvvs.dk', website: 'www.holmvvs.dk', industry: null, industrycode: null,
  employees: null, companyform: 'Anpartsselskab', status: 'ACTIVE', startdate: null, advertising_protected: false,
  source: 'cvrlookup', ...over,
});
const lead = (over: Partial<CvrLeadInput> = {}): CvrLeadInput => ({
  company_name: 'Holm VVS', website: 'https://holmvvs.dk/', email: null,
  phones: ['+4586123456'], address: 'Vestergade 12, 8900 Randers, Denmark', ...over,
});

describe('foldCompanyName', () => {
  it('ignores case, punctuation and the company form, but never "Holding"', () => {
    expect(foldCompanyName('HOLM VVS A/S')).toBe(foldCompanyName('Holm VVS'));
    expect(foldCompanyName('Holm-VVS ApS')).toBe(foldCompanyName('holm vvs'));
    expect(foldCompanyName('Holm Holding ApS')).not.toBe(foldCompanyName('Holm ApS'));
  });
});

describe('matchSignals', () => {
  it('finds name, domain, phone and address independently', () => {
    expect(matchSignals(lead(), company()).sort()).toEqual(['address', 'domain', 'name', 'phone']);
    expect(matchSignals(lead({ website: null, phones: [], address: null }), company())).toEqual(['name']);
  });

  it('never counts a shared mail domain or another zip code', () => {
    const gmail = company({ email: 'holm@gmail.com', website: null });
    expect(matchSignals(lead({ website: null, email: 'other@gmail.com' }), gmail)).not.toContain('domain');
    expect(matchSignals(lead({ address: 'Vestergade 12, 8000 Aarhus C' }), company())).not.toContain('address');
  });
});

describe('pickCvrMatch', () => {
  it('needs two facts, and more than the name', () => {
    expect(pickCvrMatch(lead({ website: null, phones: [], address: null }), [company()])).toBeNull();
    const nameAndPhone = lead({ website: null, address: null });
    expect(pickCvrMatch(nameAndPhone, [company()])).toMatchObject({ company: { cvr: '11111111' } });
    const phoneAndDomainOnly = lead({ company_name: 'Something Else', address: null });
    expect(pickCvrMatch(phoneAndDomainOnly, [company()])).toMatchObject({ signals: ['domain', 'phone'] });
  });

  it('refuses to choose between equally good records', () => {
    const twin = company({ cvr: '22222222' });
    expect(pickCvrMatch(lead(), [company(), twin])).toBe('ambiguous');
    expect(pickCvrMatch(lead(), [company(), company({ cvr: '22222222', phone: null, website: null, email: null })]))
      .toMatchObject({ company: { cvr: '11111111' } });
  });
});

describe('checkPhone', () => {
  it('only confirms a number that both the register and the website have', () => {
    expect(checkPhone('86 12 34 56', ['+4586123456', '+4570000000'])).toEqual({ status: 'confirmed', number: '+4586123456' });
    expect(checkPhone('86123456', ['+4570000000'])).toEqual({ status: 'conflict', register: '+4586123456', website: ['+4570000000'] });
    expect(checkPhone('86123456', [])).toEqual({ status: 'register_only', number: '+4586123456' });
    expect(checkPhone(null, ['+4570000000'])).toEqual({ status: 'website_only' });
    expect(checkPhone('not a number', [])).toEqual({ status: 'none' });
  });
});

describe('enrichWithCvr', () => {
  type Reply = { status?: number; body?: unknown };
  function deps(routes: Record<string, Reply>, reserve = vi.fn(async () => true)) {
    const store = new Map<string, unknown>();
    const urls: string[] = [];
    return {
      urls, reserve,
      deps: {
        env: (name: string) => (name === 'CVRLOOKUP_API_KEY' ? 'cvr_secret' : undefined),
        cache: { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: unknown) => { store.set(k, v); } },
        reserve,
        fetch: (async (url: string) => {
          urls.push(decodeURIComponent(url));
          const key = Object.keys(routes).find((part) => decodeURIComponent(url).includes(part));
          if (!key) throw new Error('unexpected request');
          return new Response(JSON.stringify(routes[key].body ?? {}), { status: routes[key].status ?? 200 });
        }) as unknown as typeof fetch,
      },
    };
  }
  const raw = (over: Record<string, unknown> = {}) => ({
    cvr: '11111111', companyName: 'Holm VVS ApS', status: 'ACTIVE',
    address: { fullAddress: 'Vestergade 12, 8900 Randers', postalCode: '8900', city: 'Randers' },
    contact: { phone: '86123456', email: 'info@holmvvs.dk', website: 'holmvvs.dk' }, advertisingProtection: true, ...over,
  });

  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  /** What /company/search really returns: identity only, no phone, email or website. */
  const hit = (over: Record<string, unknown> = {}) => {
    const { contact: _contact, advertisingProtection: _ad, ...rest } = raw(over);
    return rest;
  };

  it('looks up the CVR number printed on the website first, and keeps it when another fact agrees', async () => {
    const { deps: d, urls } = deps({
      '/company/22222222': { body: { success: true, data: raw({ cvr: '22222222', companyName: 'Christensen Kjærulff ApS' }) } },
    });
    // The page title gave a slogan, so a name search could never find it.
    const result = await enrichWithCvr(lead({ company_name: 'Revision | Regnskab | Rådgivning', site_cvrs: ['22222222'] }), d);
    expect(result).toMatchObject({ status: 'matched', cvr: '22222222', name: 'Christensen Kjærulff ApS', owners_unknown: false });
    expect(result.status === 'matched' && result.matched_on).toEqual(['website_cvr', 'domain', 'phone', 'address']);
    expect(urls.some((u) => u.includes('/company/search'))).toBe(false);
  });

  it('ignores a website CVR that shares nothing with the lead, such as the web agency', async () => {
    const { deps: d, urls } = deps({
      '/company/search': { body: { success: true, data: { companies: [hit()] } } },
      '/company/99999999': {
        body: { success: true, data: raw({ cvr: '99999999', companyName: 'Webbureau ApS', address: { fullAddress: 'Andenvej 1, 2100 København Ø', postalCode: '2100' }, contact: { phone: '70000000', website: 'webbureau.dk' } }) },
      },
      '/company/11111111': { body: { success: true, data: raw() } },
    });
    const result = await enrichWithCvr(lead({ site_cvrs: ['99999999'] }), d);
    expect(result).toMatchObject({ status: 'matched', cvr: '11111111' });
    expect(result.status === 'matched' && result.matched_on).not.toContain('website_cvr');
    expect(urls.filter((u) => u.includes('/company/')).length).toBeLessThanOrEqual(MAX_LOOKUPS_PER_LEAD);
  });

  it('confirms the CVR number, the phone and the ordinary owners from the full record', async () => {
    const { deps: d, urls, reserve } = deps({
      '/company/search': { body: { success: true, data: { companies: [hit(), hit({ cvr: '33333333', companyName: 'Holm VVS Holding ApS' })] } } },
      '/company/11111111': {
        body: {
          success: true,
          data: {
            ...raw(),
            address: { street: 'Vestergade', houseNumber: '12', postalCode: '8900', city: 'Randers' },
            owners: [
              { name: 'TEST Ejer', role: 'Ejer', ownershipInterval: { label: '50-66,66%' } },
              { name: 'TEST Holding ApS', role: 'Ejer', ownershipShare: '33%' },
              { name: 'TEST Skjult', role: 'Reel ejer' },
            ],
          },
        },
      },
    });
    const result = await enrichWithCvr(lead({ address: null }), d);
    expect(result).toMatchObject({
      status: 'matched', cvr: '11111111', advertising_protected: true,
      matched_on: ['name', 'domain', 'phone'],
      phone: { status: 'confirmed', number: '+4586123456' },
      owners: [
        { name: 'TEST Ejer', share: '50-66,66%', is_company: false },
        { name: 'TEST Holding ApS', is_company: true },
      ],
      owners_unknown: false,
      source: 'cvrlookup.dk',
    });
    expect(JSON.stringify(result)).not.toContain('TEST Skjult');
    // The holding company's name doesn't fit, so only one full record is fetched.
    expect(urls).toHaveLength(2);
    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it('keeps no CVR number when only the name agrees, and marks the answer with the matcher version', async () => {
    const { deps: d, urls } = deps({
      '/company/search': { body: { success: true, data: { companies: [hit()] } } },
      '/company/11111111': { body: { success: true, data: raw({ contact: { phone: '11223344', website: 'andet.dk' } }) } },
    });
    expect(await enrichWithCvr(lead({ address: null }), d)).toMatchObject({ status: 'no_match', matcher: CVR_MATCHER });
    expect(urls).toHaveLength(2);
  });

  it('fetches at most two full records, and calls two equal fits ambiguous', async () => {
    const twin = (cvr: string) => ({ body: { success: true, data: raw({ cvr }) } });
    const { deps: d, urls } = deps({
      '/company/search': { body: { success: true, data: { companies: [hit(), hit({ cvr: '22222222' }), hit({ cvr: '44444444' })] } } },
      '/company/11111111': twin('11111111'),
      '/company/22222222': twin('22222222'),
      '/company/44444444': twin('44444444'),
    });
    expect(await enrichWithCvr(lead({ address: null }), d)).toMatchObject({ status: 'ambiguous' });
    expect(urls).toHaveLength(1 + MAX_DETAIL_LOOKUPS);
  });

  it('stops and asks to try later when the budget runs out between lookups', async () => {
    let calls = 0;
    const { deps: d } = deps(
      { '/company/search': { body: { success: true, data: { companies: [hit()] } } } },
      vi.fn(async () => ++calls === 1),
    );
    expect(await enrichWithCvr(lead({ address: null }), d)).toEqual({ status: 'unavailable', reason: 'budget_denied' });
  });

  it('sends nothing when the budget says no, and passes the reason on', async () => {
    const { deps: d, urls } = deps({}, vi.fn(async () => false));
    expect(await enrichWithCvr(lead(), d)).toEqual({ status: 'unavailable', reason: 'budget_denied' });
    expect(urls).toHaveLength(0);
  });

  it('still matches on name and address when the full record fails, but says owners are unknown', async () => {
    const { deps: d } = deps({
      '/company/search': { body: { success: true, data: { companies: [hit()] } } },
      '/company/11111111': { status: 500, body: {} },
    });
    expect(await enrichWithCvr(lead(), d)).toMatchObject({ status: 'matched', matched_on: ['name', 'address'], owners: [], owners_unknown: true });
  });
});

describe('createPacer', () => {
  it('spaces out requests and gives up when the next slot is after the deadline', async () => {
    let now = 0;
    const sleep = vi.fn(async (ms: number) => { now += ms; });
    const reserve = createPacer({ perMinute: 2, deadline: 90_000, now: () => now, sleep });
    expect(await reserve()).toBe(true);
    expect(await reserve()).toBe(true);
    expect(await reserve()).toBe(true);
    expect(now).toBe(60_000);
    now = 61_000;
    expect(await reserve()).toBe(true);
    expect(await reserve()).toBe(false);
  });

  it('respects a count shared with other runs', async () => {
    const store = new Map<string, unknown>([['lead-cvr-sent', [0, 0, 0, 0, 0]]]);
    const shared = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); } };
    let now = 1_000;
    const reserve = createPacer({ perMinute: 5, deadline: 200_000, now: () => now, sleep: async (ms) => { now += ms; }, shared });
    expect(await reserve()).toBe(true);
    expect(now).toBe(60_000);
    expect(store.get('lead-cvr-sent')).toEqual([60_000]);
  });

  it('does not let a burst through where two clock minutes meet', async () => {
    const store = new Map<string, unknown>();
    const shared = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); } };
    // A run that filled minute 0 just before it ended.
    let now = 59_000;
    const first = createPacer({ perMinute: 12, deadline: 600_000, now: () => now, sleep: async (ms) => { now += ms; }, shared });
    for (let i = 0; i < 12; i++) expect(await first()).toBe(true);
    // The next run starts a second later, in minute 1.
    now = 60_000;
    const second = createPacer({ perMinute: 12, deadline: 600_000, now: () => now, sleep: async (ms) => { now += ms; }, shared });
    const sentAt: number[] = [];
    for (let i = 0; i < 12; i++) { expect(await second()).toBe(true); sentAt.push(now); }
    // Any 60 s window holds at most 12, below the plan's 20.
    const all = [...Array(12).fill(59_000), ...sentAt];
    for (const start of all) expect(all.filter((t) => t >= start && t < start + 60_000).length).toBeLessThanOrEqual(12);
    expect(sentAt[0]).toBeGreaterThan(60_000);
  });
});

describe('import with CVR facts', () => {
  const ctx = { companyId: 'company', userId: 'user' };
  const cvr = {
    status: 'matched', cvr: '11111111', matched_on: ['domain', 'phone'], advertising_protected: true,
    phone: { status: 'confirmed', number: '+4586123456' },
    owners: [{ name: 'TEST Ejer', share: '50-66,66%', is_company: false }], owners_unknown: false,
    fetched_at: '2026-12-02T10:00:00Z',
  };

  it('carries the CVR number, owners, phone check and protection into the lead', () => {
    const crm = toCrmLead({ id: 'r', company_name: 'Holm VVS', registration_number: '11111111', country: 'dk', metadata: { cvr } }, ctx);
    expect(crm.vat_number).toBe('11111111');
    expect(crm.tags).toEqual(['lead-gen', 'reklamebeskyttet']);
    expect(crm.notes).toContain('CVR: 11111111 (bekræftet på domæne + telefon, CVR 2026-12-02)');
    expect(crm.notes).toContain('REKLAMEBESKYTTET i CVR – ring ikke');
    expect(crm.notes).toContain('Telefon bekræftet: +4586123456 (CVR + hjemmeside)');
    expect(crm.notes).toContain('Ejer (CVR 2026-12-02): TEST Ejer, 50-66,66%');
  });

  it('adds nothing for results without a confirmed CVR match', () => {
    for (const metadata of [null, { cvr: { status: 'pending' } }, { cvr: { status: 'no_match' } }]) {
      const crm = toCrmLead({ id: 'r', company_name: 'Holm VVS', metadata }, ctx);
      expect(crm.tags).toEqual(['lead-gen']);
      expect(crm.notes).not.toMatch(/CVR|Ejer/);
    }
  });
});

describe('email type', async () => {
  const { classifyEmailType, compareEmails } = await import('../../supabase/functions/_shared/leadDiscovery');

  it('treats company mailboxes, including Danish ones, as generic', () => {
    for (const box of ['kontor', 'kundeservice', 'salg', 'post', 'mail', 'booking', 'faktura', 'vvs', 'info', 'hej', 'firmanavn']) {
      expect(classifyEmailType(`${box}@firma.dk`)).toBe('generic');
    }
  });

  it('only calls a first.last address personal', () => {
    expect(classifyEmailType('jens.hansen@firma.dk')).toBe('personal');
    expect(classifyEmailType('søren-ågård@firma.dk')).toBe('personal');
    expect(classifyEmailType('kontakt-os@firma.dk')).toBe('generic');
    expect(classifyEmailType(null)).toBe('missing');
  });

  it('prefers the company mailbox over a named person', () => {
    expect(['jens.hansen@firma.dk', 'abc@firma.dk', 'kontor@firma.dk', 'info@firma.dk'].sort(compareEmails))
      .toEqual(['info@firma.dk', 'kontor@firma.dk', 'abc@firma.dk', 'jens.hansen@firma.dk']);
  });
});

describe('needsCvrLookup', () => {
  it('looks up new leads and old no-match answers, and failed ones only when asked', () => {
    expect(needsCvrLookup(undefined)).toBe(true);
    expect(needsCvrLookup({ status: 'no_match', fetched_at: 'x' })).toBe(true);
    expect(needsCvrLookup({ status: 'no_match', matcher: CVR_MATCHER })).toBe(false);
    expect(needsCvrLookup({ status: 'matched', cvr: '1' })).toBe(false);
    expect(needsCvrLookup({ status: 'pending' })).toBe(false);
    expect(needsCvrLookup({ status: 'unavailable', reason: 'error' })).toBe(false);
    expect(needsCvrLookup({ status: 'unavailable', reason: 'error' }, true)).toBe(true);
  });
});
