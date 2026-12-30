import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { getCompanyAI } from "../_shared/aiConnection.ts";
import { budgetedFetch } from "../_shared/aiBudget.ts";
import { normalizePhoneNumber } from "../_shared/normalizePhone.ts";
import { constantTimeEqual } from "../_shared/providerSignatures.ts";
import { requireActiveCompany } from "../_shared/subscriptionGate.ts";
import { guardedGet } from "../_shared/growth-os/seo/site-audit.ts";
import { dnsGuardedFetch } from "../_shared/safeFetch.ts";
import {
  buildSearchQueries,
  classifyEmailType,
  compareEmails,
  companyLinkedinUrl,
  containsWord,
  domainEmailVerdict,
  extractPhoneNumbers,
  findDanishTowns,
  findEmails,
  findRelevantPages,
  hasExcludedKeyword,
  identityKeys,
  isDirectoryResult,
  isOwnEmail,
  isPlausiblePhone,
  locationMatch,
  mentionsSearch,
  minimumScore,
  parseKeywords,
  pickCompanyName,
  findWebsiteCvrs,
  industryFits,
  requiredContactColumns,
  decodeEntities,
  scoreLead,
  toCrmLead,
  websiteLocationMatch,
  type ImportableResult,
} from "../_shared/leadDiscovery.ts";
import { companyLookupDeps } from "../_shared/companyLookupCache.ts";
import {
  createPacer, cvrVerdict, enrichWithCvr, needsCvrLookup, type CvrEnrichment, type VerdictSearch,
} from "../_shared/leadCvr.ts";
import { ENOUGH_VARIANTS, expandQueryWithRetry } from "../_shared/queryExpansion.ts";
import { discoverLeadCompaniesByName, hasCvrRegister, lookupLeadCompanyByCvr } from "../_shared/companyLookup.ts";
import {
  describeOutcomes,
  describeSkips,
  discoverViaCvr,
  mergePlaces,
  topicVerdict,
  httpIssue,
  onlyNoResults,
  OutcomeTally,
  type SourceIssue,
  type SourceOutcome,
} from "../_shared/leadSources.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-tenant-id, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GOOGLE_PLACES_API_KEY = Deno.env.get("GOOGLE_PLACES_API_KEY") || "";
const APIFY_API_TOKEN = Deno.env.get("APIFY_API_TOKEN") || "";
const FIRECRAWL_API_KEY = Deno.env.get("FIRECRAWL_API_KEY") || "";

const WORKER_DEADLINE_MS = 140_000; // 2m20s — close to Deno's hard limit
const STUCK_SESSION_THRESHOLD_MS = 3 * 60 * 1000;
const INTERRUPTED_MESSAGE =
  "Søgningen blev afbrudt, før den var færdig. / The search stopped before it was finished.";

// ─── Helpers ────────────────────────────────────────────────

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(message: string, status = 400) {
  return jsonResponse({ error: message }, status);
}

function nowIso() { return new Date().toISOString(); }
function elapsedMs(start: number) { return Date.now() - start; }
function timeLeftMs(start: number) { return WORKER_DEADLINE_MS - elapsedMs(start); }

function normalizeUserQuery(input: string): string {
  return input.trim()
    .replace(/^\s*(find|finde|søg|sog|hent|get)\s+\d+\s+/i, "")
    .replace(/^\s*(find|finde|søg|sog|hent|get)\s+/i, "")
    .replace(/\s+/g, " ").trim();
}

async function fetchWithTimeout(url: string, opts: RequestInit & { timeout?: number } = {}): Promise<Response> {
  const { timeout = 4000, ...fetchOpts } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { ...fetchOpts, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function getAuthContext(req: Request) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) throw new Error("Unauthorized");
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const token = authHeader.replace("Bearer ", "");
  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user) throw new Error("Unauthorized");
  const { data: profile } = await supabase
    .from("profiles").select("company_id").eq("user_id", user.id).single();
  if (!profile?.company_id) throw new Error("No company associated");
  return { userId: user.id, companyId: profile.company_id, supabase };
}

// ─── Email Validation ───────────────────────────────────────

function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(email);
}

const KNOWN_GOOD_DOMAINS = new Set([
  "gmail.com","outlook.com","yahoo.com","hotmail.com","icloud.com","aol.com",
  "protonmail.com","zoho.com","mail.com","gmx.com","yandex.com","live.com",
  "me.com","msn.com","comcast.net","att.net","verizon.net",
]);

const JUNK_DOMAINS = new Set([
  "example.com","example.org","example.net","test.com","test.org",
  "wixpress.com","sentry.io","squarespace.com","wix.com","weebly.com",
  "wordpress.com","blogspot.com","tumblr.com","herokuapp.com",
  "godaddy.com","namecheap.com","hostinger.com","bluehost.com",
  "placeholder.com","noreply.com","no-reply.com","donotreply.com",
  "mailinator.com","guerrillamail.com","tempmail.com","throwaway.email",
  "sharklasers.com","guerrillamailblock.com","grr.la","temp-mail.org",
  "fakeinbox.com","10minutemail.com","yopmail.com","trashmail.com",
]);

const ROLE_PREFIXES = new Set([
  "noreply","no-reply","donotreply","mailer-daemon","postmaster",
  "webmaster","abuse","spam","bounce","unsubscribe",
]);


// DNS caches
const mxCache = new Map<string, boolean>();
const spfCache = new Map<string, boolean>();

async function hasMxRecord(domain: string): Promise<boolean> {
  if (mxCache.has(domain)) return mxCache.get(domain)!;
  if (KNOWN_GOOD_DOMAINS.has(domain)) { mxCache.set(domain, true); return true; }
  if (JUNK_DOMAINS.has(domain)) { mxCache.set(domain, false); return false; }
  try {
    const records = await Deno.resolveDns(domain, "MX");
    const valid = records && records.length > 0;
    mxCache.set(domain, valid);
    return valid;
  } catch {
    // Fallback to A record check
    try {
      const aRecs = await Deno.resolveDns(domain, "A");
      const valid = aRecs && aRecs.length > 0;
      mxCache.set(domain, valid);
      return valid;
    } catch {
      mxCache.set(domain, false);
      return false;
    }
  }
}

async function hasSpfRecord(domain: string): Promise<boolean> {
  if (spfCache.has(domain)) return spfCache.get(domain)!;
  if (KNOWN_GOOD_DOMAINS.has(domain)) { spfCache.set(domain, true); return true; }
  try {
    const txt = await Deno.resolveDns(domain, "TXT");
    const hasSPF = txt.some((records: string[]) =>
      records.some((r: string) => r.startsWith("v=spf1"))
    );
    spfCache.set(domain, hasSPF);
    return hasSPF;
  } catch { spfCache.set(domain, false); return false; }
}

type EmailVerdict = "verified" | "likely_valid" | "invalid" | "missing";

async function validateEmail(email: string | null | undefined): Promise<EmailVerdict> {
  if (!email) return "missing";
  if (!isValidEmailFormat(email)) return "invalid";
  const domain = email.split("@")[1]?.toLowerCase();
  const prefix = email.split("@")[0]?.toLowerCase();
  if (!domain) return "invalid";
  if (JUNK_DOMAINS.has(domain)) return "invalid";
  if (ROLE_PREFIXES.has(prefix)) return "invalid";
  
  // Also looks up SPF, which only feeds the domain confidence.
  const [hasMx] = await Promise.all([hasMxRecord(domain), hasSpfRecord(domain)]);
  return domainEmailVerdict(hasMx);
}

// ─── Domain / Email Utilities ───────────────────────────────

function extractDomainFromWebsite(website: string | null | undefined): string | null {
  if (!website) return null;
  try {
    const normalized = website.startsWith("http") ? website : `https://${website}`;
    const host = new URL(normalized).hostname.replace(/^www\./, "").toLowerCase();
    if (!host || host.includes("google.") || host.includes("facebook.") ||
        host.includes("yelp.") || host.includes("instagram.") ||
        host.includes("twitter.") || host.includes("linkedin.")) return null;
    if (host.split(".").length < 2) return null;
    return host;
  } catch { return null; }
}

function rankEmails(emails: string[], websiteDomain: string | null): string[] {
  const domainEmails = websiteDomain
    ? emails.filter(e => e.toLowerCase().endsWith(`@${websiteDomain}`))
    : emails;
  const clean = (domainEmails.length > 0 ? domainEmails : emails).filter(e => {
    const d = e.split("@")[1]?.toLowerCase();
    const p = e.split("@")[0]?.toLowerCase();
    if (!d) return false;
    if (JUNK_DOMAINS.has(d)) return false;
    if (ROLE_PREFIXES.has(p)) return false;
    return true;
  });
  // The company's own mailboxes first: a named person's address is personal data.
  return clean.sort(compareEmails);
}

function calculateEmailConfidence(emailStatus: string, emailType: string, sourceCount: number): number {
  let score = 0;
  if (emailStatus === "verified") score += 50;
  else if (emailStatus === "likely_valid") score += 40;
  // A named person's address is not a better lead than the company's own.
  if (emailType === "personal" || emailType === "generic") score += 15;
  score += Math.min(sourceCount * 5, 25);
  return Math.min(score, 100);
}

// ─── Website Scraping (front page + the pages it links to) ──

function extractEmailsFromHtml(html: string): string[] {
  const emailMatches = findEmails(html);
  return [...new Set(emailMatches.filter(e => {
    const el = e.toLowerCase();
    return !el.includes("example") && !el.includes("wixpress") &&
           !el.includes("sentry") && !el.includes(".png") &&
           !el.includes(".jpg") && !el.includes(".css") &&
           !el.includes(".js") && !el.endsWith(".webp") &&
           !el.includes("webpack") && !el.includes("node_modules") &&
           !el.includes("placeholder") && !el.includes("@2x") &&
           !el.includes("@media");
  }).map(e => e.toLowerCase()))];
}

