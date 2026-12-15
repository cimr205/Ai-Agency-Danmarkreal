/**
 * Lead discovery sources: why a source found nothing, and the CVR register as
 * a source of its own.
 *
 * Every source used to turn a rejected key, used-up credits, a timeout and a
 * real "no companies" into the same empty list, so a failed search could only
 * say "check your API keys". Each source now reports an outcome, and the
 * search shows the reasons.
 *
 * Pure module (no Deno or URL imports), so vitest can run it.
 */

import type { LeadLookupResult, LookupCompany, UnavailableReason } from "./companyLookup.ts";
import { industryFits, locationMatch } from "./leadDiscovery.ts";

export type SourceName = "firecrawl" | "cvr" | "apify" | "google";

export type SourceIssue =
  | "not_configured"
  | "key_rejected"
  | "no_credits"
  | "rate_limited"
  | "timeout"
  | "gone"
  | "error"
  | "no_time";

export type SourceOutcome =
  | { source: SourceName; status: "found"; count: number }
  /** The source answered, and had no companies for the search. */
  | { source: SourceName; status: "no_results" }
  | { source: SourceName; status: "failed"; issue: SourceIssue };

/** The issue an HTTP error status means. */
export function httpIssue(status: number): SourceIssue {
  if (status === 401 || status === 403) return "key_rejected";
  if (status === 402) return "no_credits";
  if (status === 429) return "rate_limited";
  if (status === 408 || status === 504) return "timeout";
  // The provider removed the endpoint (Firecrawl v1 answered 410 from 2026-12-10).
  if (status === 404 || status === 410) return "gone";
  return "error";
}

/** For a source that sends many requests: one outcome from all of them. */
export class OutcomeTally {
  private answered = 0;
  private readonly issues = new Map<SourceIssue, number>();

  constructor(private readonly source: SourceName) {}

  /** A request that got an answer, with or without companies. */
  answer(): void {
    this.answered++;
  }

  fail(issue: SourceIssue): void {
    this.issues.set(issue, (this.issues.get(issue) ?? 0) + 1);
  }

  /** Found companies win; then any answer means "no results"; else the most common issue. */
  outcome(count: number): SourceOutcome {
    if (count > 0) return { source: this.source, status: "found", count };
    if (this.answered > 0) return { source: this.source, status: "no_results" };
    let issue: SourceIssue = "error";
    let most = 0;
    for (const [candidate, n] of this.issues) {
      if (n > most) { issue = candidate; most = n; }
    }
    return { source: this.source, status: "failed", issue };
  }
}

const SOURCE_LABEL: Record<SourceName, string> = {
  firecrawl: "Firecrawl",
  cvr: "CVR",
  apify: "Apify",
  google: "Google Maps",
};

const ISSUE_LABEL: Record<SourceIssue, string> = {
  not_configured: "ikke sat op",
  key_rejected: "API-nøglen blev afvist",
  no_credits: "ingen credits tilbage",
  rate_limited: "for mange forespørgsler lige nu",
  timeout: "svarede ikke i tide",
  gone: "API-versionen findes ikke længere",
  error: "teknisk fejl",
  no_time: "sprunget over (ikke tid nok)",
};

function outcomeLabel(outcome: SourceOutcome): string {
  if (outcome.status === "found") return `${outcome.count} fundet`;
  if (outcome.status === "no_results") return "ingen virksomheder fundet";
  return ISSUE_LABEL[outcome.issue];
}

/** "Firecrawl: ingen credits tilbage · CVR: ingen virksomheder fundet · …" */
export function describeOutcomes(outcomes: SourceOutcome[]): string {
  return outcomes.map((o) => `${SOURCE_LABEL[o.source]}: ${outcomeLabel(o)}`).join(" · ");
}

/**
 * True when at least one source answered and every other one is simply not
 * set up: the search really has no companies, and that is not an error.
 */
