/**
 * Ties a lead found on the web to its CVR record, and confirms its phone
 * number and owners from the register. Only the register in use is
 * asked (see companyLookup.ts for why).
 *
 * Nothing here is guessed: a CVR number is only kept when at least two
 * independent facts agree, and a phone number is only "confirmed" when the
 * register and the company's own website give the same number.
 */
import {
  lookupLeadCompanyByCvr,
  searchLeadCompaniesByName,
  type LeadLookupDeps,
  type LookupCompany,
  type RegisterSource,
  type UnavailableReason,
} from "./companyLookup.ts";
import { identityKeys, industryFits, locationMatch } from "./leadDiscovery.ts";
import { normalizePhoneNumber } from "./normalizePhone.ts";

export interface CvrLeadInput {
  company_name: string;
  website: string | null;
  email: string | null;
  /** The number chosen for the lead, plus the other numbers on its website. */
  phones: string[];
  /** Full address, e.g. "Vej 12, 8900 Randers, Denmark". */
  address: string | null;
  /** CVR numbers printed on the company's own website (see findWebsiteCvrs). */
  site_cvrs?: string[];
}

/** "website_cvr": the company's own website states this CVR number. */
export type MatchSignal = "name" | "domain" | "phone" | "address" | "website_cvr";

export type PhoneCheck =
  | { status: "confirmed"; number: string }
  | { status: "conflict"; register: string; website: string[] }
  | { status: "register_only"; number: string }
  | { status: "website_only" }
  | { status: "none" };

export interface CvrOwner {
  name: string;
  share: string | null;
  share_is_minimum: boolean;
  /** The owner is itself a company, so the person behind it is not known. */
  is_company: boolean;
}

export type CvrEnrichment =
  | {
    status: "matched";
    cvr: string;
    name: string;
    matched_on: MatchSignal[];
    advertising_protected: boolean | null;
    company_status: string;
    phone: PhoneCheck;
    owners: CvrOwner[];
    /** Owners could not be fetched, so an empty list means unknown. */
    owners_unknown: boolean;
    /** The register's industry and postcode and town, to check the lead against the search. */
    industry?: string | null;
    town?: string | null;
    fetched_at: string;
    source: RegisterSource;
  }
  | { status: "no_match" | "ambiguous"; fetched_at: string; source: RegisterSource; matcher?: number }
  | { status: "unavailable"; reason: UnavailableReason };

const COMPANY_FORMS =
  /\b(aps|a\/s|as|i\/s|is|ivs|k\/s|ks|p\/s|ps|amba|a\.m\.b\.a|smba|fmba|enkeltmandsvirksomhed)\b\.?/g;

