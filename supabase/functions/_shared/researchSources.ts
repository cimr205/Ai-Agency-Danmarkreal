// Market research connectors with one shared contract. Each adapter returns
// candidates that carry their own evidence (the URL and text the claim rests
// on). Nothing here invents a company, a contact or a buying signal: a
// candidate without an evidence URL is dropped before qualification.
//
// Brave Web Search: GET https://api.search.brave.com/res/v1/web/search,
//   header X-Subscription-Token, params q (1-600 chars), country, search_lang,
//   count (1-20), offset (0-9). Needs BRAVE_SEARCH_API_KEY (paid plan).
// TED Search API v3: POST https://api.ted.europa.eu/v3/notices/search,
//   anonymous, fair use 700 requests/min per IP. Notices may be reused
//   commercially (TED legal notice). Verified live 2026-12-22.

export type ResearchSource = "brave" | "ted";
export type SignalKind = "web_mention" | "public_tender" | "tender_awarded" | "news" | "register_verified" | "site_contact";
export type ConnectorIssue =
  | "not_configured" | "key_rejected" | "rate_limited" | "no_credits"
  | "http_error" | "invalid_response" | "timeout" | "invalid_request";

export interface Evidence {
  url: string;
  text: string;
  observedAt: string;
}

export interface ResearchCandidate {
  source: ResearchSource;
  sourceRef: string;
  name: string;
  website: string | null;
  country: string | null;
  signals: Array<{ kind: SignalKind; evidence: Evidence }>;
}

export type ConnectorResult =
  | { ok: true; candidates: ResearchCandidate[]; requests: number; hasMore: boolean }
  | { ok: false; issue: ConnectorIssue; requests: number; status?: number };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

function issueFromStatus(status: number): ConnectorIssue {
  if (status === 401 || status === 403 || status === 404 || status === 422) return "key_rejected";
  if (status === 429) return "rate_limited";
  if (status === 402) return "no_credits";
  return "http_error";
}

