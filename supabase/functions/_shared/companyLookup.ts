/**
 * Central company lookup. Every module that needs Danish company data should
 * use this (edge functions import it, the frontend goes through `cvr-search`)
 * instead of calling a registry API itself.
 *
 * Sources, in order:
 *  1. The register: full CVR data + name search. cvrbase.dk when
 *                   CVRBASE_API_KEY is set, otherwise cvrlookup.dk
 *                   (CVRLOOKUP_API_KEY). Only one of them is ever asked.
 *                   cvrbase.dk forbids reselling its data as a dataset.
 *  2. cvrapi.dk     exact CVR numbers only: 50 free lookups/day per IP, and a
 *                   name search returns a single guess. Optional CVRAPI_TOKEN.
 *                   The terms forbid working around the quota, so we stop
 *                   calling it once it is used up.
 *  3. GLEIF         open LEI data, no key. Only covers companies with an LEI
 *                   and has no contact details, so a miss here never means
 *                   "does not exist" and its name results are `partial`.
 *
 * Pure module (no Deno or URL imports), so vitest can run it.
 */

export type CompanyStatus = "ACTIVE" | "DISSOLVED" | "BANKRUPTCY" | "RECONSTRUCTION" | "UNKNOWN";
export type LookupSource = "cvrbase" | "cvrlookup" | "cvrapi" | "gleif";

export interface CompanyPerson {
  /** A person, or a company that owns this one. */
  name: string;
  /** As written by the source, e.g. "Reel ejer" or "Direktør". Never derived. */
  role: string | null;
}

export interface CompanyOwner extends CompanyPerson {
  /**
   * Registered interval ("50-66,66%"). Without one, only the lower bound is
   * known, so `share_is_minimum` is set. Never show that as an exact share.
   */
  share: string | null;
  share_is_minimum: boolean;
}

/**
 * Personal data: show it, but don't save it on customers or use it for
 * marketing. Only what is shown is kept (no addresses or person ids), because
 * lookups are cached.
 */
export interface CompanyPeople {
  owners: CompanyOwner[];
  management: CompanyPerson[];
  signature_rule: string | null;
}

export interface LookupCompany {
  name: string;
  cvr: string;
  /** Street and number only; zipcode and city are separate. */
  address: string | null;
  zipcode: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  industry: string | null;
  industrycode: string | null;
  employees: string | null;
  companyform: string | null;
  status: CompanyStatus;
  /** ISO date (YYYY-MM-DD). */
  startdate: string | null;
  /** "Reklamebeskyttet": must not be used for marketing. Null = not known. */
  advertising_protected: boolean | null;
  /** Only from exact lookups, and only when the source has the data. */
  people?: CompanyPeople;
  source: LookupSource;
}

export interface LookupResult {
  results: LookupCompany[];
  total: number;
  query: string;
  /** The source does not cover every company. */
  partial: boolean;
}

/** Key/value store shared between requests. Must never throw. */
export interface LookupCache {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
}

export interface LookupDeps {
  fetch: typeof fetch;
  env: (name: string) => string | undefined;
  cache: LookupCache;
  now?: () => number;
}

/** No source could give a reliable answer. Never means "not found". */
export class LookupUnavailableError extends Error {
  constructor() {
    super("No company data source is available");
    this.name = "LookupUnavailableError";
  }
}

export type UnavailableReason =
  | "not_configured"
  | "rate_limited"
  | "quota_exceeded"
  | "key_rejected"
  | "budget_denied"
  | "error";

