import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import seo from '@/lib/seo/seo-copy.json';
import { companyPage, GET, renderPage, SITE, type Row } from '../../api/portal-page';

// jsdom has no AbortSignal.timeout; Vercel's Node does.
AbortSignal.timeout ??= () => new AbortController().signal;

const OFFER = '11111111-2222-3333-4444-555555555555';
const row: Row = {
  slug: 'bo-as-abc123', company_name: "Bo's <script>alert(1)</script> $& ApS", company_description: 'Vi pudser "alt"', city: 'Roskilde',
  category: 'Rengøring', offer_id: OFFER, offer_name: 'Vinduer', offer_description: 'Ude og inde', price_unit: 'vindue', currency: 'DKK',
  unit_price_incl_vat: 50, postal_address: 'Vej 1', cvr_number: '12345678',
};
const template = readFileSync('index.html', 'utf8');
const answer = (body: unknown, status = 200) => vi.fn(async (input: unknown) => String(input).includes('/rest/v1/')
  ? new Response(JSON.stringify(body), { status }) : new Response(template));
const get = (path: string) => GET(new Request(`https://preview.example${path}`));

describe('portal pages for crawlers', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const configure = (fetcher: ReturnType<typeof answer>) => {
    vi.stubEnv('VITE_SUPABASE_URL', 'http://db.test');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'anon');
    vi.stubGlobal('fetch', fetcher);
  };

  it('uses the public address of the site', () => expect(SITE).toBe(seo.siteUrl));

  it("puts the company's own title, text and address in the page, escaped", () => {
    const html = renderPage(template, companyPage([row], row.slug));
    expect(html).toContain('<meta property="og:title" content="Bo&#39;s &#60;script&#62;alert(1)&#60;/script&#62; $&#38; ApS · Roskilde | AI Agency Danmark">');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/da/tilbud/bo-as-abc123" />`);
    expect(html).toContain('Vi pudser &#34;alt&#34;');
    expect(html).not.toContain('hreflang="en"');
    // Only this company's structured data, not the front page's.
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(ld).toHaveLength(1);
    expect(JSON.parse(ld[0][1]).name).toBe(row.company_name);
    expect(html).toContain('<div id="root"><main>');
  });

  it('answers 200 for a public offer and reads the slug from the path', async () => {
    const fetcher = answer([row]);
    configure(fetcher);
    const res = await get(`/da/tilbud/${row.slug}/${OFFER}?utm_source=facebook`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('50,00');
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ _slug: row.slug, _offer_id: OFFER });
  });

  it('ignores a slug in the query of a visited page', async () => {
    const fetcher = answer([row]);
    configure(fetcher);
    await get('/da/tilbud?slug=anden-abc123');
    expect(fetcher.mock.calls.every(([input]) => !String(input).includes('/rest/v1/'))).toBe(true);
  });

  it('answers 404 and noindex for a page that is gone', async () => {
    configure(answer([]));
    const res = await get('/api/portal-page?slug=vaek-abc123');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('content="noindex, nofollow"');
  });

  it('answers 503 with a working app when the database cannot be reached', async () => {
    configure(answer({}, 500));
    const res = await get(`/da/tilbud/${row.slug}`);
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('120');
    expect(await res.text()).toContain('type="module"');
  });
});
