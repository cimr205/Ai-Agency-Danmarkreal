// Website analysis for onboarding: picks the pages that say what a company
// sells and to whom, asks the AI for a business profile with sources, and
// checks the answer. Pure functions only; the network part is in the
// website-analysis edge function.

import { isPublicHttpUrl } from "./growth-os/seo/onpage.ts";

/** Pages read per website. Each costs one Firecrawl credit. */
export const MAX_ANALYSIS_PAGES = 25;
/**
 * Characters kept per page, and in all pages together for the AI. The free
 * Groq models allow about 8,000 tokens per minute including the answer, and a
 * 45,000-character prompt was refused with 413 (2026-12-13), so the pages share
 * about 14,000 characters (~4,000 tokens).
 */
export const PAGE_TEXT_LIMIT = 6_000;
export const PROMPT_TEXT_LIMIT = 14_000;
/** A page with less text than this was probably built by JavaScript; Firecrawl renders it. */
export const MIN_PAGE_TEXT = 300;

export interface AnalysisPage {
  url: string;
  title?: string | null;
  text?: string | null;
  error?: string | null;
}

/** "firma.dk", "www.firma.dk/om" or "https://firma.dk" → "https://firma.dk". Null when not a public website. */
export function normalizeWebsite(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let raw = input.trim();
  if (!raw || raw.length > 300 || /\s/.test(raw)) return null;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  const check = isPublicHttpUrl(raw);
  if (!check.ok) return null;
  const host = check.url.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return null;
  return `${check.url.protocol}//${host}`;
}

const SKIP = /\.(pdf|jpe?g|png|gif|svg|webp|zip|mp4|mp3|docx?|xlsx?|css|js|xml|json|ico)$|\/(wp-|feed|tag|tags|author|category|kategori|cart|kurv|checkout|kasse|login|log-ind|my-account|min-konto|search|sog|søg)(\/|$)|cookie|privat|privacy|gdpr|handelsbetingelser|terms|vilkaar|vilkår|persondata/i;

const PRIORITY: Array<[RegExp, number]> = [
  [/ydelse|service|løsning|losning|solution|produkt|product|tilbud|pakke|package|what-we-do|hvad-vi-laver/i, 10],
  [/pris|price|pricing/i, 9],
  [/om-os|om_os|about|hvem-er-vi|virksomheden|company/i, 8],
  [/case|kunde|customer|reference|portfolio|projekt|project|udtalelse|testimonial/i, 8],
  [/branche|industri|industry|sektor|segment/i, 7],
  [/kontakt|contact/i, 6],
  [/team|medarbejder|people|job|karriere|career/i, 4],
  [/blog|nyhed|news|artikel|article/i, 1],
];

function sameSite(host: string, siteHost: string): boolean {
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
  return bare(host) === bare(siteHost);
}

function pageScore(url: URL): number {
  const path = decodeURIComponent(url.pathname).toLowerCase();
  let score = 0;
  for (const [re, weight] of PRIORITY) if (re.test(path)) score = Math.max(score, weight);
  const depth = path.split("/").filter(Boolean).length;
  return score * 10 - depth;
}

/**
 * Chooses the pages to read: the front page first, then the pages most likely
 * to describe services, prices, customers and the company. Only pages on the
 * site itself; no files, legal pages, shops' carts or query strings.
 */
export function pickPages(urls: string[], site: string, max = MAX_ANALYSIS_PAGES): string[] {
  const siteUrl = new URL(site);
  const seen = new Set<string>();
  const candidates: Array<{ url: string; score: number }> = [];
  for (const raw of urls) {
    let url: URL;
    try { url = new URL(raw, site); } catch { continue; }
    if (!/^https?:$/.test(url.protocol) || !sameSite(url.hostname, siteUrl.hostname)) continue;
    if (url.search || SKIP.test(url.pathname)) continue;
    url.hash = "";
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const key = path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (path === "/") continue;
    candidates.push({ url: `${siteUrl.origin}${path}`, score: pageScore(url) });
  }
  candidates.sort((a, b) => b.score - a.score || a.url.length - b.url.length);
  return [`${siteUrl.origin}/`, ...candidates.slice(0, Math.max(0, max - 1)).map((c) => c.url)];
}

