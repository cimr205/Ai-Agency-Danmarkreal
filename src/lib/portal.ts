/** Rules for the public offer portal. */
import seo from '@/lib/seo/seo-copy.json';
export interface PortalListing {
  slug: string; company_name: string; company_description: string; city: string; category: string;
  privacy_url: string; contact_email: string; consent_text: string; offer_id: string; offer_name: string; offer_description: string;
  not_included: string; price_note: string | null; price_unit: string | null; currency: string;
  unit_price_incl_vat: number | null; unit_price: number | null; vat_rate: number;
  cvr_number: string; postal_address: string;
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

export const formatMoney = (value: number, currency: string, locale: string) =>
  new Intl.NumberFormat(locale === 'en' ? 'en-GB' : locale === 'de' ? 'de-DE' : 'da-DK', { style: 'currency', currency }).format(value);

/** The company's own policy, or the page we host when it has none. */
export const privacyLink = (row: Pick<PortalListing, 'privacy_url' | 'slug'>, locale: string) =>
  row.privacy_url || `/${locale}/tilbud/${row.slug}/privatliv`;

/** The address a company shares. Always the public website, never a preview host. */
export const portalShareUrl = (slug: string) => `${seo.siteUrl}/da/tilbud/${slug}`;

export function setPageMeta(title: string, description: string) {
  document.title = title;
  document.head.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute('content', description.slice(0, 160));
}

/** The campaign parameters, carried from page to page until the request is sent. */
export function utmQuery(search: string): string {
  const utm = Object.entries(utmFrom(search));
  return utm.length ? `?${new URLSearchParams(utm.map(([k, v]) => [`utm_${k}`, v]))}` : '';
}

/** A page whose company or offer is gone must not stay in search results. */
export function setNoIndex() {
  document.head.querySelector<HTMLMetaElement>('meta[name="robots"]')?.setAttribute('content', 'noindex, nofollow');
}

/**
 * The API returns at most 1000 rows a call; the portal must show them all.
 * Same as supabase/functions/_shared/portalPaging.ts: the website build does not
 * include that folder.
 */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, size = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if ((data?.length ?? 0) < size) return out;
  }
}