async function timed(fetcher: Fetch, url: string, init: RequestInit, ms: number) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetcher(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export function domainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

// Directories, social networks and marketplaces are not the company itself.
const NOT_A_COMPANY_SITE = [
  "facebook.com", "instagram.com", "linkedin.com", "youtube.com", "tiktok.com", "x.com", "twitter.com",
  "krak.dk", "degulesider.dk", "proff.dk", "trustpilot.com", "trustpilot.dk", "google.com", "wikipedia.org",
  "cvr.dk", "virk.dk", "datacvr.virk.dk", "jobindex.dk", "amazon.com", "ebay.com", "reddit.com",
];
export function isCompanySite(url: string): boolean {
  const d = domainOf(url);
  if (!d) return false;
  return !NOT_A_COMPANY_SITE.some((n) => d === n || d.endsWith(`.${n}`));
}

export interface BraveQuery {
  q: string;
  country?: string;
  searchLang?: string;
  count?: number;
  offset?: number;
}

export async function searchBrave(query: BraveQuery, apiKey: string | undefined, fetcher: Fetch = fetch, now = new Date()): Promise<ConnectorResult> {
  if (!apiKey) return { ok: false, issue: "not_configured", requests: 0 };
  const q = query.q.trim();
  if (q.length < 1 || q.length > 600) return { ok: false, issue: "invalid_request", requests: 0 };
  const params = new URLSearchParams({
    q,
    country: (query.country ?? "DK").toUpperCase(),
    search_lang: query.searchLang ?? "da",
    count: String(Math.min(20, Math.max(1, query.count ?? 20))),
    offset: String(Math.min(9, Math.max(0, query.offset ?? 0))),
    safesearch: "moderate",
  });
  let res: Response;
  try {
    res = await timed(fetcher, `https://api.search.brave.com/res/v1/web/search?${params}`, {
      headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
    }, 10_000);
  } catch {
    return { ok: false, issue: "timeout", requests: 1 };
  }
  if (!res.ok) return { ok: false, issue: issueFromStatus(res.status), requests: 1, status: res.status };
  let body: unknown;
  try { body = await res.json(); } catch { return { ok: false, issue: "invalid_response", requests: 1 }; }
  const web = (body as { web?: { results?: unknown } })?.web;
  const results = Array.isArray(web?.results) ? web!.results as Array<Record<string, unknown>> : null;
  if (!results) {
    // A query with no web hits has no web block; that is an empty answer, not an error.
    if (body && typeof body === "object" && "query" in body) return { ok: true, candidates: [], requests: 1, hasMore: false };
    return { ok: false, issue: "invalid_response", requests: 1 };
  }
  const seen = new Set<string>();
  const candidates: ResearchCandidate[] = [];
  for (const r of results) {
    const url = typeof r.url === "string" ? r.url : "";
    const title = typeof r.title === "string" ? r.title.replace(/<[^>]+>/g, "").trim() : "";
    const description = typeof r.description === "string" ? r.description.replace(/<[^>]+>/g, "").trim() : "";
    const domain = domainOf(url);
    if (!domain || !isCompanySite(url) || seen.has(domain) || !title) continue;
    seen.add(domain);
    candidates.push({
      source: "brave",
      sourceRef: url,
      name: title.split(/\s[|–-]\s/)[0].slice(0, 200),
      website: `https://${domain}`,
      country: (query.country ?? "DK").toUpperCase(),
      signals: [{ kind: "web_mention", evidence: { url, text: description.slice(0, 500), observedAt: now.toISOString() } }],
    });
  }
  const more = (body as { query?: { more_results_available?: boolean } }).query?.more_results_available === true;
  return { ok: true, candidates, requests: 1, hasMore: more };
}

export interface TedQuery {
  buyerCountry?: string; // ISO-3, e.g. DNK
  cpvCodes?: string[];   // 8-digit CPV codes
  publishedSince: string; // YYYYMMDD
  page?: number;
  limit?: number;
}

const CPV = /^\d{8}$/;
const ISO3 = /^[A-Z]{3}$/;
const DATE = /^\d{8}$/;

/** Builds the TED expert query from validated parts only, so no caller text reaches the query language. */
export function tedExpertQuery(q: TedQuery): string | null {
  const country = (q.buyerCountry ?? "DNK").toUpperCase();
  if (!ISO3.test(country) || !DATE.test(q.publishedSince)) return null;
  const cpv = (q.cpvCodes ?? []).filter((c) => CPV.test(c)).slice(0, 20);
  const parts = [`buyer-country=${country}`, `publication-date>=${q.publishedSince}`];
  if (cpv.length) parts.push(`classification-cpv IN (${cpv.join(" ")})`);
  return `${parts.join(" AND ")} SORT BY publication-date DESC`;
}

function firstText(v: unknown, prefer = ["dan", "eng"]): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const obj = v as Record<string, unknown>;
    for (const lang of [...prefer, ...Object.keys(obj)]) {
      const x = obj[lang];
      if (Array.isArray(x) && typeof x[0] === "string") return x[0];
      if (typeof x === "string") return x;
    }
  }
  return "";
}

export async function searchTed(query: TedQuery, fetcher: Fetch = fetch, now = new Date()): Promise<ConnectorResult> {
  const expert = tedExpertQuery(query);
  if (!expert) return { ok: false, issue: "invalid_request", requests: 0 };
  const limit = Math.min(100, Math.max(1, query.limit ?? 50));
  let res: Response;
  try {
    res = await timed(fetcher, "https://api.ted.europa.eu/v3/notices/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        query: expert,
        fields: ["publication-number", "notice-title", "buyer-name", "buyer-country", "classification-cpv", "publication-date", "notice-type"],
        page: Math.max(1, query.page ?? 1),
        limit,
      }),
    }, 15_000);
  } catch {
    return { ok: false, issue: "timeout", requests: 1 };
  }
  if (!res.ok) return { ok: false, issue: issueFromStatus(res.status), requests: 1, status: res.status };
  let body: { notices?: Array<Record<string, unknown>>; totalNoticeCount?: number };
  try { body = await res.json(); } catch { return { ok: false, issue: "invalid_response", requests: 1 }; }
  if (!Array.isArray(body?.notices)) return { ok: false, issue: "invalid_response", requests: 1 };
  const candidates: ResearchCandidate[] = [];
  for (const n of body.notices) {
    const pub = typeof n["publication-number"] === "string" ? n["publication-number"] as string : "";
    const buyer = firstText(n["buyer-name"]).trim();
    if (!/^\d+-\d{4}$/.test(pub) || !buyer) continue;
    const type = typeof n["notice-type"] === "string" ? n["notice-type"] as string : "";
    const awarded = type.startsWith("can");
    candidates.push({
      source: "ted",
      sourceRef: pub,
      name: buyer.slice(0, 200),
      website: null,
      country: (query.buyerCountry ?? "DNK").toUpperCase(),
      signals: [{
        kind: awarded ? "tender_awarded" : "public_tender",
        evidence: { url: `https://ted.europa.eu/da/notice/-/detail/${pub}`, text: firstText(n["notice-title"]).slice(0, 500), observedAt: now.toISOString() },
      }],
    });
  }
  const page = Math.max(1, query.page ?? 1);
  return { ok: true, candidates, requests: 1, hasMore: (body.totalNoticeCount ?? 0) > page * limit };
}

