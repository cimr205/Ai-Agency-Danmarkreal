// One resumable step of a lead mission's research. The plan comes only from
// facts the owner has confirmed; the cursor is saved after every page, so a
// restart continues where it stopped. Each paid request reserves budget
// first; when the budget says no, the step stops and says why.
import {
  type ConnectorIssue, dedupeCandidates, type Icp, type NewsItem, qualify, type Qualified, type ResearchCandidate, searchBrave, searchTed, type SiteFacts,
} from "./researchSources.ts";

export interface MissionRow {
  id: string;
  company_id: string;
  goal_type: string;
  status: string;
  target_value: number;
  progress_value: number;
  research_state: ResearchState | null;
}

export interface ResearchState {
  queries?: string[];
  queryIndex?: number;
  offset?: number;
  tedPage?: number;
  tedDone?: boolean;
  braveDone?: boolean;
  done?: boolean;
  lastIssue?: { source: string; issue: ConnectorIssue | "budget_exhausted"; at: string } | null;
  plan?: ResearchPlan;
  enrichment?: { cvrVerified: number; cvrRejected: number; cvrUnconfirmed: number; siteChecked: number; news: number; skipped: Record<string, number> };
  stats?: { seen: number; created: number; alreadyInCrm: number; notQualified: number; duplicates: number; requests: number };
  /** The strategist's validated strategy (shared/strategist.ts); its queries lead when it came from the model. */
  strategy?: { source: "model" | "fallback"; queries: string[]; reason?: string; model?: string; factsHash: string; decidedAt: string };
}

export interface ConfirmedFacts {
  industries: string[];
  services: string[];
  exclusions: string[];
  regions: string[];
  cpvCodes: string[];
}

export type CvrCheck = { verdict: "verified" | "unconfirmed" | "rejected"; reason?: string; cvr?: string; url?: string } | null;

export interface StepDeps {
  braveKey?: string;
  /** The CVR register (lead lookup with its own budget). Null answer: register unavailable. */
  verifyCvr?: (c: ResearchCandidate, site: SiteFacts | null) => Promise<CvrCheck>;
  /** The company's own website through Firecrawl. */
  readSite?: (url: string) => Promise<SiteFacts | null>;
  /** Dated news that names the company. */
  newsFor?: (name: string) => Promise<NewsItem[] | null>;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  reserveBudget: (amount: number, key: string) => Promise<boolean>;
  /** Model judgement of fit for candidates the rules found promising. Null keeps the rule result. */
  qualifier?: (c: ResearchCandidate, rule: Qualified) => Promise<Qualified | null>;
  store: (c: ResearchCandidate, score: number, reasons: string[], qualified: boolean) => Promise<{ outcome: string; progress?: number; status?: string }>;
  saveState: (s: ResearchState) => Promise<void>;
  now?: () => Date;
  deadlineMs?: number;
}

/** Cost per Brave request in DKK: $5 per 1,000 requests, rounded up. */
export const BRAVE_COST_DKK = 0.04;
/** One Firecrawl scrape (1 credit) in DKK, rounded up. */
export const FIRECRAWL_COST_DKK = 0.02;
/** Enrichment is for candidates that already match: at most this many per step. */
const MAX_ENRICH_PER_STEP = 10;

export type ResearchMethod = "ted" | "brave_web" | "cvr" | "firecrawl" | "brave_news";
export interface PlannedMethod { method: ResearchMethod; role: "discover" | "verify" | "enrich" | "signal"; why: string; available: boolean; missing?: string; costDkk: number }
export interface ResearchPlan { methods: PlannedMethod[]; order: ResearchMethod[]; basis: string[] }

const PUBLIC_BUYERS = /\b(kommune|region|offentlig|stat|styrelse|skole|hospital|forsyning|myndighed)/i;

/**
 * Which sources to use for this company's customers, in which order and why.
 * Free public sources come before paid ones; every lead is checked in the
 * CVR register; paid enrichment only touches candidates that already match.
 */
