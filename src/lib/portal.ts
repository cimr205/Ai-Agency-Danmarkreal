/** Pure rules for the public offer portal. */
export interface PortalListing {
  slug: string; company_name: string; company_description: string; city: string; category: string;
  privacy_url: string; consent_text: string; offer_id: string; offer_name: string; offer_description: string;
  not_included: string; price_note: string | null; price_unit: string | null; currency: string;
  unit_price_incl_vat: number | null; unit_price: number | null; vat_rate: number;
}

export const MAX_QUANTITY = 10_000;

export const validQuantity = (q: number) => q > 0 && q <= MAX_QUANTITY && Math.round(q * 100) / 100 === q;

/** Positive integer division, rounding halves up like Postgres numeric. */
const divide = (a: bigint, by: bigint) => (a + by / 2n) / by;
const hundredths = (v: number) => BigInt(Math.round(Number(v) * 100));

/**
 * Same rounding as the database (net, then VAT), which refuses any other total.
 * Whole numbers only: floating point gets 20.15 × 0.5 wrong by an øre.
 */
export function estimateTotal(unitPrice: number | null, vatRate: number, quantity: number): number | null {
  if (unitPrice == null || !validQuantity(quantity)) return null;
  const net = divide(hundredths(unitPrice) * hundredths(quantity), 100n);
  return Number(net + divide(net * hundredths(vatRate), 10_000n)) / 100;
}

export function filterListings(rows: PortalListing[], search: string, city: string): PortalListing[] {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => (!city || r.city === city)
    && (!q || [r.offer_name, r.offer_description, r.company_name, r.category].some((v) => v.toLowerCase().includes(q))));
}

export function utmFrom(search: string): Record<string, string> {
  const p = new URLSearchParams(search);
  const out: Record<string, string> = {};
  for (const k of ['source', 'medium', 'campaign', 'term', 'content']) {
    const v = p.get(`utm_${k}`);
    if (v) out[k] = v.slice(0, 120);
  }
  return out;
}
