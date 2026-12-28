// The portal pages as crawlers see them. The app is rendered in the browser, so
// without this Facebook and Google read the front page's title for every company.
// Takes the built index.html, puts this page's title, description and content in
// it, and lets the app take over as usual.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const SITE = 'https://www.aiagencydanmark.dk';
const SLUG = /^[a-z0-9-]{3,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Row {
  slug: string; company_name: string; company_description: string; city: string; category: string;
  offer_id: string; offer_name: string; offer_description: string; price_unit: string | null; currency: string;
  unit_price_incl_vat: number | null; postal_address: string; cvr_number: string;
}

export interface Page { status: number; title: string; description: string; path: string; body: string; jsonLd?: unknown; index: boolean }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const price = (r: Row) => r.unit_price_incl_vat == null ? 'Pris efter aftale'
  : `${new Intl.NumberFormat('da-DK', { style: 'currency', currency: r.currency }).format(Number(r.unit_price_incl_vat))}${r.price_unit ? ` / ${r.price_unit}` : ''} inkl. moms`;

export function listPage(): Page {
  const title = 'Find priser og tilbud | AI Agency Danmark';
  const description = 'Se priser fra lokale virksomheder og send en forespørgsel direkte til den, du vælger.';
  return { status: 200, index: true, path: '/da/tilbud', title, description, body: `<main><h1>Find priser og tilbud</h1><p>${esc(description)}</p></main>` };
}

/** `rows` are the company's public offers; none means the page does not exist. */
export function companyPage(rows: Row[], slug: string, offerId?: string): Page {
  const c = rows.find((r) => !offerId || r.offer_id === offerId);
  if (!c) {
    return { status: 404, index: false, path: `/da/tilbud/${slug}`, title: 'Tilbuddet findes ikke længere | AI Agency Danmark',
      description: 'Tilbuddet findes ikke længere.', body: '<main><h1>Tilbuddet findes ikke længere</h1></main>' };
  }
  const shown = offerId ? [c] : rows;
  const path = `/da/tilbud/${c.slug}${offerId ? `/${c.offer_id}` : ''}`;
  const title = offerId ? `${c.offer_name} · ${c.company_name} | AI Agency Danmark` : `${c.company_name} · ${c.city} | AI Agency Danmark`;
  const description = oneLine(offerId
    ? `${price(c)}. ${c.offer_description || `${c.offer_name} fra ${c.company_name} i ${c.city}`}`
    : c.company_description || `${c.category} i ${c.city}: se priser og send en forespørgsel til ${c.company_name}.`, 200);
  return {
    status: 200, index: true, path, title, description,
    body: `<main><h1>${esc(offerId ? c.offer_name : c.company_name)}</h1><p>${esc(c.company_name)} · ${esc(c.category)} · ${esc(c.city)}</p><p>${esc(description)}</p>`
      + `<ul>${shown.map((r) => `<li><a href="/da/tilbud/${esc(r.slug)}/${esc(r.offer_id)}">${esc(r.offer_name)}</a>: ${esc(price(r))}</li>`).join('')}</ul></main>`,
    jsonLd: {
      '@context': 'https://schema.org', '@type': 'LocalBusiness', name: c.company_name, url: `${SITE}/da/tilbud/${c.slug}`,
      ...(c.company_description ? { description: c.company_description } : {}),
      address: { '@type': 'PostalAddress', ...(c.postal_address ? { streetAddress: c.postal_address } : {}), addressLocality: c.city, addressCountry: 'DK' },
      makesOffer: shown.map((r) => ({
        '@type': 'Offer', itemOffered: { '@type': 'Service', name: r.offer_name },
        ...(r.unit_price_incl_vat == null ? {} : { price: Number(r.unit_price_incl_vat), priceCurrency: r.currency }),
      })),
    },
  };
}

/** Company texts are tenant input: everything is escaped, and replacements are
 *  functions so a "$" in a name is not read as a pattern. */
export function renderPage(template: string, page: Page): string {
  const url = `${SITE}${page.path}`;
  let html = template
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')
    .replace(/<link rel="alternate" hreflang="[^"]*" href="[^"]*"\s*\/?>/g, '')
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(page.title)}</title>`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${esc(url)}" />`)
    .replace(/<meta name="robots" content="[^"]*"\s*\/?>/, () => `<meta name="robots" content="${page.index ? 'index, follow' : 'noindex, nofollow'}">`);
  const meta: Array<[string, string]> = [
    ['name="description"', page.description], ['property="og:url"', url], ['property="og:title"', page.title],
    ['property="og:description"', page.description], ['name="twitter:title"', page.title], ['name="twitter:description"', page.description],
  ];
  for (const [key, value] of meta) {
    html = html.replace(new RegExp(`<meta ${key} content="[^"]*"\\s*/?>`), () => `<meta ${key} content="${esc(value)}">`);
  }
  if (page.jsonLd) {
    const json = JSON.stringify(page.jsonLd).replace(/</g, '\\u003c');
    html = html.replace('</head>', () => `<script type="application/ld+json">${json}</script></head>`);
  }
  // The app replaces this as soon as it starts.
  return html.replace(/<div id="root">[\s\S]*?<\/div>(?=\s*(<script|<\/body>))/, () => `<div id="root">${page.body}</div>`);
}

/** The build's untouched index.html; if it was not bundled, the site's own /da. */
async function template(origin: string): Promise<string> {
  try {
    return await readFile(join(process.cwd(), '.portal-template', 'index.html'), 'utf8');
  } catch {
    const res = await fetch(`${origin}/da`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`template: HTTP ${res.status}`);
    return res.text();
  }
}

async function publicRows(slug: string, offerId?: string): Promise<Row[]> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Supabase is not configured');
  const res = await fetch(`${url}/rest/v1/rpc/portal_listings`, {
    method: 'POST', headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ _slug: slug, ...(offerId ? { _offer_id: offerId } : {}) }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`portal_listings: HTTP ${res.status}`);
  return res.json() as Promise<Row[]>;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  // After a rewrite the function sees either the visited path or the query we set.
  const [, pathSlug, pathOffer] = url.pathname.match(/^\/(?:da|en|de)\/tilbud(?:\/([^/]+))?(?:\/([^/]+))?\/?$/) ?? [];
  // A visited path decides alone: a visitor's ?slug= must not swap the page.
  const visited = /^\/(?:da|en|de)\/tilbud/.test(url.pathname);
  const slug = (visited ? pathSlug : url.searchParams.get('slug')) ?? undefined;
  const offer = (visited ? pathOffer : url.searchParams.get('offer')) ?? undefined;

  let page: Page;
  const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
  if (!slug) page = listPage();
  else if (!SLUG.test(slug) || (offer && !UUID.test(offer))) page = companyPage([], 'ukendt');
  else {
    try {
      page = companyPage(await publicRows(slug, offer), slug, offer);
    } catch (e) {
      console.error('portal-page', e instanceof Error ? e.message : e);
      // The app still loads and shows its own error. 503 keeps a search engine
      // from filing the front page's text under this company.
      page = { ...listPage(), status: 503, index: false, path: '/da/tilbud' };
      headers['Retry-After'] = '120';
    }
  }
  try {
    return new Response(renderPage(await template(url.origin), page), { status: page.status, headers });
  } catch (e) {
    console.error('portal-page', e instanceof Error ? e.message : e);
    return new Response('<!doctype html><meta name="robots" content="noindex"><p>Siden kan ikke vises lige nu. Prøv igen om lidt.</p>',
      { status: 503, headers: { ...headers, 'Retry-After': '120' } });
  }
}