class SourceError extends Error {
  /** When pauseSeconds is set, the source is left alone for that long. */
  readonly pauseSeconds: number;
  readonly reason: UnavailableReason;
  // Plain fields, not parameter properties: Node runs this file with type stripping only.
  constructor(message: string, pauseSeconds = 0, reason: UnavailableReason = "error") {
    super(message);
    this.pauseSeconds = pauseSeconds;
    this.reason = reason;
  }
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const TTL = { company: 24 * HOUR, search: 6 * HOUR, notFound: HOUR, partial: 10 * MINUTE };
const ATTEMPT_TIMEOUT_MS = 4_000;
const TOTAL_TIMEOUT_MS = 10_000;
const MAX_RESULTS = 8;

const CVRAPI_USER_AGENT = "AI Agency Danmark - CVR Lookup - Cimraan - kontakt@aiagency.dk";

/** "DK 12 34 56 78", "dk12345678" and "12345678" → "12345678"; otherwise null. */
export function normalizeCvr(input: string): string | null {
  const compact = input.replace(/[\s.-]/g, "").toUpperCase().replace(/^DK/, "");
  return /^\d{8}$/.test(compact) ? compact : null;
}

/** Digits (optionally DK-prefixed) that cannot be a CVR number. */
export function isMalformedCvr(input: string): boolean {
  return /^(DK)?[\d\s.-]+$/i.test(input.trim()) && normalizeCvr(input) === null;
}

// ── Helpers ─────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;

function obj(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(obj) : [];
}

function text(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

interface Context {
  deps: LookupDeps;
  now: () => number;
  deadline: number;
}

/** One GET with a timeout, and one retry for network errors and 5xx. */
async function request(ctx: Context, url: string, headers: Record<string, string>): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const remaining = ctx.deadline - ctx.now();
    if (remaining <= 0) throw new SourceError("deadline exceeded");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(ATTEMPT_TIMEOUT_MS, remaining));
    try {
      const res = await ctx.deps.fetch(url, {
        headers: { Accept: "application/json", ...headers },
        signal: controller.signal,
      });
      // Read the body inside the timeout: a source can also stall mid-response.
      const body = await res.text();
      if (res.status < 500 || attempt > 0) {
        return new Response(body || null, { status: res.status, headers: res.headers });
      }
    } catch (err) {
      // A source that just timed out is slow; retrying would use up the
      // time the next source needs.
      if (controller.signal.aborted) throw new SourceError("timeout");
      if (attempt > 0) throw new SourceError(err instanceof Error ? err.message : "network error");
    } finally {
      clearTimeout(timer);
    }
  }
}

async function readJson(res: Response): Promise<Json> {
  try {
    return obj(await res.json());
  } catch {
    return {};
  }
}

// ── cvrlookup.dk ────────────────────────────────────────────────────────

const STATUSES: CompanyStatus[] = ["ACTIVE", "DISSOLVED", "BANKRUPTCY", "RECONSTRUCTION", "UNKNOWN"];

function fromCvrlookup(raw: Json): LookupCompany | null {
  const name = text(raw.companyName);
  const cvr = normalizeCvr(text(raw.cvr) ?? "");
  if (!name || !cvr) return null;

  const address = obj(raw.address);
  // contact.mandatoryEmail is the address authorities use, not a public
  // contact address, so it is deliberately never used.
  const contact = obj(raw.contact);
  const industry = obj(raw.industry);
  const employees = obj(raw.employeeInfo);
  const form = obj(raw.companyType);
  const floor = [text(address.floor) && `${text(address.floor)}.`, text(address.door)].filter(Boolean).join(" ");
  const street = [text(address.street), text(address.houseNumber)].filter(Boolean).join(" ");
  // Search hits only have the combined address ("Street 1, 1234 City").
  const combined = text(address.fullAddress)?.replace(/,\s*\d{4}\s[^,]*$/, "") ?? null;

  return {
    name,
    cvr,
    address: street ? [street, floor].filter(Boolean).join(", ") : combined,
    zipcode: text(address.postalCode),
    city: text(address.city),
    phone: text(contact.phone),
    email: text(contact.email),
    website: text(contact.website),
    industry: text(industry.description),
    industrycode: text(industry.code),
    employees: text(employees.employees) ?? text(employees.employeeInterval),
    companyform: text(form.longDescription),
    status: STATUSES.find((s) => s === raw.status) ?? "UNKNOWN",
    startdate: text(raw.foundedDate)?.slice(0, 10) ?? null,
    advertising_protected: typeof raw.advertisingProtection === "boolean" ? raw.advertisingProtection : null,
    source: "cvrlookup",
  };
}

/** Drops entries without a name and exact repeats. */
function named<T extends CompanyPerson>(people: Array<T | null>): T[] {
  const found = people.filter((person): person is T => person !== null);
  return [...new Map(found.map((person) => [JSON.stringify(person), person])).values()];
}

function peopleFromCvrlookup(raw: Json): CompanyPeople | undefined {
  const owners = named(list(raw.owners).map((owner): CompanyOwner | null => {
    const name = text(owner.name);
    if (!name) return null;
    const interval = text(obj(owner.ownershipInterval).label);
    const floor = text(owner.ownershipShare);
    return {
      name,
      role: text(owner.role),
      share: interval ?? floor,
      share_is_minimum: !interval && floor !== null && !/^100([.,]0+)?\s*%?$/.test(floor),
    };
  }));
  const management = named(list(raw.boardMembers).map((member): CompanyPerson | null => {
    const name = text(member.name);
    return name ? { name, role: text(member.title) ?? text(member.role) } : null;
  }));
  const signature_rule = text(raw.signatureRule);
  return owners.length || management.length || signature_rule ? { owners, management, signature_rule } : undefined;
}

