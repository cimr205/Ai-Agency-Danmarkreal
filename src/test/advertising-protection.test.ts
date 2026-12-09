import { describe, expect, it } from 'vitest';
import { adProtectionFromLookup, adProtectionLookup } from '@/lib/advertisingProtection';
import type { LookupCompany } from '@/lib/companyLookup';

const company = (name: string, cvr: string, advertising_protected: boolean | null, city: string | null = 'Randers'): LookupCompany =>
  ({ name, cvr, advertising_protected, city });
const answer = (...results: LookupCompany[]) => ({ results });

describe('adProtectionLookup', () => {
  it('uses the Danish CVR number first, and the company name otherwise', () => {
    expect(adProtectionLookup({ vat_number: 'DK 12 34 56 78', company_name: 'Firma ApS' })).toEqual({ kind: 'cvr', term: '12345678' });
    expect(adProtectionLookup({ vat_number: '12345678', country: 'Sverige', company_name: 'Firma AB' })).toEqual({ kind: 'name', term: 'Firma AB' });
    expect(adProtectionLookup({ vat_number: null, company_name: '  Firma   ApS ' })).toEqual({ kind: 'name', term: 'Firma ApS' });
    expect(adProtectionLookup({ vat_number: null, company_name: 'AB' })).toBeNull();
    expect(adProtectionLookup({})).toBeNull();
  });
});

describe('adProtectionFromLookup by CVR', () => {
  const lead = { vat_number: '12345678' };
  const lookup = { kind: 'cvr' as const, term: '12345678' };

  it('reads the register answer for exactly that CVR number', () => {
    expect(adProtectionFromLookup(lead, lookup, answer(company('Firma ApS', '12345678', true))))
      .toEqual({ state: 'protected', basis: 'cvr', company: 'Firma ApS', cvr: '12345678' });
    expect(adProtectionFromLookup(lead, lookup, answer(company('Firma ApS', '12345678', false))).state).toBe('not_protected');
  });

  it('never guesses when the answer is missing or for another company', () => {
    expect(adProtectionFromLookup(lead, lookup, answer(company('Firma ApS', '12345678', null)))).toEqual({ state: 'unknown', reason: 'not_reported' });
    expect(adProtectionFromLookup(lead, lookup, answer(company('Andet ApS', '87654321', false)))).toEqual({ state: 'unknown', reason: 'not_found' });
    expect(adProtectionFromLookup(lead, lookup, answer())).toEqual({ state: 'unknown', reason: 'not_found' });
  });
});

describe('adProtectionFromLookup by name', () => {
  const lookup = { kind: 'name' as const, term: 'Holm Rådgivning ApS' };

  it('only matches an identical name, ignoring case and punctuation', () => {
    expect(adProtectionFromLookup({}, lookup, answer(company('HOLM RÅDGIVNING APS', '11111111', false))))
      .toEqual({ state: 'not_protected', basis: 'name', company: 'HOLM RÅDGIVNING APS', cvr: '11111111' });
    expect(adProtectionFromLookup({}, lookup, answer(company('Holm Rådgivning Holding ApS', '22222222', true))))
      .toEqual({ state: 'unknown', reason: 'not_found' });
  });

  it('treats the lead as protected if any company with the same name is', () => {
    const result = adProtectionFromLookup({}, lookup, answer(
      company('Holm Rådgivning ApS', '11111111', false),
      company('Holm Rådgivning ApS', '22222222', true),
    ));
    expect(result).toEqual({ state: 'protected', basis: 'name', company: 'Holm Rådgivning ApS', cvr: '22222222' });
  });

  it('uses the city to tell companies with the same name apart', () => {
    const results = answer(company('Holm Rådgivning ApS', '11111111', false, 'Randers'), company('Holm Rådgivning ApS', '22222222', true, 'Odense'));
    expect(adProtectionFromLookup({ city: 'randers' }, lookup, results).state).toBe('not_protected');
    expect(adProtectionFromLookup({ city: 'Odense' }, lookup, results).state).toBe('protected');
    expect(adProtectionFromLookup({}, lookup, results).state).toBe('protected');
  });

  it('says so when several unprotected companies share the name', () => {
    expect(adProtectionFromLookup({}, lookup, answer(
      company('Holm Rådgivning ApS', '11111111', false),
      company('Holm Rådgivning ApS', '22222222', null),
    ))).toEqual({ state: 'unknown', reason: 'several' });
  });
});
