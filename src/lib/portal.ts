/** Pure rules for the public offer portal. */
export interface PortalListing {
  slug: string; company_name: string; company_description: string; city: string; category: string;
  privacy_url: string; consent_text: string; offer_id: string; offer_name: string; offer_description: string;
  not_included: string; price_note: string | null; price_unit: string | null; currency: string;
  unit_price_incl_vat: number | null; unit_price: number | null; vat_rate: number;
}

const cents = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Same rounding as the database (net, then VAT), which refuses any other total. */
export function estimateTotal(unitPrice: number | null, vatRate: number, quantity: number): number | null {
  if (unitPrice == null || !(quantity > 0)) return null;
  const net = cents(Number(unitPrice) * quantity);
  return cents(net + cents((net * Number(vatRate)) / 100));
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