/** Reads the links from a Firecrawl map answer (v2: objects with url; v1: strings). */
export function parseMapLinks(body: unknown): string[] {
  const root = body as { links?: unknown; data?: { links?: unknown } } | null;
  const links = Array.isArray(root?.links) ? root!.links : Array.isArray(root?.data?.links) ? root!.data!.links : [];
  const out: string[] = [];
  for (const item of links as unknown[]) {
    const url = typeof item === "string" ? item : (item as { url?: unknown })?.url;
    if (typeof url === "string") out.push(url);
  }
  return out;
}

/** Markdown from a scrape, shortened: link targets and images add nothing for the profile. */
export function cleanPageText(markdown: string, limit = PAGE_TEXT_LIMIT): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, limit);
}

// ── Profile ─────────────────────────────────────────────────────────────

export interface ProfileService {
  name: string;
  description: string;
  target_customers: string;
  price_note: string | null;
}

export interface BusinessProfile {
  company_name: string | null;
  one_liner: string | null;
  description: string | null;
  industry: string | null;
  services: ProfileService[];
  target_industries: string[];
  target_company_size: { min_employees: number | null; max_employees: number | null };
  target_regions: string[];
  target_roles: string[];
  pain_points: string[];
  usp: string[];
  value_proposition: string | null;
  tone: string | null;
  language: string | null;
  competitors: string[];
  reference_customers: string[];
  /** Where each field was found: field name → page URLs that were read. */
  sources: Record<string, string[]>;
  /** Fields the website did not answer, for the interview to ask. */
  missing: string[];
}

export const PROFILE_FIELDS = [
  "company_name", "one_liner", "description", "industry", "services", "target_industries",
  "target_company_size", "target_regions", "target_roles", "pain_points", "usp", "value_proposition",
  "tone", "language", "competitors", "reference_customers",
] as const;

export const PROFILE_SYSTEM_PROMPT = `Du er en erfaren B2B-salgsanalytiker. Du får teksten fra en virksomheds egen hjemmeside, side for side med URL.
Lav en forretningsprofil, som et salgsteam kan bruge til at finde nye kunder til virksomheden.

Regler:
- Brug KUN det, der står i teksten. Gæt aldrig. Står noget ikke der, så brug null eller [].
- Skriv på dansk, kort og konkret.
- "services" er det, virksomheden selv sælger (højst 8), ikke det, kunderne sælger.
- "target_*" beskriver virksomhedens kunder: hvilke brancher, hvor store, hvor, og hvem der køber.
- "reference_customers" er firmanavne, siden nævner som kunder eller cases. "competitors" kun hvis siden nævner dem.
- "language" er sprogkoden for hjemmesidens sprog, fx "da" eller "en".
- "sources" angiver for hvert felt du udfyldte, hvilke af de givne URL'er det står på.

Svar KUN med ét JSON-objekt i dette format:
{"company_name": string|null, "one_liner": string|null, "description": string|null, "industry": string|null,
 "services": [{"name": string, "description": string, "target_customers": string, "price_note": string|null}],
 "target_industries": [string], "target_company_size": {"min_employees": number|null, "max_employees": number|null},
 "target_regions": [string], "target_roles": [string], "pain_points": [string], "usp": [string],
 "value_proposition": string|null, "tone": string|null, "language": string|null,
 "competitors": [string], "reference_customers": [string], "sources": {"<felt>": ["<url>"]}}`;

export interface RegistryFacts {
  name?: string | null;
  cvr?: string | null;
  industry?: string | null;
  employees?: string | null;
  city?: string | null;
  companyform?: string | null;
  startdate?: string | null;
}

export function profileUserPrompt(site: string, pages: AnalysisPage[], registry: RegistryFacts | null): string {
  let budget = PROMPT_TEXT_LIMIT;
  const parts: string[] = [`Hjemmeside: ${site}`];
  if (registry?.cvr) {
    parts.push(`CVR-registret (offentlige data): ${[
      registry.name, `CVR ${registry.cvr}`, registry.industry && `branche: ${registry.industry}`,
      registry.employees && `ansatte: ${registry.employees}`, registry.city, registry.companyform,
      registry.startdate && `startet ${registry.startdate}`,
    ].filter(Boolean).join(", ")}`);
  }
  // Menus and footers repeat on every page: keep a line only the first time,
  // and share what is left fairly, so every page read gets a say.
  const seen = new Set<string>();
  const texts = pages.filter((p) => p.text).map((page) => {
    const lines = page.text!.split("\n").map((l) => l.trim()).filter((l) => {
      if (!l) return false;
      const key = l.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { page, text: lines.join("\n") };
  }).filter((t) => t.text);
  texts.forEach(({ page, text }, i) => {
    const share = Math.floor(budget / (texts.length - i));
    const kept = text.slice(0, share);
    budget -= kept.length;
    if (kept) parts.push(`--- SIDE: ${page.url}${page.title ? ` (${page.title})` : ""}\n${kept}`);
  });
  return parts.join("\n\n");
}

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};

const list = (v: unknown, maxItems: number, maxLen: number): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    const s = str(item, maxLen);
    if (s && !seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); out.push(s); }
    if (out.length >= maxItems) break;
  }
  return out;
};