export function onlyNoResults(outcomes: SourceOutcome[]): boolean {
  return outcomes.some((o) => o.status === "no_results") &&
    outcomes.every((o) => o.status === "no_results" || (o.status === "failed" && o.issue === "not_configured"));
}

// ── CVR as a source ──────────────────────────────────────────────────────

/** A company found in the CVR register, in the shape discovery uses. */
export interface CvrPlace {
  place_id: string;
  name: string;
  formatted_address: string;
  business_status: "OPERATIONAL";
  types: string[];
  website: string | null;
  email: string | null;
  phone: string | null;
  url: string;
  source: "cvr";
  cvr: string;
}

export interface CvrDiscoveryDeps {
  /** Active companies whose name contains the term (discoverLeadCompaniesByName). */
  search: (term: string) => Promise<LeadLookupResult>;
  /** Full record with contact details (lookupLeadCompanyByCvr). */
  lookup: (cvr: string) => Promise<LeadLookupResult>;
  shouldStop: () => Promise<boolean>;
}

export const CVR_MAX_SEARCHES = 3;
export const CVR_MAX_LOOKUPS = 12;

/** The register cannot answer at all right now: asking again is pointless. */
const CVR_STOP: ReadonlySet<UnavailableReason> = new Set([
  "not_configured", "key_rejected", "quota_exceeded", "rate_limited", "budget_denied",
]);

function cvrIssue(reason: UnavailableReason): SourceIssue {
  switch (reason) {
    case "not_configured": return "not_configured";
    case "key_rejected": return "key_rejected";
    case "quota_exceeded": return "no_credits";
    case "rate_limited": return "rate_limited";
    case "budget_denied": return "no_time";
    default: return "error";
  }
}

/**
 * Name search terms: the register only searches names, so a trade word
 * ("tømrer") works and a sentence does not.
 */
export function cvrSearchTerms(queryVariants: string[], max = CVR_MAX_SEARCHES): string[] {
  const terms: string[] = [];
  for (const variant of queryVariants) {
    const term = variant.trim().replace(/\s+/g, " ");
    if (!term || term.length > 40 || term.split(" ").length > 3) continue;
    if (!terms.some((t) => t.toLocaleLowerCase("da") === term.toLocaleLowerCase("da"))) terms.push(term);
    if (terms.length >= max) break;
  }
  return terms;
}

function inCity(company: LookupCompany, city: string | undefined): boolean {
  if (!city) return true;
  return locationMatch([company.zipcode, company.city].filter(Boolean).join(" "), city) === "match";
}