function detectTechnologies(html: string): string[] {
  const techs: string[] = [];
  const checks: [RegExp, string][] = [
    [/wordpress/i, "WordPress"], [/shopify/i, "Shopify"],
    [/wix\.com/i, "Wix"], [/squarespace/i, "Squarespace"],
    [/webflow/i, "Webflow"], [/hubspot/i, "HubSpot"],
    [/google-analytics|gtag|googletagmanager/i, "Google Analytics"],
    [/mailchimp/i, "Mailchimp"], [/stripe/i, "Stripe"],
    [/cloudflare/i, "Cloudflare"],
  ];
  for (const [re, name] of checks) {
    if (re.test(html)) techs.push(name);
  }
  return techs;
}

interface FoundPhone {
  number: string;
  source_url: string;
}

interface ScrapedData {
  emails: string[];
  phones: FoundPhone[];
  description: string | null;
  companyLinkedin: string | null;
  technologies: string[];
  sources: string[];
  /** All HTML that was read, to check the name, the location and the topic. */
  html: string;
  frontHtml: string;
}

async function scrapeWebsite(baseUrl: string, country: string): Promise<ScrapedData> {
  const allEmails = new Set<string>();
  const allPhones = new Map<string, FoundPhone>();
  const addPhones = (text: string, url: string) => {
    const numbers = extractPhoneNumbers(text, country);
    for (const number of numbers) if (!allPhones.has(number)) allPhones.set(number, { number, source_url: url });
    return numbers;
  };
  let description: string | null = null;
  let companyLinkedin: string | null = null;
  const allTechs = new Set<string>();
  const sources: string[] = [];

  const normalizedBase = baseUrl.startsWith("http") ? baseUrl : `https://${baseUrl}`;
  let origin: string;
  try { origin = new URL(normalizedBase).origin; } catch {
    return { emails: [], phones: [], description: null, companyLinkedin: null, technologies: [], sources: [], html: "", frontHtml: "" };
  }

  // Every URL comes from outside, so all requests (and each redirect) go
  // through the shared SSRF guard.
  const getPage = async (url: string) => {
    const res = await guardedGet(url, {
      fetch: dnsGuardedFetch, now: Date.now, timeoutMs: 4000,
      userAgent: "AIAgencyDanmark-LeadResearch/1.0 (+https://www.aiagencydanmark.dk)",
    });
    return res.status === 200 && res.body ? { url, html: res.body.slice(0, 400_000) } : null;
  };
  const front = await getPage(`${origin}/`);
  const subPages = front ? findRelevantPages(front.html, `${origin}/`) : [];
  const results = await Promise.allSettled([Promise.resolve(front), ...subPages.map(getPage)]);

  for (const result of results) {
    if (result.status !== "fulfilled" || !result.value) continue;
    const { url, html } = result.value;
    const pathName = new URL(url).pathname;

    const emails = extractEmailsFromHtml(html);
    for (const e of emails) allEmails.add(e);
    const phones = addPhones(html, url);

    if (pathName === "/" && !description) {
      const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i);
      description = descMatch?.[1] ? decodeEntities(descMatch[1]) : null;
    }

    companyLinkedin ??= companyLinkedinUrl(html);

    if (pathName === "/") {
      const techs = detectTechnologies(html);
      for (const t of techs) allTechs.add(t);
    }

    if (emails.length > 0 || phones.length > 0) sources.push(`website:${pathName}`);
  }

  // Firecrawl scrape fallback — if raw fetch got no emails, try Firecrawl regardless
  if (allEmails.size === 0 && FIRECRAWL_API_KEY) {
    try {
      const fcRes = await fetchWithTimeout("https://api.firecrawl.dev/v2/scrape", {
        timeout: 15_000,
        method: "POST",
        headers: {
          "Authorization": `Bearer ${FIRECRAWL_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: origin, formats: ["markdown"], onlyMainContent: false }),
      });
      if (fcRes.ok) {
        const fcData = await fcRes.json();
        const md = fcData?.data?.markdown || fcData?.markdown || "";
        if (md) {
          const emails = extractEmailsFromHtml(md);
          for (const e of emails) allEmails.add(e);
          const phones = addPhones(md, origin);
          if (emails.length > 0 || phones.length > 0) sources.push("firecrawl_scrape");
        }
      } else { await fcRes.text().catch(() => {}); }
    } catch { /* Firecrawl scrape fallback failed silently */ }
  }

  return {
    emails: Array.from(allEmails),
    phones: Array.from(allPhones.values()),
    description,
    companyLinkedin,
    technologies: Array.from(allTechs),
    sources: [...new Set(sources)],
    html: results.map((r) => r.status === "fulfilled" ? r.value?.html ?? "" : "").join("\n"),
    frontHtml: front?.html ?? "",
  };
}

// ─── Place Types ────────────────────────────────────────────

interface PlaceResult {
  place_id: string;
  name: string;
  formatted_address?: string;
  business_status?: string;
  types?: string[];
  rating?: number | null;
  user_ratings_total?: number;
  website?: string | null;
  email?: string | null;
  phone?: string | null;
  url?: string | null;
  /** Which source returned the company. */
  source?: "firecrawl" | "cvr" | "apify_google_maps" | "google_places";
  /** CVR number, for companies found in the register. */
  cvr?: string;
}

function countryDisplayName(country: string) {
  const map: Record<string, string> = {
    dk: "Denmark", no: "Norway", se: "Sweden", de: "Germany",
    gb: "United Kingdom", uk: "United Kingdom", us: "United States",
    nl: "Netherlands", be: "Belgium", fr: "France", es: "Spain",
    it: "Italy", at: "Austria", ch: "Switzerland", pl: "Poland",
    ie: "Ireland", fi: "Finland", pt: "Portugal", cz: "Czech Republic",
    au: "Australia", nz: "New Zealand", ca: "Canada", sg: "Singapore",
    ae: "United Arab Emirates", sa: "Saudi Arabia", il: "Israel",
    za: "South Africa", br: "Brazil", mx: "Mexico", "in": "India",
    jp: "Japan", kr: "South Korea",
  };
  return map[country.toLowerCase()] || country;
}

function getMajorCities(country: string): string[] {
  const map: Record<string, string[]> = {
    dk: ["København","Aarhus","Odense","Aalborg","Esbjerg","Randers","Kolding","Horsens","Vejle","Roskilde"],
    no: ["Oslo","Bergen","Trondheim","Stavanger","Drammen","Fredrikstad","Kristiansand","Tromsø"],
    se: ["Stockholm","Göteborg","Malmö","Uppsala","Västerås","Örebro","Linköping"],
    de: ["Berlin","Hamburg","München","Köln","Frankfurt","Stuttgart","Düsseldorf","Leipzig","Dortmund"],
    gb: ["London","Manchester","Birmingham","Leeds","Glasgow","Liverpool","Bristol","Edinburgh"],
    uk: ["London","Manchester","Birmingham","Leeds","Glasgow","Liverpool","Bristol","Edinburgh"],
    us: ["New York","Los Angeles","Chicago","Houston","Phoenix","Philadelphia","San Antonio","San Diego","Dallas","San Jose","Austin","Jacksonville","San Francisco","Seattle","Denver","Boston","Nashville","Miami","Atlanta","Portland"],
    nl: ["Amsterdam","Rotterdam","Den Haag","Utrecht","Eindhoven","Groningen"],
    fr: ["Paris","Marseille","Lyon","Toulouse","Nice","Nantes","Strasbourg","Bordeaux"],
    es: ["Madrid","Barcelona","Valencia","Seville","Zaragoza","Málaga","Bilbao"],
    it: ["Rome","Milan","Naples","Turin","Palermo","Genoa","Bologna","Florence"],
    au: ["Sydney","Melbourne","Brisbane","Perth","Adelaide","Gold Coast","Canberra"],
    ca: ["Toronto","Montreal","Vancouver","Calgary","Edmonton","Ottawa","Winnipeg"],
  };
  return map[country.toLowerCase()] || [];
}

// If the user typed a city inline in the query ("tandlæge i København")
// instead of using the separate city filter, honor it anyway — otherwise
// the geo term only survives by chance inside whichever AI-expanded query
// variants happen to keep it, and the wide "search every major city too"
// net below drowns it out.
function extractCityFromQuery(query: string, country: string): string | undefined {
  const words = query.toLowerCase();
  for (const city of getMajorCities(country)) {
    if (containsWord(words, city)) return city;
  }
  return undefined;
}

/** True when the search was cancelled or its time budget for discovery is used. */
type StopCheck = () => Promise<boolean>;

// ─── Firecrawl Search (PRIMARY source) ──────────────────────

interface FirecrawlItem {
  title?: string;
  url?: string;
  description?: string;
  markdown?: string;
}

function parseFirecrawlResult(item: FirecrawlItem, country: string): PlaceResult | null {
  const title = item.title || "";
  const url = item.url || "";
  const description = item.description || "";

  if (!title || title.length < 3 || isDirectoryResult(url, title)) return null;

  // Extract domain as website
  let website: string | null = null;
  try {
    const parsed = new URL(url);
    website = parsed.origin;
  } catch { website = url; }

  // Only used when the company's own website has no number.
  const phone = extractPhoneNumbers(description, country)[0] ?? null;

  // Try to extract address from description
  const addressPatterns = [
    /(\d+\s+[A-Za-zæøåÆØÅäöüÄÖÜ\s.]+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Place|Pl|Court|Ct|Vej|Gade|Allé|Plads|Straße|Str|Weg)[.,]?\s*(?:[A-Za-zæøåÆØÅäöüÄÖÜ\s]+)?(?:\d{4,5})?)/i,
  ];
  let address: string | null = null;
  for (const p of addressPatterns) {
    const m = description.match(p);
    if (m) { address = m[1].trim(); break; }
  }

  return {
    place_id: `firecrawl:${url}`,
    name: title.replace(/\s*[-|–].*$/, "").trim().slice(0, 100), // Clean title
    formatted_address: address || "",
    business_status: "OPERATIONAL",
    types: [],
    rating: null,
    user_ratings_total: 0,
    website,
    email: null,
    phone,
    url,
    source: "firecrawl",
  };
}

type Discovered = { places: PlaceResult[]; outcome: SourceOutcome };

async function searchViaFirecrawl(
  queryVariants: string[], country: string, city: string | undefined, shouldStop: StopCheck
): Promise<Discovered> {
  const tally = new OutcomeTally("firecrawl");
  if (!FIRECRAWL_API_KEY) return { places: [], outcome: { source: "firecrawl", status: "failed", issue: "not_configured" } };

  const uniqueQueries = buildSearchQueries(queryVariants, {
    countryName: countryDisplayName(country), city, majorCities: getMajorCities(country),
  });
  console.log(`Firecrawl: ${uniqueQueries.length} search queries`);

  const unique = new Map<string, PlaceResult>();
  const BATCH = 5; // 5 parallel requests for speed

  for (let i = 0; i < uniqueQueries.length; i += BATCH) {
    if (await shouldStop()) break;
    const batch = uniqueQueries.slice(i, i + BATCH);
    const results = await Promise.allSettled(
      batch.map(async (query) => {
        try {
          const res = await fetchWithTimeout("https://api.firecrawl.dev/v2/search", {
            timeout: 25_000,
            method: "POST",
            headers: {
              "Authorization": `Bearer ${FIRECRAWL_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              query,
              limit: 20,
              ...(/^[a-z]{2}$/i.test(country) ? { country: country.toUpperCase() } : {}),
            }),
          });

          if (!res.ok) {
            const errBody = await res.text().catch(() => "");
            tally.fail(httpIssue(res.status));
            if (res.status === 429) {
              // Rate limited — pause briefly and continue
              console.warn(`Firecrawl rate limited, pausing...`);
              await new Promise(r => setTimeout(r, 2000));
            } else {
              console.warn(`Firecrawl search failed (${res.status}): ${errBody.slice(0, 200)}`);
            }
            return [];
          }

          const data = await res.json();
          // v2 returns { data: { web: [...] } }; v1 (removed 2026-12-10) returned { data: [...] }.
          const items = Array.isArray(data?.data?.web) ? data.data.web
            : Array.isArray(data?.data) ? data.data : null;
          if (!data?.success || !items) { tally.fail("error"); return []; }
          tally.answer();

          const places: PlaceResult[] = [];
          for (const item of items) {
            const place = parseFirecrawlResult(item, country);
            if (place) places.push(place);

            // Also extract emails from scraped markdown content
            if (item.markdown) {
              const emails = extractEmailsFromHtml(item.markdown);
              if (emails.length > 0 && place) {
                place.email = emails[0];
              }
            }
          }
          return places;
        } catch (e) {
          tally.fail(e instanceof DOMException && e.name === "AbortError" ? "timeout" : "error");
          console.warn(`Firecrawl search error: ${e}`);
          return [];
        }
      })
    );

    for (const r of results) {
      if (r.status !== "fulfilled") continue;
      for (const place of r.value) {
        const domain = extractDomainFromWebsite(place.website);
        const key = domain || place.place_id;
        if (!unique.has(key)) unique.set(key, place);
      }
    }

    // A rejected key or no credits fails every request the same way.
    const soFar = tally.outcome(unique.size);
    if (soFar.status === "failed" && (soFar.issue === "key_rejected" || soFar.issue === "no_credits")) break;

    // Rate limit protection: brief pause between batches
    if (i + BATCH < uniqueQueries.length) {
      await new Promise(r => setTimeout(r, 300));
    }
  }

  console.log(`Firecrawl complete: ${unique.size} unique businesses`);
  return { places: Array.from(unique.values()), outcome: tally.outcome(unique.size) };
}