async function cvrlookupGet(ctx: Context, path: string): Promise<Json | null> {
  const key = ctx.deps.env("CVRLOOKUP_API_KEY")!;
  const res = await request(ctx, `https://cvrlookup.dk/api/v1${path}`, { Authorization: `Bearer ${key}` });
  const body = await readJson(res);
  const code = text(obj(body.error).code);

  if (res.status === 404 && code === "COMPANY_NOT_FOUND") return null;
  if (res.status === 401 || res.status === 403) throw new SourceError(`key rejected (${code ?? res.status})`, 10 * MINUTE, "key_rejected");
  if (res.status === 429) {
    if (code === "QUOTA_EXCEEDED") throw new SourceError(code, 6 * HOUR, "quota_exceeded");
    throw new SourceError(code ?? "rate limited", MINUTE, "rate_limited");
  }
  if (!res.ok || body.success !== true) throw new SourceError(`HTTP ${res.status}`);
  return obj(body.data);
}

async function cvrlookupByCvr(ctx: Context, cvr: string): Promise<LookupCompany | null> {
  const data = await cvrlookupGet(ctx, `/company/${cvr}`);
  if (!data) return null;
  const mapped = fromCvrlookup(data);
  if (!mapped) throw new SourceError("unexpected response");
  const people = peopleFromCvrlookup(data);
  return people ? { ...mapped, people } : mapped;
}

async function cvrlookupByName(ctx: Context, query: string, limit = 20, status = "all"): Promise<LookupCompany[]> {
  const data = await cvrlookupGet(ctx, `/company/search?q=${encodeURIComponent(query)}&limit=${limit}&status=${status}`);
  return list(data?.companies).map(fromCvrlookup).filter(isCompany);
}

// ── cvrbase.dk ──────────────────────────────────────────────────────────

/** Anything not listed (e.g. under liquidation) is UNKNOWN, never ACTIVE. */
function cvrbaseStatus(value: unknown): CompanyStatus {
  const status = text(value)?.toUpperCase() ?? "";
  if (status === "NORMAL" || status === "AKTIV") return "ACTIVE";
  if (status === "UNDER_KONKURS") return "BANKRUPTCY";
  if (status === "UNDER_REKONSTRUKTION") return "RECONSTRUCTION";
  if (/^(OPHOERT|OPLØST|TVANGSOPLØST|SLETTET)/.test(status)) return "DISSOLVED";
  return "UNKNOWN";
}

/** Without this list, a search only returns active companies. */
const CVRBASE_ALL_STATUSES = [
  "NORMAL", "AKTIV", "UNDER_KONKURS", "UNDER_REKONSTRUKTION", "UNDER_FRIVILLIG_LIKVIDATION", "UNDER_TVANGSOPLØSNING",
  "OPHOERT", "TVANGSOPLØST", "OPLØST_EFTER_KONKURS", "OPLØST_EFTER_FRIVILLIG_LIKVIDATION", "OPLØST_EFTER_ERKLÆRING",
  "OPLØST_EFTER_FUSION", "OPLØST_EFTER_SPALTNING",
].join(",");

/** "ANTAL_200_499" → "200-499", "ANTAL_1000_PLUS" → "1000+". */
function cvrbaseInterval(value: unknown): string | null {
  return text(value)?.replace(/^ANTAL_/, "").replace(/_PLUS$/, "+").replace("_", "-") ?? null;
}

function fromCvrbase(raw: Json): LookupCompany | null {
  const name = text(raw.name);
  const cvr = normalizeCvr(text(raw.cvrNumber) ?? "");
  if (!name || !cvr) return null;
  const floor = [text(raw.addressFloor) && `${text(raw.addressFloor)}.`, text(raw.addressDoor)].filter(Boolean).join(" ");
  const street = [text(raw.addressStreet), text(raw.addressHouseNumber)].filter(Boolean).join(" ");
  return {
    name,
    cvr,
    address: street ? [street, floor].filter(Boolean).join(", ") : null,
    zipcode: text(raw.addressZipcode),
    city: text(raw.addressCity),
    phone: text(raw.phone),
    email: text(raw.email),
    website: text(raw.website),
    industry: text(raw.industryText),
    industrycode: text(raw.industryCode),
    employees: text(raw.employeeCountExact) ?? cvrbaseInterval(raw.employeeCountInterval),
    companyform: text(raw.companyFormLabel),
    status: cvrbaseStatus(raw.status),
    startdate: text(raw.foundingDate)?.slice(0, 10) ?? null,
    advertising_protected: typeof raw.adProtected === "boolean" ? raw.adProtected : null,
    source: "cvrbase",
  };
}