function websiteUrl(website: string | null): string | null {
  const raw = website?.trim();
  if (!raw) return null;
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function toPlace(company: LookupCompany): CvrPlace {
  const town = [company.zipcode, company.city].filter(Boolean).join(" ");
  return {
    place_id: `cvr:${company.cvr}`,
    name: company.name,
    formatted_address: [company.address, town, "Danmark"].filter(Boolean).join(", "),
    business_status: "OPERATIONAL",
    types: company.industry ? [company.industry.toLowerCase().replace(/\s+/g, "_")] : [],
    website: websiteUrl(company.website),
    email: company.email,
    phone: company.phone,
    url: `https://datacvr.virk.dk/enhed/virksomhed/${company.cvr}`,
    source: "cvr",
    cvr: company.cvr,
  };
}

/**
 * Finds active companies in the CVR register whose name holds the search
 * terms, in the requested city. A company whose registered industry does not
 * fit the search ("Tømrerkroen", a restaurant, for "tømrer") is left out
 * before any lookup. Each one left is looked up in full, and only kept when it
 * is known not to be advertising protected ("reklamebeskyttet") and has a
 * website or a phone number.
 */
export async function discoverViaCvr(
  queryVariants: string[], city: string | undefined, deps: CvrDiscoveryDeps,
  maxLookups = CVR_MAX_LOOKUPS,
): Promise<{ places: CvrPlace[]; outcome: SourceOutcome }> {
  const tally = new OutcomeTally("cvr");
  const candidates = new Map<string, LookupCompany>();
  const places: CvrPlace[] = [];
  let blocked: UnavailableReason | null = null;

  for (const term of cvrSearchTerms(queryVariants)) {
    if (await deps.shouldStop()) break;
    const found = await deps.search(term);
    if (found.status === "unavailable") {
      tally.fail(cvrIssue(found.reason));
      if (CVR_STOP.has(found.reason)) { blocked = found.reason; break; }
      continue;
    }
    tally.answer();
    for (const company of found.results) {
      if (company.status === "ACTIVE" && inCity(company, city) && !candidates.has(company.cvr) &&
        industryFits(company.industry, queryVariants, city) !== false) {
        candidates.set(company.cvr, company);
      }
    }
  }

  let lookups = 0;
  if (!blocked) {
    for (const cvr of candidates.keys()) {
      if (lookups >= maxLookups || await deps.shouldStop()) break;
      lookups++;
      const full = await deps.lookup(cvr);
      if (full.status === "unavailable") {
        tally.fail(cvrIssue(full.reason));
        if (CVR_STOP.has(full.reason)) break;
        continue;
      }
      const company = full.results[0];
      // Unknown protection counts as protected: the register forbids marketing to them.
      if (!company || company.cvr !== cvr || company.advertising_protected !== false) continue;
      if (company.status !== "ACTIVE" || !inCity(company, city)) continue;
      if (industryFits(company.industry, queryVariants, city) === false) continue;
      if (!company.website && !company.phone) continue;
      places.push(toPlace(company));
    }
  }

  return { places, outcome: tally.outcome(places.length) };
}

/** "no_email=6 off_topic=2", or "none". Logged, so codes and counts only. */
export function describeSkips(reasons: Record<string, number>): string {
  const parts = Object.entries(reasons).sort(([a], [b]) => a.localeCompare(b)).map(([reason, n]) => `${reason}=${n}`);
  return parts.length > 0 ? parts.join(" ") : "none";
}

/** A company found by any source, as far as merging needs it. */
export interface MergeablePlace {
  name: string;
  website?: string | null;
  cvr?: string;
}

function domainOf(website: string | null | undefined): string | null {
  if (!website) return null;
  try {
    return new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * The companies of two sources together, the first source's list unchanged
 * and first. A company from the second that the first already has (same
 * website domain, CVR number or name) is left out. The first list is never
 * merged within itself: search results often share a page title ("Forside").
 */
export function mergePlaces<T extends MergeablePlace>(first: T[], second: T[]): T[] {
  const keys = (place: T) => [
    domainOf(place.website) && `d:${domainOf(place.website)}`,
    place.cvr && `c:${place.cvr}`,
    place.name.trim() && `n:${place.name.trim().toLocaleLowerCase("da")}`,
  ].filter((key): key is string => !!key);
  const seen = new Set(first.flatMap(keys));
  const merged = [...first];
  for (const place of second) {
    const own = keys(place);
    if (own.some((key) => seen.has(key))) continue;
    own.forEach((key) => seen.add(key));
    merged.push(place);
  }
  return merged;
}

/**
 * What to do with a page that may be about something else. offTopic: the page
 * never mentions the search. industry: whether the company's industry in the
 * CVR register fits the search (null: not known). The register is the
 * stronger signal both ways: a fitting industry saves a page that only uses
 * other words, and a different one drops the page even when the search has
 * few variants. Without it, a page off topic is dropped only when the search
 * has enough variants, and otherwise scored down.
 */
export function topicVerdict(
  offTopic: boolean, enoughVariants: boolean, industry: boolean | null,
): { offTopic: boolean; drop: "off_topic" | "other_industry" | null } {
  if (industry === true || !offTopic) return { offTopic: false, drop: null };
  if (industry === false) return { offTopic: true, drop: "other_industry" };
  return { offTopic: true, drop: enoughVariants ? "off_topic" : null };
}
