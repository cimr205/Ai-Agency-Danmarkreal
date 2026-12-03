import { danishCvr, parseCompanyQuery, type CompanySearchResult, type LookupCompany } from '@/lib/companyLookup';

/**
 * Whether a lead's company is "reklamebeskyttet" in the CVR register.
 *
 * Only `protected` stops a call. Everything else still needs the seller's own
 * judgement: `unknown` says why the register could not answer.
 */
export type AdProtection =
  | { state: 'checking' }
  | { state: 'protected'; basis: 'cvr' | 'name'; company: string; cvr: string }
  | { state: 'not_protected'; basis: 'cvr' | 'name'; company: string; cvr: string }
  | { state: 'unknown'; reason: AdProtectionUnknownReason };

export type AdProtectionUnknownReason =
  | 'no_company' // neither a Danish CVR number nor a company name to look up
  | 'not_found' // the register has no company with that CVR number or name
  | 'several' // several companies have the name, and none of them is protected
  | 'not_reported' // the source answered without the protection field
  | 'lookup_failed';

export interface AdProtectionLead {
  vat_number?: string | null;
  country?: string | null;
  company_name?: string | null;
  city?: string | null;
}

/** The term to look up: the CVR number when there is one, otherwise the company name. */
export function adProtectionLookup(lead: AdProtectionLead): { kind: 'cvr' | 'name'; term: string } | null {
  const cvr = danishCvr(lead.vat_number, lead.country);
  if (cvr) return { kind: 'cvr', term: cvr };
  const query = parseCompanyQuery(lead.company_name ?? '');
  return query.kind === 'name' ? { kind: 'name', term: query.term } : null;
}

/** "Holm Rådgivning A/S" and "HOLM RÅDGIVNING A/S" compare as equal. */
function sameName(a: string, b: string): boolean {
  const fold = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return fold(a) !== '' && fold(a) === fold(b);
}

function sameCity(a: string | null | undefined, b: string | null | undefined): boolean {
  return !a?.trim() || !b?.trim() || sameName(a, b);
}

function fromCompany(company: LookupCompany, basis: 'cvr' | 'name'): AdProtection {
  if (company.advertising_protected === true) return { state: 'protected', basis, company: company.name, cvr: company.cvr };
  if (company.advertising_protected === false) return { state: 'not_protected', basis, company: company.name, cvr: company.cvr };
  return { state: 'unknown', reason: 'not_reported' };
}

/**
 * Reads the register's answer for a lead. A CVR number is exact. A name is
 * only a match when it is identical (and the city too, when both are known).
 * Any protected company with the same name counts as protected, because
 * calling a protected company by mistake is worse than skipping one.
 */
export function adProtectionFromLookup(
  lead: AdProtectionLead,
  lookup: { kind: 'cvr' | 'name'; term: string },
  result: CompanySearchResult,
): AdProtection {
  if (lookup.kind === 'cvr') {
    const company = result.results.find((candidate) => candidate.cvr === lookup.term);
    return company ? fromCompany(company, 'cvr') : { state: 'unknown', reason: 'not_found' };
  }

  const matches = result.results.filter(
    (candidate) => sameName(candidate.name, lookup.term) && sameCity(candidate.city, lead.city),
  );
  const protectedMatch = matches.find((candidate) => candidate.advertising_protected === true);
  if (protectedMatch) return fromCompany(protectedMatch, 'name');
  if (matches.length === 0) return { state: 'unknown', reason: 'not_found' };
  if (matches.length > 1) return { state: 'unknown', reason: 'several' };
  return fromCompany(matches[0], 'name');
}