// ─── Apify Google Maps Fallback ─────────────────────────────

interface ApifyPlaceItem {
  title?: string;
  placeId?: string;
  address?: string;
  street?: string;
  permanentlyClosed?: boolean;
  temporarilyClosed?: boolean;
  categories?: string[];
  categoryName?: string;
  totalScore?: number;
  reviewsCount?: number;
  website?: string;
  email?: string;
  phone?: string;
  phoneUnformatted?: string;
  url?: string;
}

// Pull the real city out of a formatted address rather than ever trusting
// the search query's city (#025 — leads whose address parsing failed were
// silently stamped with the city the user searched for, e.g. every lead
// showing "Aarhus" even when its address was in Aalborg/Kolding/Odense).
// Danish addresses carry the city as "<4-digit postal code> <City>",
// e.g. "Vestergade 1, 8000 Aarhus C, Danmark" — anchor on that pattern first;
// fall back to the old comma-segment heuristic only as a second attempt.
// Never falls back to the caller's search city.
function extractCityFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const postalMatch = address.match(/\b\d{4}\s+([^,]+)/);
  if (postalMatch) {
    const city = postalMatch[1].trim();
    if (city) return city;
  }
  const addressParts = address.split(",");
  if (addressParts.length >= 2) {
    const segment = addressParts[addressParts.length - 2]?.trim().replace(/^\d+\s*/, "");
    if (segment) return segment;
  }
  return null;
}

function mapApifyGooglePlace(item: ApifyPlaceItem): PlaceResult | null {
  if (!item?.title) return null;
  const phone = normalizePhoneNumber(item.phone || item.phoneUnformatted) || "";
  return {
    place_id: item.placeId || `apify:${item.title}:${item.address || item.street || crypto.randomUUID()}`,
    name: item.title,
    formatted_address: item.address || item.street || "",
    business_status: item.permanentlyClosed ? "CLOSED_PERMANENTLY" : item.temporarilyClosed ? "CLOSED_TEMPORARILY" : "OPERATIONAL",
    types: Array.isArray(item.categories) && item.categories.length > 0
      ? item.categories.map((category: string) => category.toLowerCase().replace(/\s+/g, "_"))
      : item.categoryName
        ? [String(item.categoryName).toLowerCase().replace(/\s+/g, "_")]
        : [],
    rating: typeof item.totalScore === "number" ? item.totalScore : null,
    user_ratings_total: typeof item.reviewsCount === "number" ? item.reviewsCount : 0,
    website: item.website || null,
    email: item.email || null,
    phone: phone || null,
    url: item.url || null,
    source: "apify_google_maps",
  };
}

/** Apify's own limit for one run; the request waits a little longer. */
const APIFY_MIN_MS = 30_000;

async function searchPlacesViaApify(
  queryVariants: string[], country: string, city: string | undefined, budgetMs: number, maxResults = 250
): Promise<Discovered> {
  const failed = (issue: SourceIssue): Discovered => ({ places: [], outcome: { source: "apify", status: "failed", issue } });
  if (!APIFY_API_TOKEN) return failed("not_configured");
  // A Google Maps run takes tens of seconds; with less time it can only time out.
  if (budgetMs < APIFY_MIN_MS) return failed("no_time");
  const location = city ? `${city}, ${countryDisplayName(country)}` : countryDisplayName(country);
  const searchQueries = queryVariants.slice(0, 12).map((query) => `${query} in ${location}`);
  const perQuery = Math.min(Math.max(Math.ceil(maxResults / Math.max(searchQueries.length, 1)), 10), 100);
  // The run stops itself before the request gives up, so no run is left going.
  const runSeconds = Math.floor((budgetMs - 5_000) / 1000);
  try {
    const res = await fetchWithTimeout(
      `https://api.apify.com/v2/acts/compass~crawler-google-places/run-sync-get-dataset-items?timeout=${runSeconds}`,
      {
        timeout: budgetMs, method: "POST",
        // In a header, not the URL, so the token never ends up in a log.
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${APIFY_API_TOKEN}` },
        body: JSON.stringify({
          searchStringsArray: searchQueries, maxCrawledPlacesPerSearch: perQuery,
          language: "en", deeperCityScrape: false, skipClosedPlaces: true,
        }),
      },
    );
    if (!res.ok) {
      console.warn(`Apify fallback failed: HTTP ${res.status}`);
      await res.text().catch(() => {});
      return failed(httpIssue(res.status));
    }
    const items = await res.json();
    if (!Array.isArray(items)) return failed("error");
    const unique = new Map<string, PlaceResult>();
    for (const item of items) {
      const mapped = mapApifyGooglePlace(item);
      if (!mapped) continue;
      if (!unique.has(mapped.place_id)) unique.set(mapped.place_id, mapped);
    }
    console.log(`Apify fallback complete: ${unique.size} unique places`);
    const places = Array.from(unique.values());
    return { places, outcome: places.length ? { source: "apify", status: "found", count: places.length } : { source: "apify", status: "no_results" } };
  } catch (error) {
    console.warn("Apify fallback error:", error instanceof Error ? error.name : "unknown");
    return failed(error instanceof DOMException && error.name === "AbortError" ? "timeout" : "error");
  }
}

// ─── Google Places (tertiary fallback) ──────────────────────

/** Google's answer status as a source issue; null when Google answered. */
function googlePlacesIssue(status: string): SourceIssue | null {
  switch (status) {
    case "OK": case "ZERO_RESULTS": return null;
    case "REQUEST_DENIED": return "key_rejected";
    case "OVER_DAILY_LIMIT": return "no_credits";
    case "OVER_QUERY_LIMIT": return "rate_limited";
    default: return "error";
  }
}

async function searchViaGooglePlaces(
  queryVariants: string[], country: string, city: string | undefined, deadline: number
): Promise<Discovered> {
  const tally = new OutcomeTally("google");
  if (!GOOGLE_PLACES_API_KEY) return { places: [], outcome: { source: "google", status: "failed", issue: "not_configured" } };
  const unique = new Map<string, PlaceResult>();
  const countryName = countryDisplayName(country);
  const uniqueSearches = buildSearchQueries(queryVariants, { countryName, city, majorCities: getMajorCities(country) });
  const BATCH = 25;
  search: for (let i = 0; i < uniqueSearches.length; i += BATCH) {
    if (deadline - Date.now() < 5_000) { if (i === 0) tally.fail("no_time"); break; }
    const batch = uniqueSearches.slice(i, i + BATCH);
    const results = await Promise.allSettled(batch.map(async q => {
      const params = new URLSearchParams({ query: q, key: GOOGLE_PLACES_API_KEY });
      const res = await fetchWithTimeout(`https://maps.googleapis.com/maps/api/place/textsearch/json?${params}`, { timeout: 4000 });
      if (!res.ok) { await res.text().catch(() => {}); return { results: [] as PlaceResult[], issue: httpIssue(res.status) }; }
      const data = await res.json();
      return { results: (data.results || []) as PlaceResult[], issue: googlePlacesIssue(data.status || "UNKNOWN") };
    }));
    for (const r of results) {
      if (r.status !== "fulfilled") {
        tally.fail(r.reason instanceof DOMException && r.reason.name === "AbortError" ? "timeout" : "error");
        continue;
      }
      const { issue } = r.value;
      if (issue) {
        tally.fail(issue);
        // The key or the account is the problem: every other request fails too.
        if (issue !== "error" && issue !== "timeout") break search;
        continue;
      }
      tally.answer();
      for (const place of r.value.results) {
        if (place?.place_id && !unique.has(place.place_id)) unique.set(place.place_id, { ...place, source: "google_places" });
      }
    }
  }
  return { places: Array.from(unique.values()), outcome: tally.outcome(unique.size) };
}

