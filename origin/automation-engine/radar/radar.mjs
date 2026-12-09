// ORIGIN Trend Radar core. Pure functions, no dependencies, so the same code runs in an n8n Code
// node, in the local runner and in tests.
//
// Honesty rules:
//  - Sources are public feeds/APIs only (no scraping). We store what the source returned.
//  - The model never invents metrics. It only judges B2B relevance and proposes an angle.
//  - Model output is validated and clamped; anything malformed is rejected, not "fixed up".
//  - Priority and decision are computed here, deterministically, not by the model.
//  - Nothing in this module publishes anything.

export const PROMPT_VERSION = 'radar-v2';

export const SOURCES = {
  google_trends_dk: { url: 'https://trends.google.com/trending/rss?geo=DK', region: 'DK', kind: 'google_rss' },
  google_trends_us: { url: 'https://trends.google.com/trending/rss?geo=US', region: 'US', kind: 'google_rss' },
  hackernews_top:   { url: 'https://hacker-news.firebaseio.com/v0/topstories.json', region: 'GLOBAL', kind: 'hn' },
  // Danish business/tech media, public RSS feeds (headlines + links only).
  dk_borsen:        { url: 'https://borsen.dk/rss', region: 'DK', kind: 'google_rss' },
  dk_computerworld: { url: 'https://www.computerworld.dk/rss/all', region: 'DK', kind: 'google_rss' },
  dk_version2:      { url: 'https://www.version2.dk/rss', region: 'DK', kind: 'google_rss' },
  dk_dr_penge:      { url: 'https://www.dr.dk/nyheder/service/feeds/penge', region: 'DK', kind: 'google_rss' },
  // Google News public RSS search, English small-business angle.
  news_smb_ai_us:   { url: gnews('"small business" AI OR automation OR CRM', 'en', 'US'), region: 'US', kind: 'google_rss' },
};
function gnews(q, hl, gl) {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:2d')}&hl=${hl}&gl=${gl}&ceid=${gl}:${hl}`;
}

export const WEIGHTS = { b2b_relevance: 0.35, viral_potential: 0.30, brand_fit: 0.25, safety: 0.10 };
export const THRESHOLDS = { pursue: 7.0, watch: 5.0, maxRiskForPursue: 4.0 };

const decode = (s) => String(s ?? '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : null; };

/** Google Trends "trending now" RSS -> topic rows. */
export function parseGoogleTrendsRss(xml, source) {
  const meta = SOURCES[source];
  const items = String(xml).split('<item>').slice(1).map((chunk) => chunk.split('</item>')[0]);
  return items.map((it) => {
    const title = tag(it, 'title');
    const news = [...it.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)].map((m) => decode(m[1])).slice(0, 3);
    return title && {
      source, region: meta.region, title: title.slice(0, 500),
      url: tag(it, 'ht:news_item_url') || tag(it, 'link'),
      traffic_hint: tag(it, 'ht:approx_traffic'),
      raw: { pubDate: tag(it, 'pubDate'), news },
    };
  }).filter(Boolean);
}

/** Hacker News item JSON -> topic row (stories only). */
export function normalizeHnItem(item) {
  if (!item || item.type !== 'story' || !item.title || item.dead || item.deleted) return null;
  return {
    source: 'hackernews_top', region: 'GLOBAL', title: String(item.title).slice(0, 500),
    url: item.url || `https://news.ycombinator.com/item?id=${item.id}`,
    traffic_hint: `${item.score ?? 0} points, ${item.descendants ?? 0} comments`,
    raw: { hn_id: item.id, score: item.score ?? 0, comments: item.descendants ?? 0, time: item.time ?? null },
  };
}

export function dedupeKey(tenantId, t) {
  const norm = t.title.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return `${tenantId}:${t.source}:${norm}`.slice(0, 300);
}

// Cheap keyword hint, only used to decide WHICH pending topics the (slow) model sees first.
// It never sets a score or a decision.
const HINT_TERMS = ['ai', 'kunstig intelligens', 'automati', 'smv', 'virksomhed', 'erhverv', 'b2b', 'salg', 'kunde', 'faktura',
  'leads', 'crm', 'medarbejder', 'ansat', 'løn', 'produktivitet', 'digital', 'software', 'saas', 'startup', 'iværksæt',
  'small business', 'business', 'sales', 'customer', 'invoice', 'automation', 'employee', 'hiring', 'productivity',
  'agent', 'llm', 'chatgpt', 'openai', 'workflow', 'marketing', 'tiktok', 'linkedin', 'konsulent', 'bureau', 'agency'];
