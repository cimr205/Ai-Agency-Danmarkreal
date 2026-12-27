// Build-time prerender for the public marketing pages.
//
// The site is a Vite SPA: without this, every URL returns the same index.html
// (one title, one canonical, an empty <div id="root">), so crawlers see no
// per-page metadata and no text. This writes one static HTML file per public
// route with its own <head> and the page's real copy inside #root. React's
// createRoot replaces that markup on load, so users get the normal app.
//
// The copy is taken from the same sources the components render (messages/*.json
// and the strings hard-coded in Hero.tsx / the legal pages), never invented here.

export const LOCALES = ['da', 'en', 'de'];
export const PAGES = ['/', '/kontakt', '/privacy', '/terms', '/dpa'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Title/description per page; German uses its own copy where it exists, else English, as SeoManager does. */
export function pageMeta(seo, locale, page) {
  const key = page === '/' ? 'home' : page === '/kontakt' ? 'contact' : page.slice(1);
  const c = seo.copy[locale]?.[`${key}Title`] ? seo.copy[locale] : seo.copy.en;
  return { title: c[`${key}Title`], description: c[`${key}Description`] };
}

export function pageUrl(siteUrl, locale, page) {
  return `${siteUrl}/${locale}${page === '/' ? '' : page}`;
}

/** Rewrites the <head> of the built index.html for one route. */
export function renderHead(html, { siteUrl, locale, page, title, description, locales = LOCALES }) {
  const url = pageUrl(siteUrl, locale, page);
  const alternates = [...locales.map((l) => [l, l]), ['x-default', 'da']]
    .map(([hl, l]) => `<link rel="alternate" hreflang="${hl}" href="${pageUrl(siteUrl, l, page)}" />`).join('\n    ');
  const ogLocale = { da: 'da_DK', en: 'en_US', de: 'de_DE' }[locale];
  const replace = (re, value, label) => {
    if (!re.test(html)) throw new Error(`prerender: ${label} not found in index.html`);
    html = html.replace(re, value);
  };
  replace(/<html lang="[^"]*"/, `<html lang="${locale}"`, 'html lang');
  replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`, 'title');
  replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(description)}">`, 'meta description');
  replace(/<link rel="canonical" href="[^"]*"\s*\/>/, `<link rel="canonical" href="${url}" />`, 'canonical');
  replace(/(<link rel="alternate" hreflang="[^"]*" href="[^"]*"\s*\/>\s*)+/, `${alternates}\n    `, 'hreflang');
  replace(/<meta property="og:url" content="[^"]*"\s*\/>/, `<meta property="og:url" content="${url}" />`, 'og:url');
  replace(/<meta property="og:title" content="[^"]*"\s*\/>/, `<meta property="og:title" content="${esc(title)}" />`, 'og:title');
  replace(/<meta property="og:description" content="[^"]*"\s*\/>/, `<meta property="og:description" content="${esc(description)}" />`, 'og:description');
  replace(/<meta property="og:locale" content="[^"]*"\s*\/>/, `<meta property="og:locale" content="${ogLocale}" />`, 'og:locale');
  replace(/<meta name="twitter:title" content="[^"]*"\s*\/>/, `<meta name="twitter:title" content="${esc(title)}" />`, 'twitter:title');
  replace(/<meta name="twitter:description" content="[^"]*"\s*\/>/, `<meta name="twitter:description" content="${esc(description)}" />`, 'twitter:description');
  return html;
}

export function injectRoot(html, body) {
  if (!html.includes('<div id="root"></div>')) throw new Error('prerender: empty #root not found in index.html');
  return html.replace('<div id="root"></div>', `<div id="root">${body}</div>`);
}

export const INDUSTRIES = ['Trades', 'Appointments', 'Retail', 'Advisers', 'Hospitality'];
const FEATURES = ['Crm', 'Ai', 'Hr', 'Invoice', 'Leads', 'Calendar', 'Tasks', 'Inbox'];

/** Static copy of the landing page. `hero` comes from Hero.tsx (da / non-da);
 *  `hero.headings` holds the section h2s that Features/Pricing/FAQ hard-code, so
 *  crawlers see the same headings as users. Falls back to messages/*.json. */
