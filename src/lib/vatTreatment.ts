// How VAT is treated on a quote or invoice. The customer's country and type only
// suggest a treatment; the user decides.

export const VAT_TREATMENTS = ['dk', 'reverse_charge', 'export', 'exempt', 'custom'] as const;
export type VatTreatment = (typeof VAT_TREATMENTS)[number];

export interface VatChoice { treatment: VatTreatment; rate: number; note: string }

const EU_COUNTRIES = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];

// Printed on the document, so bilingual rather than tied to the user's language.
const NOTES: Record<VatTreatment, string> = {
  dk: '',
  reverse_charge: 'Omvendt betalingspligt / Reverse charge',
  export: 'Salg uden for EU, uden dansk moms / Sale outside the EU, no Danish VAT',
  exempt: 'Momsfritaget / VAT exempt',
  custom: '',
};

export function vatChoice(treatment: VatTreatment, customRate = 25): VatChoice {
  const rate = treatment === 'custom' ? customRate : treatment === 'dk' ? 25 : 0;
  return { treatment, rate, note: NOTES[treatment] };
}

export function suggestVat(country?: string | null, customerType?: string | null): VatChoice {
  const c = country || 'DK';
  if (!EU_COUNTRIES.includes(c)) return vatChoice('export');
  return vatChoice(c !== 'DK' && (customerType || 'business') === 'business' ? 'reverse_charge' : 'dk');
}

/** The choice a stored row represents, including rows written before the choice existed. */
export function storedVat(row: { vat_treatment?: string | null; vat_rate?: number | null; vat_note?: string | null }): VatChoice {
  const rate = Number(row.vat_rate ?? 25);
  const known = VAT_TREATMENTS.find((t) => t === row.vat_treatment);
  return { treatment: known ?? (rate === 25 ? 'dk' : 'custom'), rate, note: row.vat_note ?? '' };
}

export const missingBuyerVat = (choice: VatChoice, vatNumber?: string | null) =>
  choice.treatment === 'reverse_charge' && !vatNumber?.trim();