export function relevanceHint(title) {
  const t = ` ${String(title).toLowerCase()} `;
  return HINT_TERMS.reduce((n, k) => n + (k.length <= 3 ? (new RegExp(`[^a-zæøå]${k}[^a-zæøå]`).test(t) ? 1 : 0) : (t.includes(k) ? 1 : 0)), 0);
}

/** Prompt for one topic. The model answers with strict JSON only. */
export function buildPrompt(topic, brand = BRAND) {
  const context = [
    `Topic: ${topic.title}`,
    `Source: ${topic.source} (${topic.region})`,
    topic.traffic_hint ? `Source traffic/engagement: ${topic.traffic_hint}` : null,
    topic.raw?.news?.length ? `Related headlines: ${topic.raw.news.join(' | ')}` : null,
  ].filter(Boolean).join('\n');
  return {
    system: [
      `You are a B2B short-video strategist for ${brand.name}: ${brand.description}`,
      `Audience: ${brand.audience}.`,
      'Judge whether a trending topic can become a credible, useful B2B short video for this brand.',
      'Never invent statistics, quotes or facts. Do not reuse other creators\' content, music or likeness; the topic is only inspiration.',
      'Risk scale (brand-safety / misleading-claim risk, NOT business difficulty):',
      '  0-3 = ordinary business, technology, economy or work topic that can be discussed factually.',
      '  4-6 = sensitive but usable with care (security incidents, layoffs, regulation).',
      '  7-10 = tragedy, war, politics/elections, health scares, crime, or a named private person or celebrity.',
      'A celebrity, athlete or sports topic has b2b_relevance <= 2. Never claim the product does something it does not.',
      'Reply with ONE JSON object and nothing else.',
    ].join('\n'),
    user: `${context}\n\nReturn JSON with exactly these keys:\n` +
      '{"b2b_relevance":0-10,"viral_potential":0-10,"brand_fit":0-10,"risk":0-10,' +
      '"angle":"one sentence","hook_da":"Danish hook, max 12 words","hook_en":"English hook, max 12 words",' +
      '"outline":["3-5 short beats"],"video_format":"e.g. talking-head, screen-demo, text-on-screen","reasons":["2-3 short reasons"]}',
  };
}

export const BRAND = {
  name: 'AI Agency Danmark',
  description: 'one system for Danish B2B service firms: leads, deals, quotes, invoices, tasks, HR and AI assistance.',
  audience: 'owners and managers of Danish B2B service companies with 3-30 employees (agencies, consultants, trades)',
};

const num = (x) => (typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN);
const score = (x) => { const n = num(x); return Number.isFinite(n) && n >= 0 && n <= 10 ? Math.round(n * 10) / 10 : null; };
const text = (x, max) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null);

/** Extract and validate the model's JSON. Returns {ok, analysis} or {ok:false, error}. */
export function parseAnalysis(raw) {
  let obj;
  try {
    const s = String(raw ?? '');
    const start = s.indexOf('{'), end = s.lastIndexOf('}');
    if (start < 0 || end <= start) return { ok: false, error: 'no JSON object in model output' };
    obj = JSON.parse(s.slice(start, end + 1));
  } catch (e) { return { ok: false, error: `invalid JSON: ${e.message}` }; }
  const a = {
    b2b_relevance: score(obj.b2b_relevance), viral_potential: score(obj.viral_potential),
    brand_fit: score(obj.brand_fit), risk: score(obj.risk),
  };
  const missing = Object.entries(a).filter(([, v]) => v === null).map(([k]) => k);
  if (missing.length) return { ok: false, error: `missing/out-of-range scores: ${missing.join(', ')}` };
  return {
    ok: true,
    analysis: {
      ...a,
      angle: text(obj.angle, 400), hook_da: text(obj.hook_da, 160), hook_en: text(obj.hook_en, 160),
      outline: Array.isArray(obj.outline) ? obj.outline.map((x) => text(x, 200)).filter(Boolean).slice(0, 6) : [],
      video_format: text(obj.video_format, 80),
      reasons: Array.isArray(obj.reasons) ? obj.reasons.map((x) => text(x, 200)).filter(Boolean).slice(0, 4) : [],
    },
  };
}

/** Deterministic priority + decision from validated scores. */
export function decide(a) {
  const p = WEIGHTS.b2b_relevance * a.b2b_relevance + WEIGHTS.viral_potential * a.viral_potential +
    WEIGHTS.brand_fit * a.brand_fit + WEIGHTS.safety * (10 - a.risk);
  const priority = Math.round(Math.min(10, Math.max(0, p)) * 10) / 10;
  let decision = 'skip';
  if (priority >= THRESHOLDS.pursue && a.risk <= THRESHOLDS.maxRiskForPursue) decision = 'pursue';
  else if (priority >= THRESHOLDS.watch && a.risk <= 6) decision = 'watch';
  return { priority, decision };
}