function getPlaceDetails(place: PlaceResult): { website?: string; formatted_phone_number?: string; international_phone_number?: string; url?: string } {
  // For Firecrawl/Apify results, details are already included
  return {
    website: place.website || undefined,
    formatted_phone_number: place.phone || undefined,
    international_phone_number: place.phone || undefined,
    url: place.url || undefined,
  };
}

// ─── Discovery Phase (Firecrawl → CVR → Apify → Google) ─────

/** CVR lookups per enrichment run to check the industry of a page off topic. */
const INDUSTRY_LOOKUPS_PER_RUN = 4;
/** How long one enrichment run may wait for those lookups' budget. */
const INDUSTRY_CHECK_MS = 20_000;

/** Most of the discovery time CVR may use, so Apify and Google keep some. */
const CVR_DISCOVERY_MS = 40_000;

/**
 * Firecrawl and, for Denmark, the CVR register are asked at the same time and
 * their companies used together: the register adds active companies that the
 * web search misses. Apify and Google Maps are asked, in turn, only when both
 * found nothing. When no source has any, a search that really has no
 * companies returns [], and one where a source failed throws with each
 * source's reason, so it can be fixed.
 */
async function discoverPlaces(
  queryVariants: string[], country: string, city: string | undefined, deadline: number,
  shouldStop: StopCheck, isCancelled: () => Promise<boolean>, lookupDeps: ReturnType<typeof companyLookupDeps>,
): Promise<PlaceResult[]> {
  const outcomes: SourceOutcome[] = [];
  const skipped = (source: SourceOutcome["source"]): SourceOutcome => ({ source, status: "failed", issue: "no_time" });
  // Only the outcome: the companies and the search can hold personal data.
  const logOutcome = (outcome: SourceOutcome) =>
    console.log(`Discovery: ${outcome.source} ${outcome.status}${outcome.status === "failed" ? ` (${outcome.issue})` : outcome.status === "found" ? ` ${outcome.count}` : ""}`);

  const viaCvr = async (): Promise<Discovered> => {
    const cvrDeadline = Math.min(deadline, Date.now() + CVR_DISCOVERY_MS);
    const deps = { ...lookupDeps, reserve: createPacer({ perMinute: CVR_PER_MINUTE, deadline: cvrDeadline, shared: lookupDeps.cache }) };
    return await discoverViaCvr(queryVariants, city, {
      search: (term) => discoverLeadCompaniesByName(term, deps),
      lookup: (cvr) => lookupLeadCompanyByCvr(cvr, deps),
      shouldStop: async () => Date.now() >= cvrDeadline || await shouldStop(),
    });
  };

  if (await isCancelled()) return [];
  if (await shouldStop()) {
    outcomes.push(skipped("firecrawl"));
  } else {
    console.log(`Discovery: trying firecrawl${country === "dk" ? " and cvr" : ""}...`);
    const [web, register] = await Promise.all([
      searchViaFirecrawl(queryVariants, country, city, shouldStop),
      country === "dk" ? viaCvr() : Promise.resolve(null),
    ]);
    for (const found of [web, register]) if (found) { outcomes.push(found.outcome); logOutcome(found.outcome); }
    const places = mergePlaces<PlaceResult>(web.places, register?.places ?? []);
    if (places.length > 0) {
      console.log(`Discovery: ${places.length} companies, ${places.length - web.places.length} only from cvr`);
      return places;
    }
  }

  const fallbacks: Array<{ source: SourceOutcome["source"]; run: () => Promise<Discovered> }> = [
    { source: "apify", run: () => searchPlacesViaApify(queryVariants, country, city, deadline - Date.now()) },
    { source: "google", run: () => searchViaGooglePlaces(queryVariants, country, city, deadline) },
  ];
  for (const step of fallbacks) {
    if (await isCancelled()) return [];
    if (await shouldStop()) { outcomes.push(skipped(step.source)); continue; }
    console.log(`Discovery: trying ${step.source}...`);
    const { places, outcome } = await step.run();
    outcomes.push(outcome);
    logOutcome(outcome);
    if (places.length > 0) return places;
  }

  if (onlyNoResults(outcomes)) return [];
  throw new Error(`Søgningen fandt ingen virksomheder. ${describeOutcomes(outcomes)}`);
}

// ─── Reacher SMTP Verification ──────────────────────────────

async function reacherVerify(email: string, reacherUrl: string): Promise<"verified" | "invalid" | "unknown"> {
  try {
    const res = await fetchWithTimeout(`${reacherUrl}/v0/check_email`, {
      timeout: 6000,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to_email: email }),
    });
    if (!res.ok) { await res.text().catch(() => {}); return "unknown"; }
    const data = await res.json();
    if (!data.syntax?.is_valid_syntax) return "invalid";
    if (data.misc?.is_disposable) return "invalid";
    if (data.is_reachable === "safe") return "verified";
    if (data.is_reachable === "invalid") return "invalid";
    // risky / unknown → keep as-is
    return "unknown";
  } catch { return "unknown"; }
}

// ─── Known companies (duplicates) ───────────────────────────

/** Leads and customers already in the tenant's CRM: identity key → record id. */
async function loadCrmIdentities(supabase: ReturnType<typeof createClient>, companyId: string) {
  const keys = new Map<string, string>();
  const names = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from("customers")
      .select("id, name, company_name, email, phone, vat_number")
      .eq("company_id", companyId).order("id").range(offset, offset + 999);
    if (error) throw new Error(error.message);
    for (const c of data) {
      for (const name of [c.company_name, c.name]) if (name) names.add(name.toLowerCase().trim());
      for (const key of identityKeys({ email: c.email, phone: c.phone, cvr: c.vat_number })) keys.set(key, c.id);
    }
    if (data.length < 1000) return { keys, names };
  }
}

// ─── Main Pipeline ──────────────────────────────────────────

// ─── CVR enrichment ─────────────────────────────────────────

/**
 * Leads per worker run, and runs per search. Enough runs to check every lead a
 * search can save (6 enrichment runs of 20 places), spread over minutes so the
 * per-minute limit is kept. At most 4 lookups a lead: 480 a search, under 2%
 * of the Basic plan's 25,000 a month.
 */
const CVR_BATCH = 5;
const CVR_MAX_RUNS = 24;
/** Lookups per minute for leads. The Basic plan allows 20, shared with autofill. */
const CVR_PER_MINUTE = 12;
const CVR_DEADLINE_MS = 125_000;
/** These reasons won't change within minutes, so stop instead of trying the next lead. */
const CVR_STOP_REASONS = new Set(["not_configured", "key_rejected", "quota_exceeded", "rate_limited", "budget_denied"]);

/**
 * The search a CVR run checks its leads against. The search's own variants
 * come with the request; a run started later from the page only knows the
 * user's words, so it never rejects a lead for its industry.
 */
function verdictSearch(
  session: { query: string; filters: unknown }, sent: unknown,
): VerdictSearch {
  const filters = (session.filters ?? {}) as Record<string, unknown>;
  const country = typeof filters.country === "string" ? filters.country.toLowerCase() : "dk";
  const city = (typeof filters.city === "string" && filters.city.trim()) || extractCityFromQuery(session.query, country) || undefined;
  const given = sent as { terms?: unknown; allVariants?: unknown } | null | undefined;
  const terms = Array.isArray(given?.terms)
    ? given!.terms.filter((t): t is string => typeof t === "string" && t.length <= 100).slice(0, 20)
    : [];
  if (terms.length > 0) return { terms, city, allVariants: given!.allVariants === true };
  const niche = typeof filters.niche === "string" ? filters.niche : "";
  return { terms: [normalizeUserQuery(session.query), niche].filter(Boolean), city, allVariants: false };
}

/** Keeps the isolate alive for work that goes on after the response. */
function inBackground(work: Promise<unknown>): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(work);
}

/**
 * Starts a CVR run in its own request. The caller waits for the short 202:
 * a request that was only sent could be lost when the caller's isolate shut
 * down right after the search finished, and then no lead was looked up.
 */
async function startCvrWorker(
  sessionId: string, companyId: string, run: number, search?: { terms: string[]; allVariants: boolean },
): Promise<void> {
  if (!hasCvrRegister((name) => Deno.env.get(name)) || run >= CVR_MAX_RUNS) return;
  await fetch(`${SUPABASE_URL}/functions/v1/lead-gen-api/cvr-worker`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: SUPABASE_SERVICE_ROLE_KEY,
    },
    body: JSON.stringify({ sessionId, companyId, run, ...(search ? { search } : {}) }),
    signal: AbortSignal.timeout(15_000),
  }).then((res) => {
    if (res.status !== 202) console.error(`CVR worker did not start: ${res.status}`);
    return res.body?.cancel();
  }).catch((e) => console.error("Failed to start CVR worker:", e instanceof Error ? e.message : "unknown"));
}