/** Search hits use other field names, and also hold people's names: never copy those. */
function fromCvrbaseHit(raw: Json): LookupCompany | null {
  const name = text(raw.name);
  const cvr = normalizeCvr(text(raw.cvr_number) ?? "");
  if (!name || !cvr) return null;
  return {
    name,
    cvr,
    address: text(raw.address)?.replace(/,\s*\d{4}\s[^,]*$/, "") ?? null,
    zipcode: text(raw.zipcode),
    city: text(raw.city),
    phone: text(raw.phone),
    email: text(raw.email),
    website: text(raw.website),
    industry: text(raw.industry_description),
    industrycode: text(raw.industry_code),
    employees: text(raw.employee_count) ?? cvrbaseInterval(raw.employee_interval),
    companyform: text(raw.company_form_description),
    status: cvrbaseStatus(raw.status),
    startdate: typeof raw.founding_date === "number" ? new Date(raw.founding_date * 1000).toISOString().slice(0, 10) : null,
    // Only the full record is trusted for this.
    advertising_protected: null,
    source: "cvrbase",
  };
}

/** The API's role codes for owners, as the register names them. */
function cvrbaseOwnerRole(participant: Json): string | null {
  const role = text(participant.role)?.toLowerCase();
  const description = text(participant.roleDescription);
  if (role === "fully_responsible_participant") return "Fuldt ansvarlig deltager";
  // "owner" is documented as "Legale ejere". Any other description (such as
  // "Reel ejer") is kept, so it is never taken for a legal owner.
  if (role === "owner") return !description || /^(owner|legale? ejere?)$/i.test(description) ? "Ejer" : description;
  return role === "ejerregister" ? description ?? "Ejerregister" : null;
}

function peopleFromCvrbase(raw: Json, now: number): CompanyPeople | undefined {
  const current = list(raw.participants).filter((p) => {
    const end = text(p.validTo);
    return !end || Date.parse(end) > now;
  });
  const owners = named(current.map((p): CompanyOwner | null => {
    const name = text(p.name);
    const role = cvrbaseOwnerRole(p);
    if (!name || !role) return null;
    const share = text(p.ownershipShareText)?.replace(/\s*%$/, "").replace(/\./g, ",") ?? null;
    return {
      name,
      role,
      share: share && `${share}%`,
      share_is_minimum: share !== null && !share.includes("-") && !/^100(,0+)?$/.test(share),
    };
  }));
  const management = named(current.map((p): CompanyPerson | null => {
    const name = text(p.name);
    const isManagement = /^(director|board|direktion|bestyrelse)$/i.test(text(p.role) ?? "");
    return name && isManagement ? { name, role: text(p.roleDescription) } : null;
  }));
  return owners.length || management.length ? { owners, management, signature_rule: null } : undefined;
}

/** Null when the company does not exist. */
async function cvrbaseGet(ctx: Context, path: string): Promise<Json | null> {
  const key = ctx.deps.env("CVRBASE_API_KEY")!;
  const res = await request(ctx, `https://app.cvrbase.dk/api/v1${path}`, { "x-api-key": key });
  const body = await readJson(res);
  // A wrong address also gives 404, but as a web page without `error`.
  if (res.status === 404 && text(body.error)) return null;
  if (res.status === 401 || res.status === 403) throw new SourceError(`key rejected (${res.status})`, 10 * MINUTE, "key_rejected");
  if (res.status === 429) {
    // Rate limits say when to try again; a used-up monthly quota does not.
    const retryAfter = Number(res.headers.get("retry-after"));
    if (retryAfter > 0 && retryAfter <= HOUR) throw new SourceError("rate limited", Math.max(retryAfter, MINUTE), "rate_limited");
    throw new SourceError("quota exceeded", 6 * HOUR, "quota_exceeded");
  }
  if (!res.ok) throw new SourceError(`HTTP ${res.status}`);
  return body;
}