export function planResearch(f: ConfirmedFacts, avail: { brave: boolean; cvr: boolean; firecrawl: boolean }): ResearchPlan {
  const targets = [...f.industries, ...f.services].join(" ");
  const sellsToPublic = f.cpvCodes.length > 0 || PUBLIC_BUYERS.test(targets);
  const methods: PlannedMethod[] = [];
  if (sellsToPublic) {
    methods.push({ method: "ted", role: "discover", costDkk: 0, available: f.cpvCodes.length > 0, missing: f.cpvCodes.length ? undefined : "research.cpv_codes",
      why: "Kunderne køber via offentlige udbud: åbne udbud i TED er det stærkeste købssignal og gratis." });
  }
  if (f.industries.length || f.services.length) {
    methods.push({ method: "brave_web", role: "discover", costDkk: BRAVE_COST_DKK, available: avail.brave, missing: avail.brave ? undefined : "BRAVE_SEARCH_API_KEY",
      why: "Private virksomheder i målgruppen findes på deres egne hjemmesider i de valgte områder." });
  }
  methods.push({ method: "cvr", role: "verify", costDkk: 0, available: avail.cvr, missing: avail.cvr ? undefined : "CVR-register",
    why: "Hver virksomhed tjekkes i CVR: ophørte og reklamebeskyttede frasorteres, før nogen kontaktes." });
  methods.push({ method: "firecrawl", role: "enrich", costDkk: FIRECRAWL_COST_DKK, available: avail.firecrawl, missing: avail.firecrawl ? undefined : "FIRECRAWL_API_KEY",
    why: "Virksomhedens egen side giver CVR-nummer og kontaktdata, så CVR-matchet bliver sikkert." });
  methods.push({ method: "brave_news", role: "signal", costDkk: BRAVE_COST_DKK, available: avail.brave, missing: avail.brave ? undefined : "BRAVE_SEARCH_API_KEY",
    why: "Nyheder om virksomheden (vækst, ny afdeling, ansættelser) er et dateret signal om behov nu." });
  const basis = [
    f.industries.length ? `målgruppe: ${f.industries.join(", ")}` : "", f.services.length ? `ydelser: ${f.services.join(", ")}` : "",
    f.regions.length ? `områder: ${f.regions.join(", ")}` : "", f.cpvCodes.length ? `CPV: ${f.cpvCodes.join(", ")}` : "",
    f.exclusions.length ? `udelukket: ${f.exclusions.join(", ")}` : "",
  ].filter(Boolean);
  return { methods, order: methods.filter((m) => m.available).map((m) => m.method), basis };
}
const MAX_BRAVE_OFFSET = 9;

export function splitFact(value: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (v == null) return;
    if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.name === "string") walk(o.name); else Object.values(o).forEach(walk);
    } else String(v).split(/[,;\n]/).forEach((p) => { const t = p.trim(); if (t.length >= 2 && t.length <= 80) out.push(t); });
  };
  walk(value);
  return [...new Set(out)];
}

/** Search queries: each target industry in each region, else per service. Empty when facts are missing. */
export function planQueries(f: ConfirmedFacts, max = 30): string[] {
  const subjects = f.industries.length ? f.industries : f.services;
  if (!subjects.length) return [];
  const regions = f.regions.length ? f.regions : [""];
  const q: string[] = [];
  for (const s of subjects) for (const r of regions) q.push(`${s} ${r}`.trim());
  return [...new Set(q)].slice(0, max);
}

export function icpFrom(f: ConfirmedFacts): Icp {
  const include = [...f.industries, ...f.services].flatMap((t) => t.split(/\s+/).filter((w) => w.length >= 4).concat(t));
  return { includeTerms: [...new Set(include)], excludeTerms: f.exclusions, country: "DK" };
}

export type StepResult =
  | { kind: "not_applicable"; reason: string }
  | { kind: "needs_facts"; missing: string[] }
  | { kind: "progressed"; state: ResearchState; more: boolean }
  | { kind: "blocked"; state: ResearchState; reason: string };

