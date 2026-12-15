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
  // Public authorities: their pages mention every trade, but sell nothing.
  "skat.dk", "minskat.dk", "borger.dk", "sktst.dk", "erhvervsstyrelsen.dk", "lifeindenmark.dk",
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
export type ContactColumn = "business_email" | "phone" | "website";

/**
 * The result columns a search's "must have" boxes require. A result can lose
 * its email after it was saved (the SMTP check removes an invalid one), so the
 * requirement is checked again wherever results are shown or counted.
 */
export function requiredContactColumns(filters: Record<string, unknown> | null | undefined): ContactColumn[] {
  const columns: ContactColumn[] = [];
  if (filters?.must_have_email) columns.push("business_email");
  if (filters?.must_have_phone) columns.push("phone");
  if (filters?.must_have_website) columns.push("website");
  return columns;
}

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

const RELEVANT_PAGE = /kontakt|contact|impressum|om-?os|om-?virksomheden|about|ueber-?uns|über-?uns/i;
const CONTACT_PAGE = /kontakt|contact|impressum/i;
// Links recognised as staff pages are not followed: those pages mostly hold
// people's names, direct numbers and emails, and only company data is needed.
// Contact pages and the front page can still list people. "team" and "board"
// need letter boundaries, so "Steam" and "dashboard" don't match.
const PEOPLE_PAGE =
  /(?<!\p{L})team|(?<!\p{L})board(?:members?)?(?!\p{L})|kontaktperson|medarbejder|mitarbeiter|employee|people|staff|personale|ansatte|stifter|founder|ledelse|management|direktion|bestyrelse|geschäftsführung|geschaeftsfuehrung/iu;

function sameSite(a: URL, b: URL): boolean {
  const host = (u: URL) => u.hostname.replace(/^www\./, "");
  return host(a) === host(b);
}

/**
 * Pages worth reading, found through the site's own links instead of guessed
 * paths. Contact pages come first, and links recognised as
 * staff pages are not followed.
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
    if (!RELEVANT_PAGE.test(target) || PEOPLE_PAGE.test(target)) continue;
    const key = url.toString().replace(/\/$/, "");
    if (!found.has(key)) found.set(key, CONTACT_PAGE.test(target) ? 0 : 1);
  }
  return [...found].sort((a, b) => a[1] - b[1]).map(([url]) => url).slice(0, max);
}

export function decodeEntities(text: string): string {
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
 * The company's LinkedIn page, never a person's profile. A link that cannot be
 * read in full is left out, because half of it can be another company's page.
 */