export function homeBody(m, hero, nav) {
  const L = m.landing;
  const H = hero.headings || {};
  const f = FEATURES.map((k) => `<li><h3>${esc(L[`feature${k}`])}</h3><p>${esc(L[`feature${k}Desc`])}</p></li>`).join('');
  const industries = INDUSTRIES.map((k) => `<li><h3>${esc(L[`industry${k}Title`])}</h3><p>${esc(L[`industry${k}Body`])}</p></li>`).join('');
  const pricing = Array.from({ length: 10 }, (_, i) => `<li>${esc(L[`pricingF${i + 1}`])}</li>`).join('');
  const faq = Array.from({ length: 5 }, (_, i) => `<h3>${esc(L[`faq${i + 1}q`])}</h3><p>${esc(L[`faq${i + 1}a`])}</p>`).join('');
  return `<main><h1>${esc(hero.h1)}</h1><p>${esc(hero.subtitle)}</p>`
    + `<section id="features"><h2>${esc(H.features || `${L.featuresTitle} ${L.featuresHighlight}`)}</h2><p>${esc(L.featuresSubtitle)}</p><ul>${f}</ul></section>`
    + `<section id="industries"><h2>${esc(`${L.industriesHeadlinePre} ${L.industriesHeadlineItalic} ${L.industriesHeadlinePost}`)}</h2><p>${esc(L.industriesSubtitle)}</p><ul>${industries}</ul></section>`
    + `<section id="pricing"><h2>${esc(H.pricing || L.pricingTitle)}</h2><p>${esc(L.pricingDesc)}</p><p>499 kr. ${esc(L.pricingPer)}</p><ul>${pricing}</ul></section>`
    + `<section id="faq"><h2>${esc(H.faq || L.faqTitle)}</h2>${faq}</section></main>${nav}`;
}

/** Static copy of ContactPage.tsx. No form: it needs JavaScript, so the phone number is the way in without it. */
export function contactBody(m, nav) {
  const C = m.contactPage;
  return `<main><h1>${esc(C.title)}</h1><p>${esc(C.intro)}</p><p>${esc(C.allIndustries)}</p>`
    + `<p>${esc(C.phoneLabel)}: <a href="tel:+4536233865">+45 36 23 38 65</a></p></main>${nav}`;
}

/** h1/h2 headings of a legal page, read from its TSX source (`isDa ? 'x' : 'y'`). */
export function legalHeadings(tsx, isDa) {
  const out = [];
  for (const m of tsx.matchAll(/<(h1|h2)[^>]*>\{isDa \? '((?:[^'\\]|\\.)*)' : '((?:[^'\\]|\\.)*)'\}<\/\1>/g)) {
    out.push({ tag: m[1], text: (isDa ? m[2] : m[3]).replace(/\\'/g, "'") });
  }
  return out;
}

export function legalBody(headings, nav) {
  return `<main>${headings.map((h) => `<${h.tag}>${esc(h.text)}</${h.tag}>`).join('')}</main>${nav}`;
}

export function navLinks(locale, labels) {
  const items = [['/', labels.home], ...(labels.guide ? [['/guide', labels.guide]] : []), ...(labels.contact ? [['/kontakt', labels.contact]] : []), ['/privacy', labels.privacy], ['/terms', labels.terms], ['/dpa', labels.dpa]]
    .map(([p, l]) => `<li><a href="/${locale}${p === '/' ? '' : p}">${esc(l)}</a></li>`).join('');
  const langs = LOCALES.filter((l) => l !== locale).map((l) => `<li><a href="/${l}" hreflang="${l}">${l.toUpperCase()}</a></li>`).join('');
  return `<nav><ul>${items}${langs}</ul></nav><p>AI Agency Danmark · CVR 45949923</p>`;
}

// ── published guides (SEO autopilot articles, per language: a.lang, default da) ──

export const GUIDE_PATH_RE = /^\/[a-z0-9\-/]{1,120}$/;

/** Static body of one guide. `html` is the article's Markdown already rendered (no raw HTML allowed). */
const ALL_GUIDES = { da: 'Alle guides', en: 'All guides', de: 'Alle Ratgeber' };
const GUIDES_H1 = { da: 'Guides', en: 'Guides', de: 'Ratgeber' };
export const articleLang = (a) => (a.lang === 'en' || a.lang === 'de' ? a.lang : 'da');

export function articleBody(a, html, nav, locale = 'da') {
  const date = a.published_at ? publishedLine(a, locale) : '';
  return `<main><p><a href="/${locale}/guide">${ALL_GUIDES[locale]}</a></p><article lang="${locale}"><h1>${esc(a.h1 || a.title)}</h1>${date}${html}</article></main>${nav}`;
}

export function guideIndexBody(articles, nav, locale = 'da') {
  const items = articles.map((a) => `<li><a href="/${locale}/guide${a.path}">${esc(a.h1 || a.title)}</a>${a.meta_description ? `<p>${esc(a.meta_description)}</p>` : ''}</li>`).join('');
  return `<main><h1>${GUIDES_H1[locale]}</h1><ul>${items}</ul></main>${nav}`;
}

/** <url> entries for the guide index and every article, inserted into sitemap.xml. */
export function guideSitemapEntries(siteUrl, articles) {
  const entry = (loc, lastmod, priority) => `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${priority}</priority>\n  </url>`;
  const out = [];
  for (const locale of LOCALES) {
    const mine = articles.filter((a) => articleLang(a) === locale);
    if (!mine.length) continue;
    out.push(entry(`${siteUrl}/${locale}/guide`, mine[0].published_at.slice(0, 10), '0.7'));
    for (const a of mine) out.push(entry(`${siteUrl}/${locale}/guide${a.path}`, a.published_at.slice(0, 10), '0.6'));
  }
  return out.join('\n');
}

export function addToSitemap(xml, entries) {
  if (!entries) return xml;
  if (!xml.includes('</urlset>')) throw new Error('prerender: </urlset> not found in sitemap.xml');
  return xml.replace('</urlset>', `${entries}\n</urlset>`);
}

// ── AI search (ChatGPT, Perplexity, Claude, Google AI) ─────────────────────────
// Answer engines read the static HTML and JSON-LD, not the React app. A guide
// page must say what it is (Article with dates and publisher), where it sits
// (BreadcrumbList) and which questions it answers (its own FAQ), instead of
// repeating the homepage's FAQ, which isn't on that page.

const FAQ_HEADING = /^##\s+(ofte stillede spørgsmål|frequently asked questions|häufig gestellte fragen|faq)\s*$/i;
const plain = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();

/** Question/answer pairs from the article's own FAQ section (### question, text below). */
export function articleFaqs(body) {
  const lines = String(body).split('\n');
  const start = lines.findIndex((l) => FAQ_HEADING.test(l.trim()));
  if (start < 0) return [];
  const out = [];
  let q = null;
  let a = [];
  const flush = () => { if (q && plain(a.join(' '))) out.push({ q, a: plain(a.join(' ')) }); };
  for (const raw of lines.slice(start + 1)) {
    const l = raw.trim();
    if (/^##\s/.test(l)) break;
    const h = l.match(/^###\s+(.*)$/) || l.match(/^\*\*(.+?)\*\*$/);
    if (h) { flush(); q = plain(h[1]).replace(/^\d+[.)]\s*/, ''); a = []; }
    else if (q && l) a.push(l);
  }
  flush();
  return out.slice(0, 10);
}

const GUIDES_NAME = { da: 'Guides', en: 'Guides', de: 'Ratgeber' };

/** JSON-LD for one guide: the site's Organization/SoftwareApplication + Article, breadcrumbs, own FAQ. */
export function articleJsonLd(template, { siteUrl, locale, a }) {
  const m = template.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('prerender: JSON-LD not found in index.html');
  const site = JSON.parse(m[1]);
  const keep = (site['@graph'] || []).filter((n) => n['@type'] !== 'FAQPage');
  const url = `${siteUrl}/${locale}/guide${a.path}`;
  const org = { '@id': `${siteUrl}/#organization` };
  const graph = [
    ...keep,
    {
      '@type': 'Article',
      '@id': `${url}#article`,
      headline: a.h1 || a.title,
      description: a.meta_description || undefined,
      inLanguage: locale,
      datePublished: a.published_at,
      dateModified: a.published_at,
      author: org,
      publisher: org,
      about: { '@id': `${siteUrl}/#software` },
      mainEntityOfPage: url,
      url,
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'AI Agency Danmark', item: `${siteUrl}/${locale}` },
        { '@type': 'ListItem', position: 2, name: GUIDES_NAME[locale], item: `${siteUrl}/${locale}/guide` },
        { '@type': 'ListItem', position: 3, name: a.h1 || a.title, item: url },
      ],
    },
  ];
  const faqs = articleFaqs(a.body);
  if (faqs.length) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${url}#faq`,
      mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    });
  }
  // "</" can't end the script early inside JSON.
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2).replace(/<\//g, '<\\/');
  return template.replace(m[0], `<script type="application/ld+json">\n${json}\n    </script>`);
}