export async function runResearchStep(mission: MissionRow, facts: ConfirmedFacts, deps: StepDeps): Promise<StepResult> {
  if (mission.status !== "active") return { kind: "not_applicable", reason: "mission_not_active" };
  if (mission.goal_type !== "qualified_leads") return { kind: "not_applicable", reason: "goal_not_leads" };
  const now = deps.now ?? (() => new Date());
  const stopAt = Date.now() + (deps.deadlineMs ?? 45_000);
  const state: ResearchState = { ...(mission.research_state ?? {}) };
  state.stats ??= { seen: 0, created: 0, alreadyInCrm: 0, notQualified: 0, duplicates: 0, requests: 0 };
  if (!state.queries) {
    const queries = state.strategy?.source === "model" && state.strategy.queries.length ? state.strategy.queries : planQueries(facts);
    if (!queries.length && !facts.cpvCodes.length) return { kind: "needs_facts", missing: ["profile.target_industries", "profile.services"] };
    Object.assign(state, { queries, queryIndex: 0, offset: 0, tedPage: 1 });
  }
  state.plan = planResearch(facts, { brave: !!deps.braveKey, cvr: !!deps.verifyCvr, firecrawl: !!deps.readSite });
  state.enrichment ??= { cvrVerified: 0, cvrRejected: 0, cvrUnconfirmed: 0, siteChecked: 0, news: 0, skipped: {} };
  const discover = state.plan.methods.filter((m) => m.role === "discover");
  if (discover.length && !discover.some((m) => m.available)) {
    // No discovery source can run: say exactly what is missing instead of searching nothing.
    await deps.saveState(state);
    return { kind: "blocked", state, reason: `no_discovery_source:${discover.map((m) => m.missing).filter(Boolean).join(",")}` };
  }
  if (state.done) return { kind: "progressed", state, more: false };
  const icp = icpFrom(facts);
  let progress = mission.progress_value;

  const enr = state.enrichment;
  const skip = (why: string) => { enr.skipped[why] = (enr.skipped[why] ?? 0) + 1; };
  let enriched = 0;
  /** Verify and enrich a candidate that already matches; paid steps reserve budget first. */
  const enrich = async (c: ResearchCandidate): Promise<{ c: ResearchCandidate; reject?: string; note?: string }> => {
    if (enriched >= MAX_ENRICH_PER_STEP) { skip("enrich_cap"); return { c, note: "not_enriched" }; }
    enriched++;
    let site: SiteFacts | null = null;
    if (deps.readSite && c.website) {
      if (await deps.reserveBudget(FIRECRAWL_COST_DKK, `firecrawl:${c.website}`)) {
        site = await deps.readSite(c.website).catch(() => null);
        if (site) {
          enr.siteChecked++;
          if (site.phones.length || site.emails.length || site.siteCvrs.length) {
            c.signals.push({ kind: "site_contact", evidence: { url: site.url, text: `Egen side: ${[site.siteCvrs.length ? `CVR ${site.siteCvrs.join(", ")}` : "", site.phones.length ? `tlf. ${site.phones.join(", ")}` : "", site.emails.join(", ")].filter(Boolean).join("; ")}`, observedAt: now().toISOString() } });
          }
        } else skip("site_unavailable");
      } else skip("budget_firecrawl");
    }
    let note: string | undefined;
    if (deps.verifyCvr) {
      const v = await deps.verifyCvr(c, site).catch(() => null);
      if (!v) { skip("cvr_unavailable"); note = "cvr_unavailable"; }
      else if (v.verdict === "rejected") { enr.cvrRejected++; return { c, reject: `cvr:${v.reason ?? "rejected"}` }; }
      else if (v.verdict === "verified") {
        enr.cvrVerified++;
        c.signals.push({ kind: "register_verified", evidence: { url: v.url ?? `https://datacvr.virk.dk/enhed/virksomhed/${v.cvr ?? ""}`, text: `Aktiv i CVR${v.cvr ? ` (${v.cvr})` : ""}, ikke reklamebeskyttet`, observedAt: now().toISOString() } });
      } else { enr.cvrUnconfirmed++; note = `cvr_unconfirmed:${v.reason ?? "unknown"}`; }
    }
    if (deps.newsFor && c.name.length >= 3) {
      if (await deps.reserveBudget(BRAVE_COST_DKK, `news:${c.name.toLowerCase()}`)) {
        const items = await deps.newsFor(c.name).catch(() => null);
        for (const n of (items ?? []).slice(0, 2)) {
          enr.news++;
          c.signals.push({ kind: "news", evidence: { url: n.url, text: `${n.title}${n.age ? ` (${n.age})` : ""}${n.source ? ` – ${n.source}` : ""}`.slice(0, 500), observedAt: now().toISOString() } });
        }
      } else skip("budget_news");
    }
    return { c, note };
  };

  const handle = async (candidates: ResearchCandidate[]) => {
    for (const raw of dedupeCandidates(candidates)) {
      let c = raw;
      let q = qualify(c, icp);
      // Only candidates that already match are worth checking and paying for.
      if (q.qualified || q.score >= 40) {
        const e = await enrich(c);
        c = e.c;
        if (e.reject) q = { ...q, qualified: false, reasons: [...q.reasons, e.reject] };
        else {
          const extra = e.note;
          q = qualify(c, icp);
          if (extra) q.reasons.push(extra);
          // A model judges fit against the confirmed knowledge; the rules stay binding.
          if (deps.qualifier) q = (await deps.qualifier(c, q).catch(() => null)) ?? q;
        }
      }
      const r = await deps.store(c, q.score, q.reasons, q.qualified);
      state.stats!.seen++;
      if (r.outcome === "lead_created") state.stats!.created++;
      else if (r.outcome === "already_in_crm") state.stats!.alreadyInCrm++;
      else if (r.outcome === "not_qualified") state.stats!.notQualified++;
      else if (r.outcome === "duplicate") state.stats!.duplicates++;
      if (typeof r.progress === "number") progress = r.progress;
      if (r.status && r.status !== "active") return false;
      if (progress >= mission.target_value) return false;
    }
    return true;
  };

  // Free public source first: TED notices for the company's CPV codes.
  while (!state.tedDone && facts.cpvCodes.length && Date.now() < stopAt) {
    const since = new Date(now().getTime() - 60 * 86_400_000).toISOString().slice(0, 10).replace(/-/g, "");
    const r = await searchTed({ cpvCodes: facts.cpvCodes, publishedSince: since, page: state.tedPage, limit: 50 }, deps.fetcher, now());
    state.stats.requests += r.requests;
    if (r.ok === false) { state.lastIssue = { source: "ted", issue: r.issue, at: now().toISOString() }; state.tedDone = r.issue === "invalid_request"; break; }
    const go = await handle(r.candidates.filter((c) => c.signals.some((s) => s.kind === "public_tender")));
    state.tedPage = (state.tedPage ?? 1) + 1;
    if (!r.hasMore) state.tedDone = true;
    await deps.saveState(state);
    if (!go) { state.done = true; await deps.saveState(state); return { kind: "progressed", state, more: false }; }
  }

  while (!state.braveDone && Date.now() < stopAt) {
    if (!deps.braveKey) { state.braveDone = true; state.lastIssue = { source: "brave", issue: "not_configured", at: now().toISOString() }; break; }
    const queries = state.queries ?? [];
    if ((state.queryIndex ?? 0) >= queries.length) { state.braveDone = true; break; }
    const key = `brave:${state.queryIndex}:${state.offset}`;
    if (!await deps.reserveBudget(BRAVE_COST_DKK, key)) {
      state.lastIssue = { source: "brave", issue: "budget_exhausted", at: now().toISOString() };
      await deps.saveState(state);
      return { kind: "blocked", state, reason: "budget_exhausted" };
    }
    const r = await searchBrave({ q: queries[state.queryIndex!], offset: state.offset }, deps.braveKey, deps.fetcher, now());
    state.stats.requests += r.requests;
    if (r.ok === false) {
      state.lastIssue = { source: "brave", issue: r.issue, at: now().toISOString() };
      await deps.saveState(state);
      if (r.issue === "key_rejected" || r.issue === "no_credits") return { kind: "blocked", state, reason: `brave_${r.issue}` };
      break; // rate limit, timeout: try again on the next step
    }
    const go = await handle(r.candidates);
    if (r.hasMore && (state.offset ?? 0) < MAX_BRAVE_OFFSET) state.offset = (state.offset ?? 0) + 1;
    else { state.queryIndex = (state.queryIndex ?? 0) + 1; state.offset = 0; }
    await deps.saveState(state);
    if (!go) { state.done = true; await deps.saveState(state); return { kind: "progressed", state, more: false }; }
  }

  // Exhausted sources end the search; the mission keeps its honest partial count.
  if ((state.tedDone || !facts.cpvCodes.length) && state.braveDone) state.done = true;
  await deps.saveState(state);
  return { kind: "progressed", state, more: !state.done };
}