type CvrRow = {
  id: string; company_name: string | null; website: string | null; business_email: string | null;
  phone: string | null; address: string | null; metadata: Record<string, unknown> | null;
};

/**
 * Looks up the session's best leads in CVR, a batch per run, and starts the
 * next run while leads are left. A lead's metadata.cvr is "pending" while it
 * is being looked up, so the page knows to keep refreshing.
 */
async function runCvrEnrichment(sessionId: string, companyId: string, run: number, search: VerdictSearch) {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const deadline = Date.now() + CVR_DEADLINE_MS;
  const { data, error } = await supabase.from("lead_gen_results")
    .select("id, company_name, website, business_email, phone, address, metadata")
    .eq("session_id", sessionId).eq("company_id", companyId)
    .order("lead_score", { ascending: false }).limit(200);
  if (error || !data) { console.warn("CVR worker: could not load results"); return; }

  const todo = (data as CvrRow[]).filter((r) => needsCvrLookup(r.metadata?.cvr, run === 0) && r.company_name);
  const batch = todo.slice(0, CVR_BATCH);
  if (batch.length === 0) return;

  const write = (r: CvrRow, cvr: CvrEnrichment | { status: "pending" } | null, extra: Record<string, unknown> = {}) => {
    const metadata = { ...(r.metadata ?? {}) };
    if (cvr) metadata.cvr = cvr; else delete metadata.cvr;
    // Whether the register confirms the lead for this search; the page groups by it.
    const verdict = cvr && cvr.status !== "pending" ? cvrVerdict(cvr, search) : null;
    if (verdict) metadata.cvr_verdict = verdict; else if (cvr?.status !== "pending") delete metadata.cvr_verdict;
    r.metadata = metadata;
    return supabase.from("lead_gen_results").update({ metadata, ...extra }).eq("id", r.id).eq("company_id", companyId);
  };
  await Promise.all(batch.map((r) => write(r, { status: "pending" })));

  const lookupDeps = companyLookupDeps(supabase);
  const deps = { ...lookupDeps, reserve: createPacer({ perMinute: CVR_PER_MINUTE, deadline, shared: lookupDeps.cache }) };
  let done = 0;
  let stopped = false;
  let waitForBudget = false;
  for (const r of batch) {
    if (stopped || Date.now() > deadline - 10_000) { await write(r, null); continue; }
    const sitePhones = Array.isArray(r.metadata?.site_phones) ? (r.metadata!.site_phones as string[]) : [];
    const siteCvrs = Array.isArray(r.metadata?.site_cvrs) ? (r.metadata!.site_cvrs as string[]) : [];
    let result: CvrEnrichment;
    try {
      result = await enrichWithCvr({
        company_name: r.company_name!, website: r.website, email: r.business_email,
        phones: [...new Set([r.phone, ...sitePhones].filter((p): p is string => !!p))], address: r.address,
        site_cvrs: siteCvrs,
      }, deps);
    } catch (e) {
      console.warn("CVR worker: lookup failed:", e instanceof Error ? e.message : "unknown");
      result = { status: "unavailable", reason: "error" };
    }
    if (result.status === "unavailable" && CVR_STOP_REASONS.has(result.reason)) {
      // Not this lead's fault: leave it for a later run. Only this run's own
      // budget is used up; the next run waits for a free minute.
      stopped = true;
      waitForBudget = result.reason === "budget_denied";
      await write(r, null);
      continue;
    }
    // Found through the number on its own website: the name taken from the
    // page can be a slogan or another company's, the register's is not.
    const extra = result.status !== "matched" ? {}
      : result.matched_on.includes("website_cvr") ? { registration_number: result.cvr, company_name: result.name }
      : { registration_number: result.cvr };
    await write(r, result, extra);
    done++;
  }
  // Counts only: names are personal data.
  console.log(`CVR worker: run ${run}, ${done} of ${batch.length} looked up${stopped ? ", stopped early" : ""}`);
  const left = todo.length - done;
  if (left > 0 && (stopped ? waitForBudget : done > 0)) {
    await startCvrWorker(sessionId, companyId, run + 1, { terms: search.terms, allVariants: search.allVariants });
  }
}

/**
 * Places enriched per worker request. Each request has its own CPU limit (2 s),
 * and reading websites uses it up: one request stopped with "CPU Time
 * exceeded" after about 40 places. So a search hands the rest of its places
 * on to a new request.
 */
const ENRICH_PER_RUN = 20;
/** Requests one search may use for enrichment. */
const MAX_ENRICH_RUNS = 6;

/** What the next request needs to go on where the last one stopped. */
type PipelineResume = {
  places: PlaceResult[]; queryVariants: string[]; offset: number; run: number;
  inserted: number; skipped: number; dedup: number;
};

function parseResume(value: unknown): PipelineResume | undefined {
  if (!value || typeof value !== "object") return undefined;
  const r = value as Record<string, unknown>;
  const counts = [r.offset, r.run, r.inserted, r.skipped, r.dedup];
  if (!Array.isArray(r.places) || r.places.length > 500 || !Array.isArray(r.queryVariants) ||
    !counts.every((n) => Number.isInteger(n) && (n as number) >= 0)) return undefined;
  return r as unknown as PipelineResume;
}

/**
 * Starts the search worker in its own request and waits for its 202, so the
 * request can't be lost when this isolate shuts down.
 */