async function cvrbaseByCvr(ctx: Context, cvr: string): Promise<LookupCompany | null> {
  const data = await cvrbaseGet(ctx, `/companies/${cvr}`);
  if (!data) return null;
  const mapped = fromCvrbase(obj(data.company));
  if (!mapped) throw new SourceError("unexpected response");
  const people = peopleFromCvrbase(data, ctx.now());
  return people ? { ...mapped, people } : mapped;
}

async function cvrbaseByName(ctx: Context, query: string, limit = 20, status = "all"): Promise<LookupCompany[]> {
  const statuses = status === "active" ? "NORMAL,AKTIV" : CVRBASE_ALL_STATUSES;
  // suggest=true matches name, CVR number and industry, not people's names.
  const data = await cvrbaseGet(
    ctx,
    `/companies/search?query=${encodeURIComponent(query)}&suggest=true&perPage=${limit}&status=${encodeURIComponent(statuses)}`,
  );
  if (!Array.isArray(data?.hits)) throw new SourceError("unexpected response");
  return list(data.hits).map(fromCvrbaseHit).filter(isCompany);
}

// ── The register in use ─────────────────────────────────────────────────

/** Shown with lead data, so it is clear where it came from. */
export type RegisterSource = "cvrbase.dk" | "cvrlookup.dk";

interface Register {
  id: "cvrbase" | "cvrlookup";
  source: RegisterSource;
  byCvr: (ctx: Context, cvr: string) => Promise<LookupCompany | null>;
  byName: (ctx: Context, query: string, limit?: number, status?: string) => Promise<LookupCompany[]>;
}

function registerFor(env: LookupDeps["env"]): Register | null {
  if (env("CVRBASE_API_KEY")) return { id: "cvrbase", source: "cvrbase.dk", byCvr: cvrbaseByCvr, byName: cvrbaseByName };
  if (env("CVRLOOKUP_API_KEY")) return { id: "cvrlookup", source: "cvrlookup.dk", byCvr: cvrlookupByCvr, byName: cvrlookupByName };
  return null;
}

/** Whether leads can be looked up in the CVR register at all. */
export function hasCvrRegister(env: LookupDeps["env"]): boolean {
  return registerFor(env) !== null;
}

// ── cvrapi.dk ───────────────────────────────────────────────────────────

/** "28/11 - 1931" → "1931-11-28" */
function cvrapiDate(value: unknown): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\s*-\s*(\d{4})$/.exec(text(value) ?? "");
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}

async function cvrapiByCvr(ctx: Context, cvr: string): Promise<LookupCompany | null> {
  const url = new URL("https://cvrapi.dk/api");
  url.searchParams.set("vat", cvr);
  url.searchParams.set("country", "dk");
  url.searchParams.set("version", "6");
  const token = ctx.deps.env("CVRAPI_TOKEN");
  if (token) url.searchParams.set("token", token);

  const res = await request(ctx, url.toString(), { "User-Agent": CVRAPI_USER_AGENT });
  const raw = await readJson(res);
  const error = text(raw.error);

  if (error === "NOT_FOUND" || error === "INVALID_VAT") return null;
  if (error === "QUOTA_EXCEEDED" || error === "BANNED" || res.status === 429) {
    throw new SourceError(error ?? "rate limited", 6 * HOUR);
  }
  if (error || !res.ok) throw new SourceError(error ?? `HTTP ${res.status}`);

  const name = text(raw.name);
  const vat = normalizeCvr(text(raw.vat) ?? "");
  if (!name || !vat) throw new SourceError("unexpected response");
  return {
    name,
    cvr: vat,
    address: text(raw.address),
    zipcode: text(raw.zipcode),
    city: text(raw.city),
    phone: text(raw.phone),
    email: text(raw.email),
    website: text(raw.url) ?? text(raw.website),
    industry: text(raw.industrydesc),
    industrycode: text(raw.industrycode),
    employees: text(raw.employees),
    companyform: text(raw.companydesc),
    status: raw.creditbankrupt === true ? "BANKRUPTCY" : text(raw.enddate) ? "DISSOLVED" : "ACTIVE",
    startdate: cvrapiDate(raw.startdate),
    advertising_protected: typeof raw.protected === "boolean" ? raw.protected : null,
    source: "cvrapi",
  };
}

// ── GLEIF ───────────────────────────────────────────────────────────────

/** GLEIF's id for the Danish CVR register: registeredAs is then a CVR number. */
const GLEIF_CVR_REGISTER = "RA000170";