const count = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n) : null;
};

function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.values(value as object).every((v) => v === null);
  return false;
}

/**
 * Checks and limits a profile, from the AI or edited by the customer. Sources
 * may only point at pages that were actually read, so a made-up URL is dropped.
 */
export function sanitizeProfile(raw: unknown, readUrls: string[]): BusinessProfile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const services: ProfileService[] = [];
  for (const item of Array.isArray(r.services) ? r.services : []) {
    const s = item as Record<string, unknown>;
    const name = str(s?.name, 120);
    if (!name || services.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
    services.push({
      name,
      description: str(s.description, 2000) ?? "",
      target_customers: str(s.target_customers, 1000) ?? "",
      price_note: str(s.price_note, 300),
    });
    if (services.length >= 8) break;
  }
  const size = (r.target_company_size ?? {}) as Record<string, unknown>;
  let min = count(size.min_employees);
  let max = count(size.max_employees);
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  const language = str(r.language, 5)?.toLowerCase() ?? null;

  const allowed = new Set(readUrls.map((u) => u.replace(/\/+$/, "")));
  const sources: Record<string, string[]> = {};
  const rawSources = (r.sources && typeof r.sources === "object" ? r.sources : {}) as Record<string, unknown>;
  for (const field of PROFILE_FIELDS) {
    const urls = list(rawSources[field], 5, 300).filter((u) => allowed.has(u.replace(/\/+$/, "")));
    if (urls.length) sources[field] = urls;
  }

  const profile: BusinessProfile = {
    company_name: str(r.company_name, 120),
    one_liner: str(r.one_liner, 200),
    description: str(r.description, 2000),
    industry: str(r.industry, 120),
    services,
    target_industries: list(r.target_industries, 10, 80),
    target_company_size: { min_employees: min, max_employees: max },
    target_regions: list(r.target_regions, 10, 80),
    target_roles: list(r.target_roles, 8, 80),
    pain_points: list(r.pain_points, 8, 200),
    usp: list(r.usp, 6, 200),
    value_proposition: str(r.value_proposition, 500),
    tone: str(r.tone, 120),
    language: language && /^[a-z]{2}$/.test(language) ? language : null,
    competitors: list(r.competitors, 10, 120),
    reference_customers: list(r.reference_customers, 15, 120),
    sources,
    missing: [],
  };
  profile.missing = PROFILE_FIELDS.filter((f) => isEmpty(profile[f]));
  return profile;
}

/** Reads the AI's answer: JSON, possibly in a code block or after some text. */
export function parseProfileAnswer(content: string, readUrls: string[]): BusinessProfile | null {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(content.slice(start, end + 1)); } catch { return null; }
  const profile = sanitizeProfile(parsed, readUrls);
  // An answer with neither what they sell nor a description is no profile.
  if (!profile || (!profile.services.length && !profile.description && !profile.one_liner)) return null;
  return profile;
}

// ── Applying the profile ────────────────────────────────────────────────

/** The default ICP the profile suggests. The customer can change it on the ICP page. */
export function icpFromProfile(profile: BusinessProfile) {
  return {
    name: "Ideel kunde (fra hjemmesiden)",
    description: [profile.value_proposition, profile.one_liner].filter(Boolean).join(" — ").slice(0, 2000) || null,
    industry: profile.target_industries,
    target_regions: profile.target_regions,
    target_roles: profile.target_roles,
    pain_points: profile.pain_points,
    desired_services: profile.services.map((s) => s.name),
    min_employees: profile.target_company_size.min_employees,
    max_employees: profile.target_company_size.max_employees,
    preferred_languages: profile.language ? [profile.language] : [],
    is_default: true,
  };
}

/** Offers as drafts: only an owner or admin can approve them before AI uses them. */
export function offersFromProfile(profile: BusinessProfile) {
  return profile.services.map((s) => ({
    name: s.name,
    description: s.description,
    target_customers: s.target_customers,
    not_included: "",
    price_note: s.price_note,
    status: "draft" as const,
  }));
}