async function startPipelineWorker(body: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/lead-gen-api/worker`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: SUPABASE_SERVICE_ROLE_KEY,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    if (res.status !== 202) console.error(`Search worker did not start: ${res.status}`);
    return res.status === 202;
  } catch (e) {
    console.error("Failed to start search worker:", e instanceof Error ? e.message : "unknown");
    return false;
  }
}

async function runPipeline(
  sessionId: string, companyId: string, userId: string,
  query: string, filters: Record<string, unknown>, resume?: PipelineResume,
) {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const startTime = Date.now();

  // Every write requires the session to still be running, so a cancelled
  // search is never set back to running or done.
  let cancelled = false;
  const updateSession = async (values: Record<string, unknown>) => {
    const { data, error } = await supabase.from("lead_gen_sessions")
      .update({ ...values, updated_at: nowIso() })
      .eq("id", sessionId).eq("status", "running").select("id");
    if (error) console.warn("Session update failed:", error.message);
    else if (data.length === 0) cancelled = true;
  };
  const updateProgress = (progress: number, label: string, found?: number) =>
    updateSession({ progress, progress_label: label, ...(found === undefined ? {} : { results_count: found }) });
  const isCancelled = async () => {
    if (cancelled) return true;
    const { data, error } = await supabase.from("lead_gen_sessions").select("status").eq("id", sessionId).maybeSingle();
    if (!error && data?.status !== "running") cancelled = true;
    return cancelled;
  };

  try {
    const country = ((filters.country as string) || "dk").toLowerCase();
    const city = (filters.city as string) || extractCityFromQuery(query, country) || undefined;

    const excluded = parseKeywords(filters.exclude_keywords);
    let queryVariants: string[];
    if (resume) {
      queryVariants = resume.queryVariants;
    } else {
      // ── Phase 1: AI Query Expansion ──
      await updateProgress(5, "AI analyserer søgning og udvider med relaterede brancher...");
      const niche = typeof filters.niche === "string" ? filters.niche.trim() : "";
      const cleanQuery = [normalizeUserQuery(query), niche].filter(Boolean).join(" ");
      const expansion = await expandQueryWithRetry(cleanQuery, await getCompanyAI(supabase, companyId), budgetedFetch(supabase, companyId, "lead-search"));
      queryVariants = expansion.variants;
      // Only the code and the count: searches can hold personal data.
      console.log(`Query expansion: reason=${expansion.reason} variants=${queryVariants.length} attempts=${expansion.attempts}`);
      await updateProgress(8, "Indlæser eksisterende data til deduplikering...");
    }

    // ── Phase 2: Load existing names for dedup ──
    // A later request also counts the leads this search has saved so far.
    const known = await loadCrmIdentities(supabase, companyId);
    for (let offset = 0; ; offset += 1000) {
      let page = supabase.from("lead_gen_results")
        .select("company_name, website, business_email, phone, registration_number")
        .eq("company_id", companyId);
      if (!resume) page = page.neq("session_id", sessionId);
      const { data, error } = await page.order("id").range(offset, offset + 999);
      if (error) throw new Error(error.message);
      for (const r of data) {
        if (r.company_name) known.names.add(r.company_name.toLowerCase().trim());
        for (const key of identityKeys({
          website: r.website, email: r.business_email, phone: r.phone, cvr: r.registration_number,
        })) known.keys.set(key, "");
      }
      if (data.length < 1000) break;
    }
    console.log(`Dedup: ${known.keys.size} known identities`);

    // ── Phase 3: Discover Places ──
    if (!resume) await updateProgress(12, `Søger virksomheder med ${queryVariants.length} varianter...`);
    // Leave at least 70 seconds to read the companies' websites.
    const discoveryDeadline = startTime + WORKER_DEADLINE_MS - 70_000;
    const places = resume ? resume.places : (await discoverPlaces(queryVariants, country, city, discoveryDeadline,
      async () => Date.now() >= discoveryDeadline || await isCancelled(), isCancelled, companyLookupDeps(supabase)))
      // A city is a requirement: companies with an address elsewhere are left out.
      .filter((place) => locationMatch(place.formatted_address, city) !== "mismatch")
      .filter((place) => !hasExcludedKeyword([place.name, place.formatted_address, ...(place.types ?? [])], excluded));
    if (await isCancelled()) return;

    if (places.length === 0) {
      await updateSession({
        status: "done", progress: 100, progress_label: queryVariants.length === 1
          ? "Ingen resultater fundet (uden AI-søgeforslag)"
          : "Ingen resultater fundet",
        results_count: 0, completed_at: nowIso(),
      });
      return;
    }

    const first = resume?.offset ?? 0;
    const run = resume?.run ?? 0;
    if (!resume) await updateProgress(20, `Fandt ${places.length} virksomheder — scraper websites og finder emails...`);
    console.log(`Enrichment run ${run}: places ${first}-${Math.min(places.length, first + ENRICH_PER_RUN)} of ${places.length}`);

    // ── Phase 4: Enrich places, ENRICH_PER_RUN per request ──
    let totalInserted = resume?.inserted ?? 0;
    let totalSkipped = resume?.skipped ?? 0;
    let totalDedup = resume?.dedup ?? 0;
    let stoppedEarly = false;
    // Why places were not saved in this run. Counts only, never a name.
    const skipReasons: Record<string, number> = {};
    const skip = (reason: string) => { totalSkipped++; skipReasons[reason] = (skipReasons[reason] ?? 0) + 1; };
    // Pages that never mention the search are checked against the industry in
    // the CVR register, a few per run, so the register's budget lasts for the
    // CVR step after the search.
    const lookupDeps = companyLookupDeps(supabase);
    const industryDeps = {
      ...lookupDeps,
      reserve: createPacer({ perMinute: CVR_PER_MINUTE, deadline: Date.now() + INDUSTRY_CHECK_MS, shared: lookupDeps.cache }),
    };
    let industryLookups = 0;
    const industryOf = async (place: PlaceResult, html: string): Promise<string | null> => {
      if (place.source === "cvr") return place.types?.[0]?.replace(/_/g, " ") ?? null;
      const cvr = country === "dk" ? findWebsiteCvrs(html)[0] : undefined;
      if (!cvr || industryLookups >= INDUSTRY_LOOKUPS_PER_RUN) return null;
      industryLookups++;
      const found = await lookupLeadCompanyByCvr(cvr, industryDeps).catch(() => null);
      return found?.status === "ok" && found.results[0]?.cvr === cvr ? found.results[0].industry : null;
    };
    const ENRICH_BATCH = 20; // Small enough to stop quickly and save as we go
    const last = Math.min(places.length, first + ENRICH_PER_RUN);
    let next = first;

    for (let i = first; i < last; i += ENRICH_BATCH) {
      if (timeLeftMs(startTime) < 30_000) {
        console.log(`Time limit reached at ${i}/${places.length}`);
        break;
      }

      if (await isCancelled()) return;

      const batch = places.slice(i, Math.min(i + ENRICH_BATCH, last));
      next = i + batch.length;

      // Get place details in parallel
      const detailsBatch = await Promise.allSettled(batch.map(p => getPlaceDetails(p)));

      // Scrape websites in parallel (only for places with websites)
      const websites = detailsBatch.map((d, idx) => {
        if (d.status !== "fulfilled") return null;
        const url = d.value.website;
        if (url && !url.includes("google.com") && !url.includes("facebook.com")) return url;
        return null;
      });

      const scrapeResults = await Promise.allSettled(
        websites.map(url => url ? scrapeWebsite(url, country) : Promise.resolve(null))
      );

      const toInsert: Record<string, unknown>[] = [];

      for (let j = 0; j < batch.length; j++) {
        const place = batch[j];
        type PlaceDetails = ReturnType<typeof getPlaceDetails>;
        const details = detailsBatch[j]?.status === "fulfilled" ? (detailsBatch[j] as PromiseFulfilledResult<PlaceDetails>).value : ({} as PlaceDetails);
        const webData: ScrapedData = scrapeResults[j]?.status === "fulfilled" && (scrapeResults[j] as PromiseFulfilledResult<ScrapedData | null>).value
          ? (scrapeResults[j] as PromiseFulfilledResult<ScrapedData>).value
          : { emails: [], phones: [], description: null, companyLinkedin: null, technologies: [], sources: [], html: "", frontHtml: "" };

        const website = details.website || place.website || null;
        const websiteDomain = extractDomainFromWebsite(website);

        // A page about something else, or a company in another town. Without
        // AI synonyms the topic check is too narrow, so on its own it only
        // lowers the score; the industry in the CVR register decides when known.
        const mentions = !webData.html || mentionsSearch(webData.html, queryVariants, city);
        const industry = mentions ? null : await industryOf(place, webData.html);
        const industryMatch = industryFits(industry, queryVariants, city);
        const topic = topicVerdict(!mentions, queryVariants.length >= ENOUGH_VARIANTS, industryMatch);
        if (topic.drop) { skip(topic.drop); continue; }
        const offTopic = topic.offTopic;
        const listedLocation = locationMatch(place.formatted_address, city);
        const location = listedLocation === "unknown" && country === "dk"
          ? websiteLocationMatch(findDanishTowns(webData.html), city)
          : listedLocation;
        if (location === "mismatch") { skip("other_town"); continue; }
        const companyName = place.source === "firecrawl"
          ? pickCompanyName(webData.frontHtml, place.name, websiteDomain)
          : place.name;

        // Find best email
        const scrapedEmails = [...new Set([...(place.email ? [place.email] : []), ...webData.emails])].filter(e => isValidEmailFormat(e) && isOwnEmail(e, websiteDomain));
        const rankedEmails = rankEmails(scrapedEmails, websiteDomain);
        const foundEmail = rankedEmails.length > 0 ? rankedEmails[0] : null;

        // Validate email
        const emailVerdict = foundEmail ? await validateEmail(foundEmail) : "missing";
        const hasUsableEmail = emailVerdict === "verified" || emailVerdict === "likely_valid";
        // An address that failed the check is not stored.
        const candidateEmail = hasUsableEmail ? foundEmail : null;
        // Normalize before use — raw scraped/API phone strings come in with
        // inconsistent punctuation, missing/extra digits, etc. (#008); an
        // unparseable one becomes null (never a guess) rather than garbage
        // like "323.3454545" stored and shown as if it were a real number.
        // hasPhone reflects the same normalized value so a lead with nothing
        // but unparseable phone text doesn't skip the "nothing useful" check
        // below and get saved with every contact field empty.
        // The company's own website comes before maps and search snippets.
        const sitePhone = webData.phones[0];
        const listedPhone = normalizePhoneNumber(
          details.international_phone_number || details.formatted_phone_number || place.phone
        );
        const phone = sitePhone?.number ?? (listedPhone && isPlausiblePhone(listedPhone) ? listedPhone : null);
        const hasPhone = !!phone;
        const hasWebsite = !!(details.website || place.website);

        // If must_have_email filter is set, email is REQUIRED — skip without valid email
        if (filters.must_have_email && !hasUsableEmail) {
          skip(foundEmail ? "email_failed_check" : "no_email");
          continue;
        }

        // If must_have_phone filter is set, phone is REQUIRED
        if (filters.must_have_phone && !phone) { skip("no_phone"); continue; }
        if (filters.must_have_website && !hasWebsite) { skip("no_website"); continue; }
        
        // Without any filter, still skip leads with NOTHING useful
        if (!hasUsableEmail && !hasPhone && !hasWebsite) {
          skip("no_contact");
          continue;
        }

        const emailType = candidateEmail ? classifyEmailType(candidateEmail) : "missing";
        const placeCity = extractCityFromAddress(place.formatted_address);
        const source = place.source ?? "unknown";
        const sources: string[] = [source];
        if (webData.sources.length > 0) sources.push(...webData.sources);
        const domain = websiteDomain;
        const domainHasMx = domain ? mxCache.get(domain) === true : false;
        const domainHasSPF = domain ? (spfCache.get(domain) === true) : false;
        const emailConf = calculateEmailConfidence(emailVerdict, emailType, sources.length);
        const domainConf = domainHasMx ? (domainHasSPF ? 75 : 50) : 25;

        if (hasExcludedKeyword([webData.description], excluded)) { skip("excluded_keyword"); continue; }

        // Dedup check
        const keys = identityKeys({ website, email: candidateEmail, phone });
        if (keys.some((key) => known.keys.has(key))) { totalDedup++; continue; }
        for (const key of keys) known.keys.set(key, "");
        const nameKey = companyName.toLowerCase().trim();
        const possibleDuplicate = !!nameKey && known.names.has(nameKey);
        if (nameKey) known.names.add(nameKey);

        const result: Record<string, unknown> = {
          session_id: sessionId,
          company_id: companyId,
          company_name: companyName || "Unknown",
          website,
          business_email: candidateEmail,
          email_status: candidateEmail ? emailVerdict : "missing",
          email_type: emailType,
          email_confidence: emailConf,
          domain_confidence: domainConf,
          phone,
          address: place.formatted_address || null,
          // Never fall back to the search query's city — an unparsed address
          // must show as unknown, not as a guessed, possibly-wrong city (#025).
          city: placeCity,
          country,
          industry: place.types?.[0]?.replace(/_/g, " ") || industry || null,
          description: webData.description || null,
          source_url: details.url || place.url
            || (source === "google_places" ? `https://www.google.com/maps/place/?q=place_id:${place.place_id}` : null),
          source_registry: source,
          source_list: [...new Set(sources)],
          company_linkedin: webData.companyLinkedin || null,
          google_maps_url: source === "firecrawl" || source === "cvr" ? null : details.url || place.url || null,
          review_count: place.user_ratings_total || 0,
          rating: typeof place.rating === "number" ? place.rating : null,
          technologies_detected: webData.technologies.length > 0 ? webData.technologies : null,
          lead_score: 0,
          active_status: "uncertain",
          metadata: {
            location_match: location,
            topic_match: webData.html ? !offTopic : null,
            industry_match: industryMatch,
            phone: phone ? {
              source_url: sitePhone?.source_url ?? details.url ?? place.url ?? null,
              fetched_at: nowIso(),
            } : null,
            // Numbers only, no names: used to confirm the number against CVR.
            site_phones: webData.phones.slice(0, 3).map((p) => p.number),
            // The CVR numbers the website prints; checked against the register later.
            // A company found in the register brings its own number along.
            site_cvrs: country === "dk"
              ? [...new Set([...(place.cvr ? [place.cvr] : []), ...findWebsiteCvrs(webData.html)])]
              : [],
            // Same name as a known company, but nothing else in common.
            possible_duplicate: possibleDuplicate,
          },
        };

        result.lead_score = Math.max(0, scoreLead(result) - (offTopic ? 30 : 0));

        // Auto-reject very low quality leads
        if ((result.lead_score as number) < minimumScore(filters.score_threshold, offTopic)) {
          skip("low_score");
          continue;
        }

        toInsert.push(result);
      }

      if (await isCancelled()) return;

      // Insert batch to DB
      if (toInsert.length > 0) {
        const { error: insertErr } = await supabase.from("lead_gen_results").insert(toInsert);
        if (insertErr) console.error("Insert error:", insertErr.message);
        else totalInserted += toInsert.length;
      }

      // Update progress with quality breakdown
      const pct = Math.min(85, 20 + Math.round((i / places.length) * 65));
      await updateProgress(pct, `Beriger & kvalificerer leads... ${totalInserted} godkendte (${totalSkipped} afvist, ${totalDedup} duplikater) — ${i + batch.length}/${places.length}`, totalInserted);
    }

    console.log(`Enrichment run ${run} skipped: ${describeSkips(skipReasons)}`);

    // Places are left: hand them on to a new request with its own CPU limit.
    if (next < places.length) {
      if (run + 1 < MAX_ENRICH_RUNS && await startPipelineWorker({
        sessionId, companyId, userId, query, filters,
        resume: { places, queryVariants, offset: next, run: run + 1, inserted: totalInserted, skipped: totalSkipped, dedup: totalDedup },
      })) return;
      console.log(`Enrichment stopped at ${next}/${places.length}`);
      stoppedEarly = true;
    }

    console.log(`Enrichment done: ${totalInserted} inserted, ${totalSkipped} skipped, ${totalDedup} dedup`);

    // ── Phase 5: Reacher SMTP verification on inserted leads ──
    const reacherUrl = Deno.env.get("REACHER_API_URL");
    if (reacherUrl && totalInserted > 0 && timeLeftMs(startTime) > 10_000) {
      await updateProgress(87, "SMTP-verificerer emails med Reacher...");
      
      const { data: sessionResults } = await supabase
        .from("lead_gen_results").select("id, business_email")
        .eq("session_id", sessionId).not("business_email", "is", null).limit(1000);

      if (sessionResults && sessionResults.length > 0) {
        const SMTP_BATCH = 30;
        let removedCount = 0;
        let verifiedCount = 0;

        for (let i = 0; i < sessionResults.length; i += SMTP_BATCH) {
          if (timeLeftMs(startTime) < 5_000) break;
          const batch = sessionResults.slice(i, i + SMTP_BATCH);

          const smtpResults = await Promise.allSettled(
            batch.map(async r => {
              const verdict = await reacherVerify(r.business_email!, reacherUrl);
              return { id: r.id, verdict };
            })
          );

          const invalidIds: string[] = [];
          const toVerify: string[] = [];
          for (const sr of smtpResults) {
            if (sr.status !== "fulfilled") continue;
            if (sr.value.verdict === "invalid") invalidIds.push(sr.value.id);
            else if (sr.value.verdict === "verified") toVerify.push(sr.value.id);
          }

          // The company is still useful without this email.
          if (invalidIds.length > 0) {
            await supabase.from("lead_gen_results").update({
              business_email: null, email_status: "missing", email_type: "missing", email_confidence: 0,
            }).eq("company_id", companyId).in("id", invalidIds);
            removedCount += invalidIds.length;
          }
          if (toVerify.length > 0) {
            for (const uid of toVerify) {
              await supabase.from("lead_gen_results").update({
                email_status: "verified", email_confidence: 95,
              }).eq("id", uid);
            }
            verifiedCount += toVerify.length;
          }

          await updateProgress(
            Math.min(97, 87 + Math.round((i / sessionResults.length) * 10)),
            `SMTP-verificerer emails... ${i + batch.length}/${sessionResults.length} (${removedCount} ugyldige fjernet)`
          );
        }

        console.log(`Reacher: verified ${verifiedCount}, removed ${removedCount}`);
      }
    }

    // ── Final counts with quality breakdown ──
    // Only results that still meet the "must have" boxes count (and are shown).
    const counted = () => {
      let q = supabase.from("lead_gen_results").select("id", { count: "exact", head: true }).eq("session_id", sessionId);
      for (const column of requiredContactColumns(filters)) q = q.not(column, "is", null);
      return q;
    };
    const [finalCountRes, verifiedRes, hotRes] = await Promise.all([
      counted(),
      counted().eq("email_status", "verified"),
      counted().gte("lead_score", 60),
    ]);

    const total = finalCountRes.count || 0;
    const verified = verifiedRes.count || 0;
    const hotLeads = hotRes.count || 0;

    let doneLabel: string;
    if (total === 0 && totalDedup > 0) {
      doneLabel = `Alle ${totalDedup} fundne virksomheder eksisterer allerede i din database.`;
    } else if (total === 0) {
      doneLabel = "Ingen relevante virksomheder fundet. Prøv en bredere søgning.";
    } else {
      doneLabel = `${total} leads fundet — 📇 ${hotLeads} med mange kontaktoplysninger, ✅ ${verified} SMTP-verificerede emails`;
    }

    if (queryVariants.length === 1) doneLabel += " (uden AI-søgeforslag)";
    if (stoppedEarly) doneLabel += " (delvist: tidsgrænsen blev nået)";

    await updateSession({
      status: "done", progress: 100, progress_label: doneLabel,
      results_count: total, completed_at: nowIso(),
    });

    console.log(`Pipeline done: ${total} leads (${hotLeads} hot) in ${Math.round(elapsedMs(startTime) / 1000)}s`);
    if (total > 0 && country === "dk") await startCvrWorker(sessionId, companyId, 0, { terms: queryVariants, allVariants: true });
  } catch (e) {
    console.error("Pipeline error:", e);
    await updateSession({
      status: "failed", error_message: e instanceof Error ? e.message : "Unknown error",
    });
  }
}