/** "Holm Rådgivning ApS" and "HOLM RÅDGIVNING" compare as equal. */
export function foldCompanyName(name: string): string {
  return name.toLowerCase()
    .replace(COMPANY_FORMS, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function domainKeys(website: string | null, email: string | null): Set<string> {
  return new Set(identityKeys({ website, email }).filter((key) => key.startsWith("domain:")));
}

function streetName(address: string | null): string {
  // "Vestergade 12, 2. tv" → "vestergade"
  return (address ?? "").toLowerCase().split(/\d/)[0].replace(/[^\p{L}]+/gu, " ").trim();
}

/** Which independent facts the lead and a CVR record share. */
export function matchSignals(lead: CvrLeadInput, company: LookupCompany): MatchSignal[] {
  const signals: MatchSignal[] = [];

  const name = foldCompanyName(lead.company_name);
  if (name && name === foldCompanyName(company.name)) signals.push("name");

  const leadDomains = domainKeys(lead.website, lead.email);
  if ([...domainKeys(company.website, company.email)].some((key) => leadDomains.has(key))) signals.push("domain");

  const register = normalizePhoneNumber(company.phone);
  if (register && lead.phones.some((phone) => normalizePhoneNumber(phone) === register)) signals.push("phone");

  const address = (lead.address ?? "").toLowerCase();
  const street = streetName(company.address);
  if (company.zipcode && street && new RegExp(`\\b${company.zipcode}\\b`).test(address) && address.includes(street)) {
    signals.push("address");
  }
  return signals;
}

/**
 * The CVR record for the lead: at least two shared facts, at least one of them
 * not the name, and no other record that fits as well.
 */
export function pickCvrMatch(
  lead: CvrLeadInput,
  candidates: LookupCompany[],
): { company: LookupCompany; signals: MatchSignal[] } | "ambiguous" | null {
  const fits = candidates
    .map((company) => ({ company, signals: matchSignals(lead, company) }))
    .filter(({ signals }) => signals.length >= 2 && signals.some((s) => s !== "name"))
    .sort((a, b) => b.signals.length - a.signals.length);
  if (fits.length === 0) return null;
  if (fits.length > 1 && fits[1].signals.length === fits[0].signals.length && fits[1].company.cvr !== fits[0].company.cvr) {
    return "ambiguous";
  }
  return fits[0];
}

/** Compares the register's number with the numbers on the company's website. */
export function checkPhone(registerPhone: string | null, websitePhones: string[]): PhoneCheck {
  const register = normalizePhoneNumber(registerPhone);
  const website = [...new Set(websitePhones.map((p) => normalizePhoneNumber(p)).filter((p): p is string => !!p))];
  if (register && website.includes(register)) return { status: "confirmed", number: register };
  if (register && website.length > 0) return { status: "conflict", register, website };
  if (register) return { status: "register_only", number: register };
  return website.length > 0 ? { status: "website_only" } : { status: "none" };
}

const COMPANY_OWNER = /\b(aps|a\/s|i\/s|ivs|k\/s|p\/s|amba|holding|fond|ltd|gmbh|ab|as)\b/i;

/**
 * Version of the matching. A "no_match" or "ambiguous" from an older version
 * was decided on search hits alone, which have no phone or website, so it is
 * looked up again.
 */
export const CVR_MATCHER = 2;

/**
 * Whether a lead should be looked up. A lookup that failed ("unavailable") is
 * only tried again when asked to, so the same failing leads can't fill every
 * run of a search.
 */
export function needsCvrLookup(cvr: unknown, retryFailed = false): boolean {
  if (!cvr || typeof cvr !== "object") return true;
  const { status, matcher } = cvr as { status?: string; matcher?: number };
  if (status === "unavailable") return retryFailed;
  return (status === "no_match" || status === "ambiguous") && matcher !== CVR_MATCHER;
}

/** Companies whose name fits are looked up in full; at most this many per lead. */
export const MAX_DETAIL_LOOKUPS = 2;

/** Website CVR + name search + full records: the most lookups one lead can use. */
export const MAX_LOOKUPS_PER_LEAD = 1 + 1 + MAX_DETAIL_LOOKUPS;

/** These mean "try again later", not "this lead has no CVR". */
const RETRY_LATER = new Set<UnavailableReason>(["not_configured", "key_rejected", "quota_exceeded", "rate_limited", "budget_denied"]);

function ownersOf(company: LookupCompany): CvrOwner[] {
  return (company.people?.owners ?? []).map((owner) => ({
    name: owner.name,
    share: owner.share,
    share_is_minimum: owner.share_is_minimum,
    is_company: COMPANY_OWNER.test(owner.name),
  }));
}

/**
 * Searches CVR by the lead's name, then fetches the full record of the
 * companies whose name fits: a search hit has only CVR, name, address, status
 * and industry, so the phone and website can only be compared on the full
 * record. A record is kept only when it matches. A CVR number printed on the
 * website is tried first. Uses at most MAX_LOOKUPS_PER_LEAD lookups.
 */
export async function enrichWithCvr(lead: CvrLeadInput, deps: LeadLookupDeps): Promise<CvrEnrichment> {
  // The number the website gives is the strongest lead, but a site can also
  // name a sister company or its web agency, so the record must still share
  // at least one other fact with the lead. One lookup.
  const siteCvr = lead.site_cvrs?.find((cvr) => /^\d{8}$/.test(cvr));
  if (siteCvr) {
    const exact = await lookupLeadCompanyByCvr(siteCvr, deps);
    if (exact.status === "unavailable" && RETRY_LATER.has(exact.reason)) return exact;
    const record = exact.status === "ok" ? exact.results.find((c) => c.cvr === siteCvr) : undefined;
    const signals = record ? matchSignals(lead, record) : [];
    if (record && signals.length > 0 && exact.status === "ok") {
      return matched(lead, record, ["website_cvr", ...signals], true, exact.fetched_at);
    }
  }

  const search = await searchLeadCompaniesByName(lead.company_name, deps);
  if (search.status !== "ok") return search;

  const full = new Map<string, LookupCompany>();
  let fetchedAt = search.fetched_at;
  const fetchFull = async (cvr: string): Promise<CvrEnrichment | null> => {
    const exact = await lookupLeadCompanyByCvr(cvr, deps);
    if (exact.status === "ok" && exact.results[0]) {
      full.set(cvr, exact.results[0]);
      fetchedAt = exact.fetched_at;
    } else if (exact.status === "unavailable" && RETRY_LATER.has(exact.reason)) {
      return exact;
    }
    return null;
  };

  const sameName = search.results.filter((c) => matchSignals(lead, c).includes("name")).slice(0, MAX_DETAIL_LOOKUPS);
  for (const company of sameName) {
    const stop = await fetchFull(company.cvr);
    if (stop) return stop;
  }

  const match = pickCvrMatch(lead, search.results.map((c) => full.get(c.cvr) ?? c));
  if (match === null || match === "ambiguous") {
    return { status: match === null ? "no_match" : "ambiguous", fetched_at: fetchedAt, source: search.source ?? "cvrlookup.dk", matcher: CVR_MATCHER };
  }
  if (!full.has(match.company.cvr)) {
    const stop = await fetchFull(match.company.cvr);
    if (stop) return stop;
  }

  const record = full.get(match.company.cvr);
  return matched(lead, record ?? match.company, match.signals, !!record, fetchedAt);
}

function matched(
  lead: CvrLeadInput,
  company: LookupCompany,
  signals: MatchSignal[],
  fullRecord: boolean,
  fetchedAt: string,
): CvrEnrichment {
  return {
    status: "matched",
    cvr: company.cvr,
    name: company.name,
    matched_on: signals,
    advertising_protected: company.advertising_protected,
    company_status: company.status,
    phone: checkPhone(company.phone, lead.phones),
    owners: fullRecord ? ownersOf(company) : [],
    owners_unknown: !fullRecord,
    industry: company.industry ?? null,
    town: [company.zipcode, company.city].filter(Boolean).join(" ") || null,
    fetched_at: fetchedAt,
    source: company.source === "cvrbase" ? "cvrbase.dk" : "cvrlookup.dk",
  };
}

/**
 * Spaces out requests: at most `perMinute` in any minute of this run, and an
 * approximate shared count across runs (the cache is not atomic): the send
 * times of the last 60 seconds, so the window slides. Counting clock minutes let 12 requests
 * at the end of one minute and 12 at the start of the next go out within
 * seconds, and cvrlookup.dk answered RATE_LIMIT_EXCEEDED (2026-12-10).
 * Returns false when the next free slot is after the deadline.
 */
export function createPacer(opts: {
  perMinute: number;
  deadline: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  shared?: { get(key: string): Promise<unknown>; set(key: string, value: unknown, ttlSeconds: number): Promise<void> };
}): () => Promise<boolean> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const sent: number[] = [];

  return async () => {
    for (;;) {
      const t = now();
      while (sent.length && t - sent[0] >= 60_000) sent.shift();
      let wait = sent.length >= opts.perMinute ? sent[0] + 60_000 - t : 0;

      if (wait === 0 && opts.shared) {
        const stored = await opts.shared.get("lead-cvr-sent");
        const recent = (Array.isArray(stored) ? stored : [])
          .filter((s): s is number => typeof s === "number" && t - s < 60_000 && s <= t)
          .sort((x, y) => x - y);
        if (recent.length >= opts.perMinute) wait = recent[recent.length - opts.perMinute] + 60_000 - t;
        else await opts.shared.set("lead-cvr-sent", [...recent, t], 120);
      }
      if (wait === 0) {
        sent.push(t);
        return true;
      }
      if (t + wait > opts.deadline) return false;
      await sleep(wait);
    }
  };
}

// ── Verdict ─────────────────────────────────────────────────────────────

export type CvrVerdict =
  | { status: "verified" }
  | { status: "unconfirmed"; reason: "no_match" | "ambiguous" | "other_town" | "industry_unclear" | "protection_unknown" }
  | { status: "rejected"; reason: "advertising_protected" | "inactive" | "other_industry" };

export interface VerdictSearch {
  /** The search and its AI variants. */
  terms: string[];
  city?: string;
  /**
   * False when only the user's own words are known (a lookup started later
   * from the page): then a different industry is not enough to reject.
   */
  allVariants: boolean;
}

/**
 * Whether the register confirms a lead for this search. Verified: an active
 * company, known not to be advertising protected, in the searched town, whose
 * industry fits. Rejected: it must not or cannot be contacted for this search.
 * Unconfirmed: the register could not tell, so a person should look. A town
 * nearby ("Viby J" for "Aarhus") is unconfirmed, never rejected. Null while
 * the register has not answered.
 */
export function cvrVerdict(cvr: CvrEnrichment, search: VerdictSearch): CvrVerdict | null {
  if (cvr.status === "unavailable") return null;
  if (cvr.status !== "matched") return { status: "unconfirmed", reason: cvr.status };
  if (cvr.company_status !== "ACTIVE") return { status: "rejected", reason: "inactive" };
  if (cvr.advertising_protected === true) return { status: "rejected", reason: "advertising_protected" };
  // Unknown protection is never verified (it may be protected), but a person can check it.
  if (cvr.advertising_protected !== false) return { status: "unconfirmed", reason: "protection_unknown" };
  const fits = industryFits(cvr.industry, search.terms, search.city);
  if (fits === false) {
    return search.allVariants ? { status: "rejected", reason: "other_industry" } : { status: "unconfirmed", reason: "industry_unclear" };
  }
  if (search.city && locationMatch(cvr.town, search.city) === "mismatch") return { status: "unconfirmed", reason: "other_town" };
  return { status: "verified" };
}