const PUBLISHED = { da: 'Udgivet', en: 'Published', de: 'Veröffentlicht' };
const DATE_LOCALE = { da: 'da-DK', en: 'en-GB', de: 'de-DE' };
export function publishedLine(a, locale) {
  const d = new Date(a.published_at);
  return `<p><time datetime="${esc(a.published_at)}">${PUBLISHED[locale]} ${esc(d.toLocaleDateString(DATE_LOCALE[locale], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Copenhagen' }))}</time></p>`;
}

/** llms.txt section listing every published guide, so AI assistants find them. */
export function llmsGuideSection(siteUrl, articles) {
  const HEAD = { da: 'Guides (Danish)', en: 'Guides (English)', de: 'Guides (German)' };
  const parts = [];
  for (const locale of LOCALES) {
    const mine = articles.filter((a) => articleLang(a) === locale);
    if (!mine.length) continue;
    const items = mine.map((a) => `- [${plain(a.h1 || a.title).replace(/[[\]]/g, '')}](${siteUrl}/${locale}/guide${a.path})${a.meta_description ? `: ${plain(a.meta_description)}` : ''}`);
    parts.push(`## ${HEAD[locale]}\n\n${items.join('\n')}`);
  }
  return parts.join('\n\n');
}

export function addToLlmsTxt(txt, section) {
  if (!section) return txt;
  // Before "## Notes" when present, so the facts stay at the top and notes at the end.
  const i = txt.indexOf('\n## Notes');
  return i < 0 ? `${txt.trimEnd()}\n\n${section}\n` : `${txt.slice(0, i).trimEnd()}\n\n${section}\n${txt.slice(i)}`;
}