// ─── Route Handler ──────────────────────────────────────────

Deno.serve(withSentry("lead-gen-api", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const url = new URL(req.url);
    const pathParts = url.pathname.split("/").filter(Boolean);
    const action = pathParts[1] || "";
    const resourceId = pathParts[2] || "";
    const subAction = pathParts[3] || "";

    // ── POST /worker (fire-and-forget pipeline runner) ──
    // Internal-only: invoked by this same function right after POST /sessions,
    // with the service-role key as its own Authorization header — never meant
    // to be reachable by a client. verify_jwt at the platform level only
    // proves the caller has *some* valid JWT (the public anon key qualifies),
    // not that they're us, so that alone isn't enough. Two checks:
    // 1. The Authorization header must be this function's own service-role
    //    secret, not just any valid JWT.
    // 2. companyId is never trusted from the request body for the actual
    //    work — it's re-derived from the session row itself, which was only
    //    ever created with a real company_id by the authenticated
    //    POST /sessions handler above.
    if (req.method === "POST" && action === "worker") {
      const authHeader = req.headers.get("Authorization") ?? "";
      if (!constantTimeEqual(authHeader, `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`)) return errorResponse("Unauthorized", 401);

      const body = await req.json();
      const { sessionId, companyId, userId, query, filters } = body;
      const resume = body.resume === undefined ? undefined : parseResume(body.resume);
      if (body.resume !== undefined && !resume) return errorResponse("Invalid resume state", 400);
      if (!sessionId || !companyId) return errorResponse("Missing worker params", 400);

      const workerSupabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data: session } = await workerSupabase
        .from("lead_gen_sessions").select("company_id").eq("id", sessionId).single();
      if (!session || session.company_id !== companyId) return errorResponse("Session/company mismatch", 403);

      // Answer at once so the caller can wait for the start without waiting for the work.
      inBackground(runPipeline(sessionId, session.company_id, userId, query, filters || {}, resume));
      return jsonResponse({ started: true }, 202);
    }

    // ── POST /cvr-worker (internal, same checks as /worker) ──
    if (req.method === "POST" && action === "cvr-worker") {
      const authHeader = req.headers.get("Authorization") ?? "";
      if (!constantTimeEqual(authHeader, `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`)) return errorResponse("Unauthorized", 401);
      const { sessionId, companyId, run, search } = await req.json();
      if (!sessionId || !companyId) return errorResponse("Missing worker params", 400);
      const workerSupabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data: session } = await workerSupabase
        .from("lead_gen_sessions").select("company_id, query, filters").eq("id", sessionId).single();
      if (!session || session.company_id !== companyId) return errorResponse("Session/company mismatch", 403);
      // Answer at once so the caller can wait for the start without waiting for the run.
      inBackground(runCvrEnrichment(sessionId, session.company_id, Number(run) || 0, verdictSearch(session, search))
        .catch((e) => console.error("CVR worker failed:", e instanceof Error ? e.message : "unknown")));
      return jsonResponse({ started: true }, 202);
    }

    // All other routes need auth
    const ctx = await getAuthContext(req);
    // Reads (GET) stay available after a subscription lapses; starting,
    // importing or changing lead-gen work is a paid feature.
    if (req.method !== "GET") {
      const paywall = await requireActiveCompany(ctx.companyId);
      if (paywall) return paywall;
    }
    const { userId, companyId, supabase } = ctx;

    // ── POST /sessions ──
    if (req.method === "POST" && action === "sessions" && !resourceId) {
      // Check for running sessions
      const { data: running } = await supabase
        .from("lead_gen_sessions").select("id, created_at, updated_at, status, results_count")
        .eq("company_id", companyId).in("status", ["pending", "running"]).limit(5);

      if (running && running.length > 0) {
        const now = Date.now();
        let blocked = false;
        for (const s of running) {
          // A search that spans several requests is stuck only when it stops saving progress.
          const age = now - new Date(s.updated_at ?? s.created_at).getTime();
          if (age > STUCK_SESSION_THRESHOLD_MS) {
            await supabase.from("lead_gen_sessions").update({
              status: "failed", error_message: INTERRUPTED_MESSAGE,
              completed_at: nowIso(), updated_at: nowIso(),
            }).eq("id", s.id).in("status", ["pending", "running"]);
          } else blocked = true;
        }
        if (blocked) return errorResponse("A session is already running", 409);
      }

      const body = await req.json();
      const { query, filters } = body;
      if (!query) return errorResponse("Missing query");

      const { data: session, error } = await supabase
        .from("lead_gen_sessions")
        .insert({ company_id: companyId, user_id: userId, query, filters: filters || {}, status: "running" })
        .select().single();
      if (error) return errorResponse(error.message, 500);

      // The worker answers 202 at once and searches in the background.
      if (!await startPipelineWorker({ sessionId: session.id, companyId, userId, query, filters: filters || {} })) {
        await supabase.from("lead_gen_sessions").update({
          status: "failed", error_message: INTERRUPTED_MESSAGE, completed_at: nowIso(), updated_at: nowIso(),
        }).eq("id", session.id).eq("company_id", companyId);
        return errorResponse("The search could not be started", 503);
      }

      return jsonResponse({ data: { session } });
    }

    // ── GET /sessions ──
    if (req.method === "GET" && action === "sessions" && !resourceId) {
      const page = parseInt(url.searchParams.get("page") || "1");
      const limit = Math.min(parseInt(url.searchParams.get("limit") || "20"), 50);
      const offset = (page - 1) * limit;
      const { data, error } = await supabase.from("lead_gen_sessions").select("*")
        .eq("company_id", companyId).order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) return errorResponse(error.message, 500);
      return jsonResponse({ data: { sessions: data } });
    }

    // ── GET /sessions/:id ──
    if (req.method === "GET" && action === "sessions" && resourceId && !subAction) {
      const { data: session } = await supabase.from("lead_gen_sessions").select("*")
        .eq("id", resourceId).eq("company_id", companyId).single();
      if (!session) return errorResponse("Session not found", 404);

      // Auto-complete stuck sessions
      if ((session.status === "running" || session.status === "pending")) {
        const age = Date.now() - new Date(session.updated_at ?? session.created_at).getTime();
        if (age > STUCK_SESSION_THRESHOLD_MS) {
          session.status = "failed";
          session.error_message = INTERRUPTED_MESSAGE;
          session.completed_at = nowIso();
          await supabase.from("lead_gen_sessions").update({
            status: "failed", error_message: INTERRUPTED_MESSAGE,
            completed_at: session.completed_at, updated_at: nowIso(),
          }).eq("id", resourceId).eq("company_id", companyId).in("status", ["pending", "running"]);
        }
      }

      // The search's "must have" boxes: a result that has since lost a required
      // field (an email that failed the SMTP check) is not shown, so it can't be imported either.
      let resultsQuery = supabase.from("lead_gen_results").select("*")
        .eq("session_id", resourceId).eq("company_id", companyId);
      for (const column of requiredContactColumns(session.filters)) resultsQuery = resultsQuery.not(column, "is", null);
      const { data: results } = await resultsQuery.order("lead_score", { ascending: false }).limit(2000);
      return jsonResponse({ data: { session, results: results || [] } });
    }

    // ── POST /sessions/:id/cancel ──
    if (req.method === "POST" && action === "sessions" && resourceId && subAction === "cancel") {
      await supabase.from("lead_gen_sessions").update({
        status: "cancelled", updated_at: nowIso(),
      }).eq("id", resourceId).eq("company_id", companyId).in("status", ["pending", "running"]);
      return jsonResponse({ success: true });
    }

    // ── DELETE /sessions/:id ──
    if (req.method === "DELETE" && action === "sessions" && resourceId) {
      // Imported leads link back to their search result, so keep those.
      const { count, error: countErr } = await supabase.from("lead_gen_results")
        .select("id", { count: "exact", head: true })
        .eq("session_id", resourceId).eq("company_id", companyId).eq("imported", true);
      if (countErr) return errorResponse(countErr.message, 500);
      if (count) return errorResponse("This search has imported leads and cannot be deleted", 409);
      // Results are removed with the session (ON DELETE CASCADE). Never delete
      // them by session id alone: this client bypasses RLS.
      const { error } = await supabase.from("lead_gen_sessions").delete()
        .eq("id", resourceId).eq("company_id", companyId);
      if (error) return errorResponse(error.message, 500);
      return jsonResponse({ success: true });
    }

    // ── POST /sessions/:id/cvr: look up the leads that are still missing ──
    if (req.method === "POST" && action === "sessions" && resourceId && subAction === "cvr") {
      const { data: session } = await supabase.from("lead_gen_sessions").select("id")
        .eq("id", resourceId).eq("company_id", companyId).maybeSingle();
      if (!session) return errorResponse("Session not found", 404);
      if (!hasCvrRegister((name) => Deno.env.get(name))) return errorResponse("CVR lookup is not configured", 503);
      await startCvrWorker(resourceId, companyId, 0);
      return jsonResponse({ started: true }, 202);
    }

    // ── POST /sessions/:id/import ──
    if (req.method === "POST" && action === "sessions" && resourceId && subAction === "import") {
      const { result_ids, folder_id } = await req.json();
      if (!Array.isArray(result_ids) || result_ids.length === 0) return errorResponse("Missing result_ids");

      if (folder_id) {
        const { data: folder } = await supabase.from("lead_folders").select("id")
          .eq("id", folder_id).eq("company_id", companyId).maybeSingle();
        if (!folder) return errorResponse("Folder not found", 404);
      }

      const { data: importSession, error: importSessionErr } = await supabase.from("lead_gen_sessions").select("filters")
        .eq("id", resourceId).eq("company_id", companyId).maybeSingle();
      if (importSessionErr) return errorResponse(importSessionErr.message, 500);
      if (!importSession) return errorResponse("Session not found", 404);
      const required = requiredContactColumns(importSession.filters);

      const allResults: ImportableResult[] = [];
      for (let i = 0; i < result_ids.length; i += 50) {
        let page = supabase.from("lead_gen_results").select("*")
          .eq("session_id", resourceId).eq("company_id", companyId)
          .in("id", result_ids.slice(i, i + 50)).eq("imported", false);
        // A result that has lost a field the search required is not imported.
        for (const column of required) page = page.not(column, "is", null);
        const { data, error } = await page;
        if (error) return errorResponse(error.message, 500);
        allResults.push(...data);
      }
      if (allResults.length === 0) return errorResponse("No importable results found");

      // A lead has the same id as its result, so retries and double clicks
      // find the existing lead instead of creating a new one. Two simultaneous
      // imports of different results for one company can still create two
      // leads, because the duplicate check and the insert are separate. A result is only
      // marked as imported once its lead has been saved.
      let importedCount = 0;
      const failed: string[] = [];
      const duplicates: string[] = [];
      // Checked again here: the CRM can have changed since the search.
      const crm = await loadCrmIdentities(supabase, companyId);
      const importable = allResults.filter((r) => {
        const lead = toCrmLead(r, { companyId, userId });
        const keys = identityKeys({ website: r.website, email: lead.email, phone: lead.phone, cvr: lead.vat_number });
        const isDuplicate = keys.some((key) => crm.keys.has(key) && crm.keys.get(key) !== r.id);
        if (isDuplicate) duplicates.push(r.id);
        else for (const key of keys) crm.keys.set(key, r.id);
        return !isDuplicate;
      });
      for (let i = 0; i < importable.length; i += 50) {
        const batch = importable.slice(i, i + 50);
        const { error } = await supabase.from("customers").upsert(
          batch.map((r) => toCrmLead(r, { companyId, userId, folderId: folder_id })),
          { onConflict: "id", ignoreDuplicates: true },
        );
        if (error) {
          console.error("Import failed:", error.message);
          failed.push(...batch.map((r) => r.id));
          continue;
        }
        const marks = await Promise.all(batch.map((r) =>
          supabase.from("lead_gen_results").update({ imported: true, imported_lead_id: r.id })
            .eq("id", r.id).eq("company_id", companyId)
        ));
        marks.forEach((mark, j) => {
          if (!mark.error) importedCount++;
          else failed.push(batch[j].id);
        });
      }
      if (importedCount === 0 && failed.length > 0) return errorResponse("Import failed", 500);

      return jsonResponse({ imported_count: importedCount, failed, duplicates });
    }

    // ── Saved Searches ──
    if (req.method === "GET" && action === "saved") {
      const { data } = await supabase.from("lead_gen_saved_searches").select("*")
        .eq("company_id", companyId).order("created_at", { ascending: false });
      return jsonResponse({ data: { searches: data || [] } });
    }

    if (req.method === "POST" && action === "saved") {
      const body = await req.json();
      const { name, query: q, filters: f } = body;
      if (!name || !q) return errorResponse("Missing name or query");
      const { data, error } = await supabase.from("lead_gen_saved_searches")
        .insert({ company_id: companyId, user_id: userId, name, query: q, filters: f || {} })
        .select().single();
      if (error) return errorResponse(error.message, 500);
      return jsonResponse(data);
    }

    if (req.method === "DELETE" && action === "saved" && resourceId) {
      await supabase.from("lead_gen_saved_searches").delete()
        .eq("id", resourceId).eq("company_id", companyId);
      return jsonResponse({ success: true });
    }

    return errorResponse("Not found", 404);
  } catch (e) {
    console.error("Handler error:", e);
    const msg = e instanceof Error ? e.message : "Internal error";
    if (msg === "Unauthorized") return errorResponse(msg, 401);
    return errorResponse(msg, 500);
  }
}));
