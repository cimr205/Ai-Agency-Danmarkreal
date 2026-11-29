import { invokeFunction } from '@/lib/functions';
import { t3 } from '@/lib/inlineI18n';

/**
 * Frontend side of the central company lookup. Modules should use this (or
 * the CvrLookupField component), never a registry API directly. The sources
 * live in supabase/functions/_shared/companyLookup.ts.
 */

export interface LookupCompany {
  name: string;
  cvr: string;
  /** Street and number only. Use formatCompanyAddress() for the full address. */
  address?: string | null;
  zipcode?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  industry?: string | null;
  industrycode?: string | null;
  employees?: string | number | null;
  companyform?: string | null;
  status?: string | null;
  startdate?: string | null;
  /** "Reklamebeskyttet": must not be used for marketing. Null = not known. */
  advertising_protected?: boolean | null;
}

export interface CompanySearchResult {
  results: LookupCompany[];
  /** The source does not cover every company. */
  partial?: boolean;
}

export const MIN_COMPANY_NAME_LENGTH = 3;

export type CompanyQuery =
  | { kind: 'cvr' | 'name'; term: string }
  | { kind: 'incomplete' | 'invalidCvr' };

/** Decides what the typed text is: a CVR number, a name, or not searchable yet. */
export function parseCompanyQuery(input: string): CompanyQuery {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (/^(DK)?[\s.-]*\d[\d\s.-]*$/i.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 8) return { kind: 'cvr', term: digits };
    return { kind: digits.length > 8 ? 'invalidCvr' : 'incomplete' };
  }
  return trimmed.length >= MIN_COMPANY_NAME_LENGTH ? { kind: 'name', term: trimmed } : { kind: 'incomplete' };
}

export function searchCompanies(term: string): Promise<CompanySearchResult> {
  return invokeFunction<CompanySearchResult>('cvr-search', { body: { search: term } });
}

/** The company with exactly this CVR number, or null when it does not exist. */
export async function fetchCompanyByCvr(cvr: string): Promise<LookupCompany | null> {
  const { results } = await searchCompanies(cvr);
  return results.find((company) => company.cvr === cvr) ?? null;
}

/** "Eksempelvej 12, 8900 Randers" */
export function formatCompanyAddress(company: LookupCompany): string {
  const place = [company.zipcode, company.city].filter(Boolean).join(' ');
  return [company.address, place].filter(Boolean).join(', ');
}

/** "12345678" → "+45 12 34 56 78". Any other format is left as registered. */
export function formatDanishPhone(phone: string | null | undefined): string {
  const value = phone?.trim() ?? '';
  const digits = value.replace(/\s/g, '').replace(/^(\+|00)45/, '');
  return /^\d{8}$/.test(digits) ? `+45 ${digits.match(/../g)!.join(' ')}` : value;
}

/**
 * Comparable form of a CVR/VAT number, so "DK 12 34 56 78" and "12345678" are
 * recognised as the same company. Empty when there is no number.
 */
export function normalizeVat(vat: string | null | undefined): string {
  return (vat ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^DK(?=\d{8}$)/, '');
}

/** Thrown when the company already has this customer. */
export class DuplicateCustomerError extends Error {
  constructor(readonly field: 'vat' | 'email', readonly customerName?: string) {
    super(`Customer already exists (${field})`);
    this.name = 'DuplicateCustomerError';
  }
}

/** Localized message for a duplicate, or null when it is another kind of error. */
export function duplicateCustomerMessage(error: unknown): string | null {
  if (!(error instanceof DuplicateCustomerError)) return null;
  if (error.field === 'email') {
    return t3('Der findes allerede en klient med denne email', 'A client with this email already exists', 'Es gibt bereits einen Kunden mit dieser E-Mail');
  }
  const name = error.customerName ?? '';
  return t3(`${name} er allerede oprettet med dette CVR/VAT-nummer`, `${name} already exists with this CVR/VAT number`, `${name} ist mit dieser CVR-/USt-Nummer bereits angelegt`);
}

// ── Autofill ────────────────────────────────────────────────────────────

export interface ClientFormValues {
  name: string;
  email: string;
  phone: string;
  address: string;
  vat_number: string;
}

export type ClientField = keyof ClientFormValues;

const CLIENT_FIELDS: ClientField[] = ['name', 'email', 'phone', 'address', 'vat_number'];

/** Registered data only. Anything the registry lacks stays an empty string. */
export function toClientFields(company: LookupCompany): ClientFormValues {
  return {
    name: company.name,
    email: company.email ?? '',
    phone: formatDanishPhone(company.phone),
    address: formatCompanyAddress(company),
    vat_number: `DK${company.cvr}`,
  };
}

export interface AutofillResult {
  values: ClientFormValues;
  /** What autofill wrote, so a later lookup can tell it from manual input. */
  autofilled: Partial<ClientFormValues>;
  /** Manually typed fields where the registry has a different value. */
  kept: ClientField[];
}

/**
 * Fills empty fields and fields autofill wrote earlier, so picking another
 * company never leaves the first one's email behind. Text the user typed is
 * kept unless `overwrite` is set, and is never replaced with an empty value.
 */
export function mergeAutofill(
  current: ClientFormValues,
  previous: Partial<ClientFormValues>,
  incoming: ClientFormValues,
  overwrite = false,
): AutofillResult {
  const values = { ...current };
  const autofilled: Partial<ClientFormValues> = {};
  const kept: ClientField[] = [];

  for (const field of CLIENT_FIELDS) {
    const isManual = current[field].trim() !== '' && current[field] !== previous[field];
    if (!isManual || (overwrite && incoming[field])) {
      values[field] = incoming[field];
      autofilled[field] = incoming[field];
    } else if (incoming[field] && incoming[field] !== current[field]) {
      kept.push(field);
    }
  }
  return { values, autofilled, kept };
}