export function companyLinkedinUrl(html: string): string | null {
  const links = html.matchAll(/(https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/)([^\s"'<>/?#\\]+)/gi);
  for (const [, start, name] of links) {
    try {
      if (/^[\p{L}\p{M}\p{N}_.-]+$/u.test(decodeURIComponent(name))) return start + name;
    } catch { /* incomplete: try the next link */ }
  }
  return null;
}

// ── Score ───────────────────────────────────────────────────────────────

/** How easy a company is to contact. It says nothing about fit, and people give no points. */
export function scoreLead(r: Record<string, unknown>): number {
  let score = 0;

  // Email quality (max 35). A named person's email gives no extra points.
  if (r.email_status === "verified") score += 35;
  else if (r.email_status === "likely_valid") score += 25;

  if (r.company_linkedin) score += 5;

  // Reachability (max 25): phone and website are valuable even without email
  if (r.phone) score += 15;
  if (r.website) score += 7;
  if (r.address) score += 3;

  // Social proof (max 12)
  const reviewCount = r.review_count as number || 0;
  const rating = r.rating as number || 0;
  if (reviewCount > 100 && rating >= 4.0) score += 12;
  else if (reviewCount > 50 && rating >= 4.0) score += 10;
  else if (reviewCount > 20 && rating >= 3.5) score += 7;
  else if (reviewCount > 5) score += 4;
  else if (reviewCount > 0) score += 2;

  // Digital maturity (max 10)
  const techs = r.technologies_detected as string[] || [];
  if (techs.length >= 3) score += 8;
  else if (techs.length >= 1) score += 4;
  const sources = r.source_list as string[] || [];
  if (sources.length >= 3) score += 2; // multi-source validated

  return Math.min(score, 100);
}

/**
 * The lowest score that is kept. A name and title used to lift a company with
 * only a website (7 points) over the limit of 15, so the limit is now 7. Pages
 * that seem off topic keep the old limit. A limit the user chose always applies.
 */
export function minimumScore(chosen: unknown, offTopic: boolean): number {
  if (typeof chosen === "number" && chosen > 0) return chosen;
  return offTopic ? 15 : 7;
}

// ── What a website says about its company ───────────────────────────────

const GENERIC_NAME =
  /^(?:forside|hjem|home|startseite|velkommen|welcome|kontakt|contact|om os|about|about us|über uns|erhverv|privat|priser|ydelser|services|medarbejdere|team)(?!\p{L})/iu;

const LEGAL_NAME =
  /(?:^|[\s(©])(\p{Lu}[\p{L}\p{N}&.,'’ -]{1,60}?\s(?:ApS|A\/S|I\/S|K\/S|P\/S|IVS|GmbH|Ltd\.?|AB|AS))(?![\p{L}/])/gu;

/** Letters and digits only, for comparing a name with a domain. */
function compact(text: string): string {
  return fold(text).replace(/[^\p{L}\p{N}]+/gu, "");
}

/** "revisorstefanlarsen.dk" and "Revisor Stefan Larsen ApS" share the name. */
function fitsDomain(name: string, domain: string | null): boolean {
  const stem = compact((domain ?? "").replace(/^www\./, "").split(".")[0] ?? "");
  if (stem.length < 4) return false;
  const words = fold(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4);
  const whole = compact(name.replace(/\s(?:ApS|A\/S|I\/S|K\/S|P\/S|IVS|GmbH|Ltd\.?|AB|AS)$/, ""));
  return whole.includes(stem) || stem.includes(whole) || words.some((w) => stem.includes(compact(w)));
}

/**
 * The company's own name for itself. A page often names other companies too
 * (clients in testimonials, partners, the web agency), so a legal name is only
 * used when it is in the copyright line or fits the domain. Search results only
 * give a page title ("Forside", "VVS i Randers | Firma"), which is the last
 * resort, and only the part of it that fits the domain when one does.
 */
export function pickCompanyName(html: string, title: string, domain: string | null): string {
  const meta = /<meta\b[^>]*property\s*=\s*["']og:site_name["'][^>]*>/i.exec(html)?.[0];
  const siteName = meta && /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(meta);
  const lines = htmlToLines(html);
  // "Revisor København - Revisor Stefan Larsen ApS": only the part after a separator is the name.
  const legalNames = (line: string) => [...line.matchAll(LEGAL_NAME)].map((m) => m[1].split(/\s[-–|·]\s/).pop()!.trim());
  const copyright = lines.filter((line) => /©|copyright/i.test(line)).flatMap(legalNames)[0];
  const ownLegal = lines.flatMap(legalNames).find((name) => fitsDomain(name, domain));
  const titleParts = decodeEntities(title).split(/\s+[|–—·-]\s+/).map((part) => part.trim()).filter(Boolean);
  const titlePart = titleParts.length > 1 ? titleParts.find((part) => fitsDomain(part, domain)) : undefined;
  const candidates = [copyright, ownLegal, siteName ? decodeEntities(siteName[1] ?? siteName[2] ?? "") : null, titlePart, decodeEntities(title)];
  for (const candidate of candidates) {
    const name = candidate?.replace(/\s+/g, " ").trim();
    if (name && name.length > 2 && name.length <= 100 && !GENERIC_NAME.test(name)) return name;
  }
  return domain ?? title;
}

const CVR_LABEL = /(?<![\p{L}])(?:cvr|vat|moms)(?:[ .-]*(?:nr|nummer|no|number))?\.?[\s.:#-]*(?:dk[\s-]?)?((?:\d\s?){7}\d)(?!\s?\d)/giu;

/**
 * The CVR numbers a company prints on its own website, most often in the
 * footer. A site can also name a sister company, so at most two are kept, in
 * the order they appear, and each is checked against the register before use.
 */
export function findWebsiteCvrs(html: string): string[] {
  const text = htmlToLines(html).join("\n");
  const found: string[] = [];
  for (const match of text.matchAll(CVR_LABEL)) {
    const cvr = match[1].replace(/\s/g, "");
    if (/^[1-9]\d{7}$/.test(cvr) && !found.includes(cvr)) found.push(cvr);
    if (found.length === 2) break;
  }
  return found;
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

/** Word stems this long catch "tømrerfirma" and "Tømrer- og bygningssnedkervirksomhed" alike. */
const INDUSTRY_STEM = 6;
// Words that are in many industry names and say nothing about the trade.
const INDUSTRY_NOISE = new Set(["virksomhed", "forretning", "forretninger", "arbejde", "service", "andre", "anden", "øvrige"]);

/**
 * Whether a company's industry in the CVR register ("Tømrer- og
 * bygningssnedkervirksomhed") fits the search and its variants. Compares word
 * stems, so it errs towards true; null when the industry is unknown.
 */
export function industryFits(industry: string | null | undefined, searches: string[], city?: string): boolean | null {
  const text = fold(industry ?? "");
  if (!text) return null;
  const ignore = new Set([...COMMON_WORDS, ...INDUSTRY_NOISE, ...fold(city ?? "").split(/\s+/)]);
  const stems = new Set(
    searches.flatMap((search) => fold(search).split(/[^\p{L}\p{N}]+/u))
      .filter((w) => w.length > 2 && !ignore.has(w))
      .map((w) => w.slice(0, INDUSTRY_STEM)),
  );
  if (stems.size === 0) return null;
  return [...stems].some((stem) => text.includes(stem));
}

// Bounded parts and a start-of-word check keep the search linear. Without
// them a long run of letters with no "@" (an inline base64 image) is scanned
// again from every position: 50 KB took 1.8 s of CPU and stopped a search.
const EMAIL_PATTERN = /(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,253}\.[a-zA-Z]{2,24}/g;

/** Email addresses in a page or a text. */
export function findEmails(text: string): string[] {
  return text.match(EMAIL_PATTERN) ?? [];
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

// ── Email type ──────────────────────────────────────────────────────────

/** Shared mailboxes, in the order they are preferred. Danish, English and German. */
export const GENERIC_MAILBOXES = [
  "info", "kontakt", "kontor", "contact", "hello", "hej", "mail", "post", "office", "salg", "sales",
  "kundeservice", "service", "support", "ordre", "booking", "butik", "shop", "faktura", "bogholderi",
  "regnskab", "admin", "kontakt-os", "kontakt_os", "buero", "buro", "verkauf", "vvs", "el", "tømrer",
];

/**
 * "personal" only for a first.last address. Any other address, like kontor@
 * or a one-word mailbox, is treated as the company's: a single word can't
 * prove that it belongs to a person.
 */
export function classifyEmailType(email: string | null): "personal" | "generic" | "missing" {
  if (!email) return "missing";
  const prefix = email.split("@")[0]?.toLowerCase() ?? "";
  return /^\p{L}+([.-]\p{L}+)+$/u.test(prefix) && !GENERIC_MAILBOXES.includes(prefix) ? "personal" : "generic";
}

/** Company mailboxes first, in GENERIC_MAILBOXES order, and addresses of named people last. */
export function compareEmails(a: string, b: string): number {
  const rank = (email: string) => {
    if (classifyEmailType(email) === "personal") return 1_000;
    const index = GENERIC_MAILBOXES.indexOf(email.split("@")[0].toLowerCase());
    return index >= 0 ? index : 500;
  };
  return rank(a) - rank(b);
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
  company_linkedin?: string | null;
  source_url?: string | null;
  review_count?: number | null;
  rating?: number | null;
  technologies_detected?: string[] | null;
  lead_score?: number | null;
  metadata?: Record<string, unknown> | null;
}

type CvrFacts = {
  status?: string;
  cvr?: string;
  matched_on?: string[];
  advertising_protected?: boolean | null;
  phone?: { status?: string; number?: string; register?: string };
  owners?: Array<{ name?: string; share?: string | null; is_company?: boolean }>;
  owners_unknown?: boolean;
  fetched_at?: string;
};

const MATCH_LABEL: Record<string, string> = { name: "navn", domain: "domæne", phone: "telefon", address: "adresse", website_cvr: "CVR på hjemmesiden" };

/** The CVR facts the lead-gen worker found, as note lines with their source and date. */
function cvrFacts(r: ImportableResult): { notes: string[]; protectedCompany: boolean } {
  const cvr = (r.metadata?.cvr ?? null) as CvrFacts | null;
  if (!cvr || cvr.status !== "matched" || !cvr.cvr) return { notes: [], protectedCompany: false };
  const date = cvr.fetched_at ? cvr.fetched_at.slice(0, 10) : "ukendt dato";
  const notes = [`CVR: ${cvr.cvr} (bekræftet på ${(cvr.matched_on ?? []).map((m) => MATCH_LABEL[m] ?? m).join(" + ")}, CVR ${date})`];
  if (cvr.advertising_protected === true) notes.push("REKLAMEBESKYTTET i CVR – ring ikke");
  if (cvr.phone?.status === "confirmed") notes.push(`Telefon bekræftet: ${cvr.phone.number} (CVR + hjemmeside)`);
  else if (cvr.phone?.status === "conflict") notes.push(`Telefon i CVR: ${cvr.phone.register} (afviger fra hjemmesiden)`);
  else if (cvr.phone?.status === "register_only") notes.push(`Telefon i CVR: ${cvr.phone.number} (ikke fundet på hjemmesiden)`);
  for (const owner of cvr.owners ?? []) {
    if (!owner.name) continue;
    notes.push(`Ejer (CVR ${date}): ${owner.name}${owner.is_company ? " (selskab)" : ""}${owner.share ? `, ${owner.share}` : ""}`);
  }
  return { notes, protectedCompany: cvr.advertising_protected === true };
}

/**
 * The CRM lead for a search result. It reuses the result's id, so importing the
 * same result again can never create a second lead, and the two stay linked
 * even if a request fails halfway. People are never copied: older results can
 * still have names, titles and personal profiles.
 */
export function toCrmLead(r: ImportableResult, ctx: { companyId: string; userId: string; folderId?: string | null }) {
  const cvr = cvrFacts(r);
  return {
    id: r.id,
    company_id: ctx.companyId,
    created_by: ctx.userId,
    record_type: "lead",
    status: "new",
    name: r.company_name || "Unknown Lead",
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
    tags: cvr.protectedCompany ? ["lead-gen", "reklamebeskyttet"] : ["lead-gen"],
    folder_id: ctx.folderId || null,
    notes: [
      ...cvr.notes,
      r.website && `Website: ${r.website}`,
      r.company_linkedin && `Company LinkedIn: ${r.company_linkedin}`,
      r.description && `Beskrivelse: ${r.description}`,
      r.review_count && `Reviews: ${r.review_count} (${r.rating ?? "N/A"})`,
      r.technologies_detected?.length && `Teknologier: ${r.technologies_detected.join(", ")}`,
      r.source_url && `Kilde: ${r.source_url}`,
    ].filter(Boolean).join("\n"),
  };
}
