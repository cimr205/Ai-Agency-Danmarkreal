import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LookupCompany } from '../../supabase/functions/_shared/companyLookup';
import {
  checkPhone,
  createPacer,
  enrichWithCvr,
  foldCompanyName,
  matchSignals,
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

  it('confirms the CVR number, the phone and the ordinary owners with two lookups', async () => {
    const { deps: d, urls, reserve } = deps({
      '/company/search': { body: { success: true, data: { companies: [raw(), raw({ cvr: '33333333', companyName: 'Holm VVS Holding ApS', contact: {} })] } } },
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
    const result = await enrichWithCvr(lead(), d);
    expect(result).toMatchObject({
      status: 'matched', cvr: '11111111', advertising_protected: true,
      phone: { status: 'confirmed', number: '+4586123456' },
      owners: [
        { name: 'TEST Ejer', share: '50-66,66%', is_company: false },
        { name: 'TEST Holding ApS', is_company: true },
      ],
      owners_unknown: false,
      source: 'cvrlookup.dk',
    });
    expect(JSON.stringify(result)).not.toContain('TEST Skjult');
    expect(urls).toHaveLength(2);
    expect(reserve).toHaveBeenCalledTimes(2);
  });

  it('keeps no CVR number when the facts do not agree', async () => {
    const { deps: d, urls } = deps({
      '/company/search': { body: { success: true, data: { companies: [raw({ contact: {}, address: { fullAddress: 'Andenvej 1, 2100 København Ø', postalCode: '2100' } })] } } },
    });
    expect(await enrichWithCvr(lead({ website: null, phones: [] }), d)).toMatchObject({ status: 'no_match' });
    expect(urls).toHaveLength(1);
  });

  it('sends nothing when the budget says no, and passes the reason on', async () => {
    const { deps: d, urls } = deps({}, vi.fn(async () => false));
    expect(await enrichWithCvr(lead(), d)).toEqual({ status: 'unavailable', reason: 'budget_denied' });
    expect(urls).toHaveLength(0);
  });

  it('still uses a match when the owner lookup fails, but says owners are unknown', async () => {
    const { deps: d } = deps({
      '/company/search': { body: { success: true, data: { companies: [raw()] } } },
      '/company/11111111': { status: 500, body: {} },
    });
    expect(await enrichWithCvr(lead(), d)).toMatchObject({ status: 'matched', owners: [], owners_unknown: true });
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
    const store = new Map<string, unknown>([['lead-cvr-rate:0', 5]]);
    const shared = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); } };
    let now = 1_000;
    const reserve = createPacer({ perMinute: 5, deadline: 200_000, now: () => now, sleep: async (ms) => { now += ms; }, shared });
    expect(await reserve()).toBe(true);
    expect(now).toBe(60_000);
    expect(store.get('lead-cvr-rate:1')).toBe(1);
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
