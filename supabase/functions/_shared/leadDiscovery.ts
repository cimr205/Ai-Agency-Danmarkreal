/**
 * Rules for Lead Generation (lead-gen-api). Pure module (no Deno or URL
 * imports), so vitest can run it.
 */

import { normalizePhoneNumber } from "./normalizePhone.ts";

/** Upper bound on paid web searches per Lead Generation session. */
export const MAX_SEARCH_QUERIES = 24;
/** Pages read per company website, including the front page. */
export const MAX_PAGES_PER_SITE = 6;

function fold(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase("da").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "Århus" and "Aarhus" are the same place. */
function foldPlace(value: string): string {
  return fold(value).replace(/å/g, "aa");
}

/** Whole-word match that also works next to æ, ø and å (unlike \b). */
export function containsWord(text: string, word: string): boolean {
  if (!word.trim()) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(fold(word))}(?![\\p{L}\\p{N}])`, "u").test(fold(text));
}

/**
 * Web searches for one session. A city is a hard limit: the search is never
 * widened to the rest of the country. Without one, the largest cities are used
 * to get more coverage of the country the user chose.
 */
export function buildSearchQueries(
  variants: string[],
  place: { countryName: string; city?: string; majorCities: string[] },
  max = MAX_SEARCH_QUERIES,
): string[] {
  const queries: string[] = [];
  if (place.city) {
    for (const v of variants) queries.push(`${v} ${place.city}, ${place.countryName}`);
  } else {
    for (const v of variants.slice(0, 12)) queries.push(`${v} ${place.countryName}`);
    for (const city of place.majorCities) {
      for (const v of variants.slice(0, 3)) queries.push(`${v} ${city}`);
    }
  }
  return [...new Set(queries)].slice(0, max);
}

/**
 * Whether a company is in the requested city. "unknown" means that the source
 * gave no address: it is kept, but never shown as being in the city.
 */
export function locationMatch(address: string | null | undefined, city: string | undefined): "match" | "mismatch" | "unknown" {
  if (!city || !address?.trim()) return "unknown";
  return containsWord(foldPlace(address), foldPlace(city)) ? "match" : "mismatch";
}

// Directories, job boards, marketplaces and social media list companies, but
// a hit there is not the company's own website.
const NOT_A_COMPANY_SITE = [
  "facebook.com", "instagram.com", "twitter.com", "x.com", "linkedin.com", "youtube.com", "tiktok.com",
  "pinterest.com", "reddit.com", "wikipedia.org", "yelp.com", "yellowpages.com", "tripadvisor.com",
  "tripadvisor.dk", "trustpilot.com", "google.com", "krak.dk", "degulesider.dk", "118.dk", "proff.dk",
  "virk.dk", "cvrapi.dk", "ownr.dk", "jobindex.dk", "indeed.com", "glassdoor.com", "ofir.dk", "jobnet.dk",
  "3byggetilbud.dk", "handyhand.dk", "anmeld-haandvaerker.dk", "findsmiley.dk", "dba.dk", "clutch.co",
  "sortlist.com", "starofservice.dk", "kompass.com", "flashscore.com", "flashscoreusa.com", "skysports.com", "gulesider.no", "proff.no", "proff.se", "hitta.se", "eniro.se", "allabolag.se",
  "gelbeseiten.de", "wlw.de", "kununu.com", "yell.com", "checkatrade.com",
];

const LISTICLE_TITLE =
  /^(?:(?:top|de|die|the)\s+)?\d{1,3}\s+(?:bedste|billigste|beste|besten|best|top)(?!\p{L})|^(?:bedste|billigste|die besten|best)\s/iu;

// The path, not the host, says which company it is.
const SHARED_HOSTS = [...NOT_A_COMPANY_SITE, "fb.com", "linktr.ee", "g.page", "business.site", "linkin.bio"];

function isSharedHost(host: string): boolean {
  return SHARED_HOSTS.some((d) => host === d || (d !== "business.site" && host.endsWith(`.${d}`)));
}

/** True for web results that are about companies, not a company's own site. */
export function isDirectoryResult(url: string, title: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  return NOT_A_COMPANY_SITE.some((d) => host === d || host.endsWith(`.${d}`)) || LISTICLE_TITLE.test(title.trim());
}

/** The comma-separated words the user wants to avoid. */
export function parseKeywords(value: unknown): string[] {
  return typeof value === "string" ? value.split(",").map((s) => s.trim()).filter(Boolean) : [];
}

export function hasExcludedKeyword(texts: Array<string | null | undefined>, keywords: string[]): boolean {
  return keywords.some((keyword) => texts.some((text) => text && containsWord(text, keyword)));
}

/**
 * Mail servers on the domain show that it can receive mail, not that this
 * mailbox exists. Only an SMTP check of the mailbox may return "verified".
 */
export function domainEmailVerdict(domainReceivesMail: boolean): "likely_valid" | "invalid" {
  return domainReceivesMail ? "likely_valid" : "invalid";
}

// ── Company websites ────────────────────────────────────────────────────

const RELEVANT_PAGE =
  /kontakt|contact|impressum|om-?os|om-?virksomheden|about|ueber-?uns|über-?uns|team|medarbejder|mitarbeiter|employee|people|ledelse|management|direktion|geschaeftsfuehrung/i;
const PERSON_PAGE =
  /om-?os|about|uns|team|medarbejder|mitarbeiter|employee|people|ledelse|management|direktion|kontakt|contact|impressum|geschaeft/i;

function sameSite(a: URL, b: URL): boolean {
  const host = (u: URL) => u.hostname.replace(/^www\./, "");
  return host(a) === host(b);
}

/**
 * Pages worth reading, found through the site's own links instead of guessed
 * paths. People and contact pages come first.
 */
export function findRelevantPages(html: string, baseUrl: string, max = MAX_PAGES_PER_SITE - 1): string[] {
  const base = new URL(baseUrl);
  const found = new Map<string, number>();
  for (const match of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#]+)[^"']*["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    let url: URL;
    try {
      url = new URL(match[1].replace(/&amp;/g, "&"), base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || !sameSite(url, base)) continue;
    if (/\.(?:pdf|jpe?g|png|webp|gif|svg|zip|docx?|mp4)$/i.test(url.pathname)) continue;
    url.hash = "";
    url.search = "";
    if (url.pathname === base.pathname) continue;
    let path = url.pathname;
    try {
      path = decodeURIComponent(path);
    } catch { /* keep the raw path */ }
    const label = match[2].replace(/<[^>]*>/g, " ").trim().replace(/\s+/g, "-");
    const target = `${path} ${label}`;
    if (!RELEVANT_PAGE.test(target)) continue;
    const key = url.toString().replace(/\/$/, "");
    if (!found.has(key)) found.set(key, PERSON_PAGE.test(target) ? 0 : 1);
  }
  return [...found].sort((a, b) => a[1] - b[1]).map(([url]) => url).slice(0, max);
}

export interface ContactPerson {
  name: string;
  /** As written on the website. Not evidence of legal ownership. */
  role: string;
  source_url: string;
}

const NAME = "\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’.-]*){1,3}";
const TITLES = [
  // Danish
  "adm\\.? ?direktør", "administrerende direktør", "direktør", "indehaver", "medindehaver", "ejer", "medejer",
  "ejerleder", "stifter", "medstifter", "partner", "daglig leder", "salgschef", "salgsdirektør", "driftschef",
  "økonomichef", "marketingchef", "indkøbschef", "afdelingsleder",
  // English
  "ceo", "cto", "cfo", "coo", "cmo", "managing director", "director", "founder", "co-founder", "owner",
  "co-owner", "president", "head of [\\p{L} ]+", "general manager", "sales manager", "operations manager",
  // German
  "geschäftsführer", "geschäftsführerin", "geschäftsführender gesellschafter", "inhaber", "inhaberin",
  "gründer", "gründerin", "prokurist", "prokuristin", "vertriebsleiter", "vertriebsleiterin",
].sort((a, b) => b.length - a.length);
const TITLE_LINE = new RegExp(`^(?:${TITLES.join("|")})(?![\\p{L}])`, "iu");
const NAME_LINE = new RegExp(`^${NAME}$`, "u");
const NAME_THEN_TITLE = new RegExp(`^(${NAME})\\s*(?:[,|–—]|\\s-\\s)\\s*(.+)$`, "u");
const TITLE_THEN_NAME = new RegExp(`^([^:]{2,50}):\\s*(${NAME})$`, "u");

// Headings that look like names ("Vores Team", "Kontakt Os").
const NOT_A_NAME = /(?<!\p{L})(?:vores|kontakt|om|os|team|medarbejdere|ledelse|ledelsen|our|contact|about|us|meet|the|unser|unsere|über|uns|kontakte|aps|a\/s|gmbh|ltd)(?!\p{L})/iu;

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&", nbsp: " ", quot: '"', apos: "'", aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø",
    aring: "å", Aring: "Å", auml: "ä", Auml: "Ä", ouml: "ö", Ouml: "Ö", uuml: "ü", Uuml: "Ü", szlig: "ß",
    eacute: "é", ndash: "–", mdash: "—",
  };
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|\w+);/gi, (whole, code: string) => {
    if (code[0] !== "#") return named[code] ?? whole;
    const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}

/** Visible text, one line per block element. */
export function htmlToLines(html: string): string[] {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/?(?:p|div|li|ul|ol|h[1-6]|br|tr|td|th|section|article|header|footer|dt|dd|strong|b)\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, " "),
  ).split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/**
 * People whose title stands right next to their name. A name that only appears
 * near a title elsewhere on the page is not used, and no title is ever guessed.
 */
export function extractContactPersons(html: string, sourceUrl: string, max = 5): ContactPerson[] {
  const lines = htmlToLines(html);
  const people = new Map<string, ContactPerson>();
  const add = (name: string, role: string) => {
    const cleanRole = role.trim().slice(0, 80);
    if (!TITLE_LINE.test(cleanRole) || TITLE_LINE.test(name) || NOT_A_NAME.test(name) || name.length > 60) return;
    if (!people.has(fold(name)) && people.size < max) {
      people.set(fold(name), { name, role: cleanRole, source_url: sourceUrl });
    }
  };
  lines.forEach((line, i) => {
    if (line.length > 140) return;
    const inline = NAME_THEN_TITLE.exec(line);
    if (inline) return add(inline[1], inline[2]);
    const labelled = TITLE_THEN_NAME.exec(line);
    if (labelled) return add(labelled[2], labelled[1]);
    if (NAME_LINE.test(line) && lines[i + 1] && lines[i + 1].length <= 80) add(line, lines[i + 1]);
  });
  return [...people.values()];
}

// ── What a website says about its company ───────────────────────────────

const GENERIC_NAME =
  /^(?:forside|hjem|home|startseite|velkommen|welcome|kontakt|contact|om os|about|about us|über uns|erhverv|privat|priser|ydelser|services|medarbejdere|team)(?!\p{L})/iu;

/**
 * The company's own name for itself. Search results only give a page title
 * ("Forside", "VVS i Randers"), which is the last resort.
 */
export function pickCompanyName(html: string, title: string, domain: string | null): string {
  const meta = /<meta\b[^>]*property\s*=\s*["']og:site_name["'][^>]*>/i.exec(html)?.[0];
  const siteName = meta && /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(meta);
  const legal = htmlToLines(html).map((line) =>
    /^(?:©|copyright)?\s*(?:\d{4})?\s*(\p{Lu}[\p{L}\p{N}&.,'’ -]{1,60}?\s(?:ApS|A\/S|I\/S|K\/S|IVS|GmbH|Ltd\.?|AB|AS))(?![\p{L}/])/u.exec(line)?.[1]
  ).find(Boolean);
  const candidates = [legal, siteName ? decodeEntities(siteName[1] ?? siteName[2] ?? "") : null, title];
  for (const candidate of candidates) {
    const name = candidate?.replace(/\s+/g, " ").trim();
    if (name && name.length > 2 && name.length <= 100 && !GENERIC_NAME.test(name)) return name;
  }
  return domain ?? title;
}

/** Town names in postal addresses: a street, a house number, a postcode and a town. */
export function findDanishTowns(html: string): string[] {
  const text = htmlToLines(html).join("\n");
  const address =
    /\p{L}{3,}\.?\s+\d{1,3}\s?[A-Z]?(?:,[^\n,]{1,12})?[,\s]+(?:DK-?\s?)?[1-9]\d{3}\s+(\p{Lu}[\p{L}.]+(?:[ ]\p{Lu}\p{L}*)?)/gu;
  return [...new Set([...text.matchAll(address)].map((match) => match[1]))];
}

/**
 * As locationMatch, but for the addresses on a company's own website. They can
 * include branches and partners, so only a single other town is a mismatch.
 */
export function websiteLocationMatch(towns: string[], city: string | undefined): "match" | "mismatch" | "unknown" {
  if (!city || towns.length === 0) return "unknown";
  if (towns.some((town) => containsWord(foldPlace(town), foldPlace(city)))) return "match";
  return towns.length === 1 ? "mismatch" : "unknown";
}

const COMMON_WORDS = new Set([
  "og", "der", "den", "det", "til", "med", "for", "som", "har", "find", "virksomhed", "virksomheder", "firma",
  "firmaer", "and", "the", "with", "that", "company", "companies", "business", "businesses", "und", "die",
  "das", "mit", "unternehmen", "danmark", "denmark",
]);

/**
 * False only when a readable website never mentions anything that was searched
 * for, such as a football page for "VVS Randers". Synonyms can be missed, so on its
 * own it is only a reason to drop a page when the search has many variants.
 */
export function mentionsSearch(html: string, searches: string[], city?: string): boolean {
  const text = fold(htmlToLines(html).join(" "));
  const ignore = new Set([...COMMON_WORDS, ...fold(city ?? "").split(/\s+/)]);
  const words = new Set(
    searches.flatMap((search) => fold(search).split(/[^\p{L}\p{N}]+/u)).filter((w) => w.length > 2 && !ignore.has(w)),
  );
  if (text.length < 200 || words.size === 0) return true;
  return [...words].some((word) => text.includes(word));
}

/**
 * Whether an email found on a website can belong to the company. Addresses on
 * another company's domain are usually the web agency's or a partner's.
 */
export function isOwnEmail(email: string, websiteDomain: string | null): boolean {
  const [user, domain] = email.toLowerCase().split("@");
  if (!domain || /^(?:eksempel|example|navn|name|email|mail|din|your|test)$/.test(user) && domain !== websiteDomain) return false;
  if (!websiteDomain) return false;
  return domain === websiteDomain || domain.endsWith(`.${websiteDomain}`) ||
    websiteDomain.endsWith(`.${domain}`) || SHARED_MAIL_DOMAINS.has(domain);
}

// ── Phone numbers ───────────────────────────────────────────────────────

// Labels of numbers that are not phone numbers (fax included). "SE" and "P" are
// also ordinary letters and words, so they need "nr". The label can be on the
// line above the number.
const REGISTRATION_LABEL =
  "(?<!\\p{L})(?:(?:telefax|fax|cvr|vat|moms|ean|iban|konto|reg|org|ust-?id)(?:[ .-]*(?:nr|nummer|no|number))?|(?:se|p)[ .-]*(?:nr|nummer))[\\s.:#-]*(?:dk)?(?:\\+45|0045)?[\\s-]*";
const ENDS_WITH_REGISTRATION_LABEL = new RegExp(`${REGISTRATION_LABEL}$`, "iu");
// Eight digits on one line. Never \s: it would join digits from two lines.
const EIGHT_DIGITS = "(?:\\d[ \\u00a0.-]{0,2}){7}\\d";
const REGISTRATION = new RegExp(`${REGISTRATION_LABEL}(${EIGHT_DIGITS})(?!\\d)`, "giu");
// Danish numbers have exactly 8 digits, so a second number after the first is
// never included. Separators never include a line break.
const INTERNATIONAL =
  /(?<![\d+])(?:(?:\+|00)45(?:[ \u00a0.()-]{0,2}\d){8}|(?:\+|00)(?!45)[1-9]\d{0,2}(?:[ \u00a0.()-]{0,2}\d){7,11})(?!\d)/g;
const LABELLED_DANISH = new RegExp(
  "(?<!\\p{L})(?:(?:telefonnummer|telefon|tlf|mobil|mobile|phone|tel|ring|call)(?:[ .]*(?:nr|nummer))?(?:\\s+(?:til|os|på|us|on))*[\\s.:]*|t:\\s*)" +
    `(${EIGHT_DIGITS})(?![ \\u00a0.-]?\\d)`,
  "giu",
);

/** Rejects truncated Danish numbers and placeholders such as 55555555. */
export function isPlausiblePhone(number: string): boolean {
  const digits = number.replace(/^\+45/, "").replace(/\D/g, "");
  if (number.startsWith("+45") && !/^[2-9]\d{7}$/.test(digits)) return false;
  return !number.startsWith("+0") && !/^(\d)\1+$/.test(digits) && digits !== "12345678";
}

/**
 * Phone numbers that the text clearly presents as phone numbers: tel: links,
 * international format or, for Denmark, 8 digits right after a phone label.
 * Registration numbers (CVR, P-number, ...) are never returned. A number found
 * here is published on the page, not verified.
 */
export function extractPhoneNumbers(html: string, country: string): string[] {
  const text = htmlToLines(html).join("\n");
  const registrations = new Set(
    [...text.matchAll(REGISTRATION)]
      .map((match) => `+45${match[1].replace(/\D/g, "")}`),
  );
  const found = new Set<string>();
  const add = (raw: string, isDanish: boolean) => {
    const international = /^(?:\+|00)/.test(raw.trim());
    if (!international && !isDanish) return;
    const number = normalizePhoneNumber(raw);
    if (number && isPlausiblePhone(number) && !registrations.has(number)) found.add(number);
  };
  const danish = country.toLowerCase() === "dk";
  for (const match of html.matchAll(/href\s*=\s*["']tel:([^"'?;]+)/gi)) {
    let raw = match[1];
    try {
      raw = decodeURIComponent(raw);
    } catch { /* keep the raw value */ }
    add(raw, danish);
  }
  for (const match of text.matchAll(INTERNATIONAL)) {
    if (!ENDS_WITH_REGISTRATION_LABEL.test(text.slice(Math.max(0, match.index - 25), match.index))) add(match[0], danish);
  }
  if (danish) for (const match of text.matchAll(LABELLED_DANISH)) add(match[1], true);
  return [...found];
}

// ── Duplicates ──────────────────────────────────────────────────────────

const SHARED_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "outlook.dk", "hotmail.com", "hotmail.dk", "live.com", "live.dk",
  "msn.com", "yahoo.com", "yahoo.dk", "icloud.com", "me.com", "mail.com", "mail.dk", "gmx.com", "gmx.de", "web.de",
  "t-online.de", "protonmail.com", "proton.me", "zoho.com", "aol.com", "jubii.dk", "stofanet.dk", "youmail.dk",
  "placeholder.local", "ukendt.dk",
]);

export interface CompanyIdentity {
  website?: string | null;
  email?: string | null;
  phone?: string | null;
  cvr?: string | null;
}

/**
 * Values that identify a company. Two records that share one are duplicates.
 * A name is deliberately not among them: different companies share names.
 */
export function identityKeys(company: CompanyIdentity): string[] {
  const keys = new Set<string>();
  if (company.website?.trim()) {
    try {
      const raw = company.website.trim();
      const host = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, "");
      if (host.includes(".") && !isSharedHost(host)) keys.add(`domain:${host}`);
    } catch { /* not a website */ }
  }
  const email = company.email?.trim().toLowerCase() ?? "";
  const domain = email.split("@")[1];
  if (domain && domain !== "placeholder.local" && domain !== "ukendt.dk") {
    keys.add(`email:${email}`);
    if (!SHARED_MAIL_DOMAINS.has(domain)) keys.add(`domain:${domain}`);
  }
  const phone = normalizePhoneNumber(company.phone);
  if (phone) keys.add(`phone:${phone}`);
  const cvr = (company.cvr ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^DK(?=\d{8}$)/, "");
  if (/^\d{8}$/.test(cvr)) keys.add(`cvr:${cvr}`);
  return [...keys];
}

// ── Import ──────────────────────────────────────────────────────────────

export interface ImportableResult {
  id: string;
  company_name?: string | null;
  registration_number?: string | null;
  business_email?: string | null;
  email_status?: string | null;
  phone?: string | null;
  website?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  industry?: string | null;
  description?: string | null;
  contact_person_name?: string | null;
  contact_role?: string | null;
  linkedin_url?: string | null;
  company_linkedin?: string | null;
  source_url?: string | null;
  review_count?: number | null;
  rating?: number | null;
  technologies_detected?: string[] | null;
  lead_score?: number | null;
}

/**
 * The CRM lead for a search result. It reuses the result's id, so importing the
 * same result again can never create a second lead, and the two stay linked
 * even if a request fails halfway.
 */
export function toCrmLead(r: ImportableResult, ctx: { companyId: string; userId: string; folderId?: string | null }) {
  return {
    id: r.id,
    company_id: ctx.companyId,
    created_by: ctx.userId,
    record_type: "lead",
    status: "new",
    name: r.contact_person_name || r.company_name || "Unknown Lead",
    company_name: r.company_name ?? null,
    // The column is required. Empty means unknown: never invent an address,
    // and never import one that failed its check.
    email: r.business_email && ["verified", "likely_valid"].includes(r.email_status ?? "") ? r.business_email : "",
    phone: r.phone ?? null,
    address: r.address ?? null,
    city: r.city ?? null,
    country: r.country ?? null,
    industry: r.industry ?? null,
    vat_number: r.registration_number ?? null,
    score: r.lead_score ?? 0,
    tags: ["lead-gen", ...(r.contact_person_name ? ["has-contact"] : [])],
    folder_id: ctx.folderId || null,
    notes: [
      r.website && `Website: ${r.website}`,
      r.contact_person_name && `Kontakt: ${r.contact_person_name} (${r.contact_role || "N/A"})`,
      r.linkedin_url && `LinkedIn: ${r.linkedin_url}`,
      r.company_linkedin && `Company LinkedIn: ${r.company_linkedin}`,
      r.description && `Beskrivelse: ${r.description}`,
      r.review_count && `Reviews: ${r.review_count} (${r.rating ?? "N/A"})`,
      r.technologies_detected?.length && `Teknologier: ${r.technologies_detected.join(", ")}`,
      r.source_url && `Kilde: ${r.source_url}`,
    ].filter(Boolean).join("\n"),
  };
}