export interface Icp {
  includeTerms: string[];
  excludeTerms: string[];
  country?: string;
}

export interface Qualified {
  candidate: ResearchCandidate;
  score: number;
  reasons: string[];
  qualified: boolean;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

/**
 * Scores a candidate only on the evidence it carries. No evidence, an
 * excluded term or no matching term means not qualified. The threshold is
 * a quality bar: a mission reports fewer leads rather than lower it.
 */
export function qualify(candidate: ResearchCandidate, icp: Icp, threshold = 50): Qualified {
  const reasons: string[] = [];
  const evidence = candidate.signals.filter((s) => /^https:\/\//.test(s.evidence.url));
  if (!evidence.length) return { candidate, score: 0, reasons: ["no_evidence"], qualified: false };
  const text = norm([candidate.name, ...evidence.map((s) => s.evidence.text)].join(" "));
  const excluded = icp.excludeTerms.filter((t) => t.trim() && text.includes(norm(t.trim())));
  if (excluded.length) return { candidate, score: 0, reasons: excluded.map((t) => `excluded:${t}`), qualified: false };
  const hits = icp.includeTerms.filter((t) => t.trim() && text.includes(norm(t.trim())));
  let score = hits.length ? Math.min(70, 40 + (hits.length - 1) * 15) : 0;
  hits.forEach((t) => reasons.push(`matches:${t}`));
  if (evidence.some((s) => s.kind === "public_tender")) { score += 30; reasons.push("open_public_tender"); }
  if (candidate.website) { score += 10; reasons.push("has_website"); }
  if (evidence.some((s) => s.kind === "register_verified")) { score += 15; reasons.push("cvr_verified"); }
  if (evidence.some((s) => s.kind === "news")) { score += 10; reasons.push("recent_news"); }
  if (icp.country && candidate.country && !candidate.country.startsWith(icp.country.slice(0, 2).toUpperCase())) {
    score -= 40; reasons.push("outside_market");
  }
  return { candidate, score, reasons, qualified: hits.length > 0 && score >= threshold };
}

// ── Brave News: dated public news about a named company ────────────────
export interface NewsItem { title: string; url: string; age: string | null; source: string | null; description: string }
export type NewsResult = { ok: true; items: NewsItem[]; requests: number } | { ok: false; issue: ConnectorIssue; requests: number; status?: number };

/** News in Danish media from the last month that mentions the company by name. */
export async function searchBraveNews(companyName: string, apiKey: string | undefined, fetcher: Fetch = fetch): Promise<NewsResult> {
  if (!apiKey) return { ok: false, issue: "not_configured", requests: 0 };
  const name = companyName.trim();
  if (name.length < 3 || name.length > 200) return { ok: false, issue: "invalid_request", requests: 0 };
  const params = new URLSearchParams({ q: `"${name}"`, country: "DK", search_lang: "da", count: "5", freshness: "pm" });
  let res: Response;
  try {
    res = await timed(fetcher, `https://api.search.brave.com/res/v1/news/search?${params}`, {
      headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
    }, 10_000);
  } catch {
    return { ok: false, issue: "timeout", requests: 1 };
  }
  if (!res.ok) return { ok: false, issue: issueFromStatus(res.status), requests: 1, status: res.status };
  let body: unknown;
  try { body = await res.json(); } catch { return { ok: false, issue: "invalid_response", requests: 1 }; }
  const results = (body as { results?: unknown })?.results;
  if (!Array.isArray(results)) return { ok: true, items: [], requests: 1 };
  const folded = norm(name);
  const items = (results as Array<Record<string, unknown>>).map((r) => ({
    title: String(r.title ?? "").replace(/<[^>]+>/g, "").trim(), url: String(r.url ?? ""), age: typeof r.age === "string" ? r.age : null,
    source: typeof (r.meta_url as Record<string, unknown> | undefined)?.hostname === "string" ? String((r.meta_url as Record<string, unknown>).hostname) : null,
    description: String(r.description ?? "").replace(/<[^>]+>/g, "").trim(),
  }))
    // Only items that actually name the company: a search hit is not evidence.
    .filter((i) => /^https:\/\//.test(i.url) && norm(`${i.title} ${i.description}`).includes(folded));
  return { ok: true, items, requests: 1 };
}

// ── Firecrawl: the company's own site, for contact data and CVR ────────
export interface SiteFacts { phones: string[]; emails: string[]; siteCvrs: string[]; url: string }
export type SiteResult = { ok: true; facts: SiteFacts; requests: number } | { ok: false; issue: ConnectorIssue; requests: number; status?: number };

export function siteFactsFrom(markdown: string, url: string): SiteFacts {
  const domain = domainOf(url);
  const phoneHits = [...new Set([...markdown.matchAll(/(?:\+45[\s-]?)?\b(\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2})\b/g)].map((m) => m[1].replace(/\D/g, "")))];
  const phones = phoneHits.slice(0, 6);
  const emails = [...new Set((markdown.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []).map((e) => e.toLowerCase()))]
    // Contact data on the company's own domain only; third-party addresses are not the company's.
    .filter((e) => !domain || e.endsWith(`@${domain}`) || e.endsWith(`.${domain}`)).slice(0, 5);
  const siteCvrs = [...new Set([...markdown.matchAll(/\bCVR[\s.:-]*(?:nr\.?|nummer)?[\s.:-]*(\d{2}\s?\d{2}\s?\d{2}\s?\d{2})\b/gi)].map((m) => m[1].replace(/\s/g, "")))];
  // A CVR number has eight digits too: it is not a phone number.
  return { phones: phones.filter((p) => !siteCvrs.includes(p)), emails, siteCvrs, url };
}

export async function firecrawlSite(url: string, apiKey: string | undefined, fetcher: Fetch = fetch): Promise<SiteResult> {
  if (!apiKey) return { ok: false, issue: "not_configured", requests: 0 };
  if (!/^https:\/\/[^/\s]+/.test(url) || !isCompanySite(url)) return { ok: false, issue: "invalid_request", requests: 0 };
  let res: Response;
  try {
    res = await timed(fetcher, "https://api.firecrawl.dev/v2/scrape", {
      method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: false }),
    }, 20_000);
  } catch {
    return { ok: false, issue: "timeout", requests: 1 };
  }
  if (!res.ok) return { ok: false, issue: issueFromStatus(res.status), requests: 1, status: res.status };
  let body: unknown;
  try { body = await res.json(); } catch { return { ok: false, issue: "invalid_response", requests: 1 }; }
  const md = (body as { data?: { markdown?: unknown } })?.data?.markdown;
  if (typeof md !== "string") return { ok: false, issue: "invalid_response", requests: 1 };
  return { ok: true, facts: siteFactsFrom(md, url), requests: 1 };
}

/** One candidate per company: by domain, else by normalised name. Signals are merged. */
export function dedupeCandidates(list: ResearchCandidate[]): ResearchCandidate[] {
  const byKey = new Map<string, ResearchCandidate>();
  for (const c of list) {
    const key = domainOf(c.website) ?? `name:${norm(c.name).replace(/\b(a\/s|aps|i\/s|ivs|k\/s)\b/g, "").replace(/[^a-z0-9]/g, "")}`;
    const existing = byKey.get(key);
    if (!existing) byKey.set(key, { ...c, signals: [...c.signals] });
    else {
      const urls = new Set(existing.signals.map((s) => s.evidence.url));
      for (const s of c.signals) if (!urls.has(s.evidence.url)) existing.signals.push(s);
      existing.website ??= c.website;
    }
  }
  return [...byKey.values()];
}