function fromGleif(record: Json): LookupCompany | null {
  const entity = obj(obj(record.attributes).entity);
  const name = text(obj(entity.legalName).name);
  const cvr = normalizeCvr(text(entity.registeredAs) ?? "");
  if (!name || !cvr || text(obj(entity.registeredAt).id) !== GLEIF_CVR_REGISTER) return null;

  const address = obj(entity.legalAddress);
  const lines = Array.isArray(address.addressLines) ? address.addressLines.map(text).filter(Boolean) : [];
  return {
    name,
    cvr,
    address: lines.join(", ") || null,
    zipcode: text(address.postalCode),
    city: text(address.city),
    phone: null,
    email: null,
    website: null,
    industry: null,
    industrycode: null,
    employees: null,
    companyform: null,
    // GLEIF's "INACTIVE" covers several CVR statuses, so don't guess which.
    status: entity.status === "ACTIVE" ? "ACTIVE" : "UNKNOWN",
    startdate: text(entity.creationDate)?.slice(0, 10) ?? null,
    advertising_protected: null,
    source: "gleif",
  };
}

async function gleifGet(ctx: Context, path: string, params: Record<string, string>): Promise<Json[]> {
  const url = new URL(`https://api.gleif.org/api/v1/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const res = await request(ctx, url.toString(), {});
  if (res.status === 429) throw new SourceError("rate limited", MINUTE);
  if (!res.ok) throw new SourceError(`HTTP ${res.status}`);
  return list((await readJson(res)).data);
}

function gleifRecords(ctx: Context, filter: Record<string, string>): Promise<Json[]> {
  return gleifGet(ctx, "lei-records", {
    "filter[entity.legalAddress.country]": "DK",
    "page[size]": "20",
    ...filter,
  });
}

function isCompany(company: LookupCompany | null): company is LookupCompany {
  return company !== null;
}

async function gleifByCvr(ctx: Context, cvr: string): Promise<LookupCompany | null> {
  const records = await gleifRecords(ctx, { "filter[entity.registeredAs]": cvr });
  return records.map(fromGleif).filter(isCompany).find((c) => c.cvr === cvr) ?? null;
}

async function gleifByName(ctx: Context, query: string): Promise<LookupCompany[]> {
  // The record filter only matches whole words; autocompletion matches
  // prefixes but worldwide and without details. Together they cover both.
  const prefixMatches = async () => {
    const hits = await gleifGet(ctx, "autocompletions", { field: "fulltext", q: query });
    const leis = hits
      .map((hit) => text(obj(obj(obj(hit.relationships)["lei-records"]).data).id))
      .filter((lei): lei is string => lei !== null);
    return leis.length ? gleifRecords(ctx, { "filter[lei]": leis.join(",") }) : [];
  };
  const [words, prefixes] = await Promise.allSettled([
    gleifRecords(ctx, { "filter[entity.legalName]": query }),
    prefixMatches(),
  ]);
  if (words.status === "rejected" && prefixes.status === "rejected") throw words.reason;
  return [words, prefixes]
    .flatMap((part) => (part.status === "fulfilled" ? part.value : []))
    .map(fromGleif)
    .filter(isCompany);
}

// ── Ranking ─────────────────────────────────────────────────────────────

function comparable(name: string): string {
  return name
    .toLocaleLowerCase("da")
    .replace(/(^|\s)(a\/s|aps|i\/s|k\/s|p\/s|ivs|amba|a\.m\.b\.a\.)(?=\s|$)/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Exact names first, then active companies, then names that start with the query. */
export function rankCompanies(companies: LookupCompany[], query: string): LookupCompany[] {
  const full = query.trim().toLocaleLowerCase("da");
  const wanted = comparable(query);
  const score = (company: LookupCompany) => {
    const name = comparable(company.name);
    return (company.name.toLocaleLowerCase("da") === full ? 16 : 0) +
      (name === wanted ? 8 : 0) +
      (company.status === "ACTIVE" ? 4 : 0) +
      (name.startsWith(wanted) ? 2 : 0) +
      (name.includes(wanted) ? 1 : 0);
  };
  const unique = [...new Map(companies.map((company) => [company.cvr, company])).values()];
  // Array.sort is stable, so equal scores keep the source's own relevance order.
  return unique.sort((a, b) => score(b) - score(a));
}

// ── Public API ──────────────────────────────────────────────────────────

/** Runs one source unless it is paused. Returns undefined when it cannot answer. */
async function ask<T>(ctx: Context, source: LookupSource, run: () => Promise<T>): Promise<T | undefined> {
  const pauseKey = `pause:${source}`;
  if (await ctx.deps.cache.get(pauseKey)) return undefined;
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof SourceError)) throw err;
    // Never log the query or the URL (it may hold the token).
    console.warn(`company-lookup: ${source} unavailable: ${err.message}`);
    if (err.pauseSeconds > 0) await ctx.deps.cache.set(pauseKey, err.reason, err.pauseSeconds);
    return undefined;
  }
}

function createContext(deps: LookupDeps): Context {
  const now = deps.now ?? Date.now;
  return { deps, now, deadline: now() + TOTAL_TIMEOUT_MS };
}

function toResult(results: LookupCompany[], query: string, partial: boolean): LookupResult {
  return { results, total: results.length, query, partial };
}

/**
 * Exact lookup: zero or one result, always with the requested CVR number.
 * @throws LookupUnavailableError when no source could answer.
 */
export async function lookupCompanyByCvr(cvr: string, deps: LookupDeps): Promise<LookupResult> {
  const cacheKey = `cvr:${cvr}`;
  const cached = await deps.cache.get(cacheKey);
  if (cached) return cached as LookupResult;
  const ctx = createContext(deps);

  let company: LookupCompany | null | undefined;
  const register = registerFor(deps.env);
  if (register) company = await ask(ctx, register.id, () => register.byCvr(ctx, cvr));
  if (company === undefined) company = await ask(ctx, "cvrapi", () => cvrapiByCvr(ctx, cvr));
  // A GLEIF miss proves nothing, so only a hit counts as an answer.
  const partial = company === undefined;
  if (company === undefined) company = (await ask(ctx, "gleif", () => gleifByCvr(ctx, cvr))) ?? undefined;
  if (company === undefined || (company && company.cvr !== cvr)) throw new LookupUnavailableError();

  const result = toResult(company ? [company] : [], cvr, partial);
  await deps.cache.set(cacheKey, result, partial ? TTL.partial : company ? TTL.company : TTL.notFound);
  return result;
}

/**
 * Ranked name search for autocomplete. Hits are for choosing a company; use
 * lookupCompanyByCvr for contact details.
 * @throws LookupUnavailableError when no source could answer.
 */
export async function searchCompaniesByName(name: string, deps: LookupDeps): Promise<LookupResult> {
  const query = name.trim().replace(/\s+/g, " ");
  const cacheKey = `name:${query.toLocaleLowerCase("da")}`;
  const cached = await deps.cache.get(cacheKey);
  if (cached) return cached as LookupResult;
  const ctx = createContext(deps);

  let found: LookupCompany[] | undefined;
  const register = registerFor(deps.env);
  if (register) found = await ask(ctx, register.id, () => register.byName(ctx, query));
  const partial = found === undefined;
  if (found === undefined) {
    found = await ask(ctx, "gleif", () => gleifByName(ctx, query));
    if (!found?.length) throw new LookupUnavailableError();
  }

  const result = toResult(rankCompanies(found, query).slice(0, MAX_RESULTS), query, partial);
  await deps.cache.set(cacheKey, result, partial ? TTL.partial : found.length ? TTL.search : TTL.notFound);
  return result;
}

// ── Lead research ───────────────────────────────────────────────────────

export type LeadLookupResult =
  /** fetched_at: when the register answered (ISO). A cached answer keeps its original time and source. */
  | { status: "ok"; results: LookupCompany[]; fetched_at: string; source?: RegisterSource }
  | { status: "unavailable"; reason: UnavailableReason };

export interface LeadLookupDeps extends LookupDeps {
  /**
   * Reserves budget for one lookup, per tenant and for leads as a whole. Must
   * be atomic. Called once per lookup that isn't cached; nothing is sent when
   * it returns false or throws. Keep leads well below the plan's limits: a 429
   * pauses the register for autofill too.
   */
  reserve: () => Promise<boolean>;
}

/**
 * Only the register: cvrapi.dk's terms don't allow this use, and GLEIF doesn't
 * cover most companies. It has its own cache keys, because a cached "not found"
 * in the normal lookup may come from another source.
 */
async function leadLookup(
  cacheKey: string,
  ttl: (results: LookupCompany[]) => number,
  run: (ctx: Context, register: Register) => Promise<LookupCompany[]>,
  deps: LeadLookupDeps,
): Promise<LeadLookupResult> {
  const register = registerFor(deps.env);
  if (!register) return { status: "unavailable", reason: "not_configured" };
  const cached = await deps.cache.get(cacheKey);
  if (cached) return { status: "ok", ...(cached as { results: LookupCompany[]; fetched_at: string; source?: RegisterSource }) };

  const paused = await deps.cache.get(`pause:${register.id}`);
  // Older pause markers are `true` and don't say why.
  if (paused) return { status: "unavailable", reason: typeof paused === "string" ? paused as UnavailableReason : "error" };

  let reserved = false;
  try {
    reserved = await deps.reserve();
  } catch {
    console.warn("company-lookup: lead budget could not be reserved");
  }
  if (!reserved) return { status: "unavailable", reason: "budget_denied" };

  try {
    const ctx = createContext(deps);
    const results = await run(ctx, register);
    const answer = { results, fetched_at: new Date(ctx.now()).toISOString(), source: register.source };
    await deps.cache.set(cacheKey, answer, ttl(results));
    return { status: "ok", ...answer };
  } catch (err) {
    if (!(err instanceof SourceError)) throw err;
    console.warn(`company-lookup: ${register.id} unavailable for leads: ${err.message}`);
    if (err.pauseSeconds > 0) await deps.cache.set(`pause:${register.id}`, err.reason, err.pauseSeconds);
    return { status: "unavailable", reason: err.reason };
  }
}

/** Owner roles that may be used on leads. Add a role only when the source documents it. */
const LEAD_OWNER_ROLES = new Set(["ejer"]);

/**
 * Runs before anything is cached. Beneficial owners ("Reel ejer") and unclear
 * roles are left out. So are management (its title and register role are not
 * kept apart) and the signature rule (free text that can hold names).
 */
function forLeads({ people, ...company }: LookupCompany): LookupCompany {
  const owners = (people?.owners ?? []).filter((owner) =>
    LEAD_OWNER_ROLES.has(owner.role?.trim().toLowerCase() ?? "")
  );
  return owners.length ? { ...company, people: { owners, management: [], signature_rule: null } } : company;
}

/**
 * Exact lookup for lead research. "ok" without results means the CVR number
 * does not exist. advertising_protected is null when unknown: treat that as
 * blocked. `people` is personal data and only holds ordinary owners. Someone
 * who is missing from it may have been left out, so never read that as a
 * role that has ended.
 */
export async function lookupLeadCompanyByCvr(cvr: string, deps: LeadLookupDeps): Promise<LeadLookupResult> {
  return await leadLookup(
    `lead-cvr:${cvr}`,
    (results) => (results.length ? TTL.company : TTL.notFound),
    async (ctx, register) => {
      const company = await register.byCvr(ctx, cvr);
      if (company && company.cvr !== cvr) throw new SourceError("unexpected company");
      return company ? [forLeads(company)] : [];
    },
    deps,
  );
}

/**
 * CVR candidates for lead research. A name is not proof of identity: confirm a
 * candidate by address or domain before using its CVR number.
 */
export async function searchLeadCompaniesByName(name: string, deps: LeadLookupDeps): Promise<LeadLookupResult> {
  const query = name.trim().replace(/\s+/g, " ");
  return await leadLookup(
    `lead-name:${query.toLocaleLowerCase("da")}`,
    (results) => (results.length ? TTL.search : TTL.notFound),
    async (ctx, register) => rankCompanies(await register.byName(ctx, query), query).slice(0, MAX_RESULTS),
    deps,
  );
}

/** Most hits one discovery search returns (the API allows 1-50). */
export const DISCOVERY_SEARCH_LIMIT = 50;

/**
 * Active companies whose name contains the term, for finding new leads (e.g.
 * "tømrer"). Hits have no contact details or advertising protection: look
 * each one up with lookupLeadCompanyByCvr before using it.
 */
export async function discoverLeadCompaniesByName(term: string, deps: LeadLookupDeps): Promise<LeadLookupResult> {
  const query = term.trim().replace(/\s+/g, " ").slice(0, 100);
  return await leadLookup(
    `lead-discover:${query.toLocaleLowerCase("da")}`,
    (results) => (results.length ? TTL.search : TTL.notFound),
    async (ctx, register) => (await register.byName(ctx, query, DISCOVERY_SEARCH_LIMIT, "active"))
      .filter((company) => company.status === "ACTIVE"),
    deps,
  );
}
