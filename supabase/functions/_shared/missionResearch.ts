// One resumable step of a lead mission's research. The plan comes only from
// facts the owner has confirmed; the cursor is saved after every page, so a
// restart continues where it stopped. Each paid request reserves budget
// first; when the budget says no, the step stops and says why.
import {
  type ConnectorIssue, dedupeCandidates, type Icp, qualify, type ResearchCandidate, searchBrave, searchTed,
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
  stats?: { seen: number; created: number; alreadyInCrm: number; notQualified: number; duplicates: number; requests: number };
}

export interface ConfirmedFacts {
  industries: string[];
  services: string[];
  exclusions: string[];
  regions: string[];
  cpvCodes: string[];
}

export interface StepDeps {
  braveKey?: string;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  reserveBudget: (amount: number, key: string) => Promise<boolean>;
  store: (c: ResearchCandidate, score: number, reasons: string[], qualified: boolean) => Promise<{ outcome: string; progress?: number; status?: string }>;
  saveState: (s: ResearchState) => Promise<void>;
  now?: () => Date;
  deadlineMs?: number;
}

/** Cost per Brave request in DKK: $5 per 1,000 requests, rounded up. */
export const BRAVE_COST_DKK = 0.04;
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
    const queries = planQueries(facts);
    if (!queries.length && !facts.cpvCodes.length) return { kind: "needs_facts", missing: ["profile.target_industries", "profile.services"] };
    Object.assign(state, { queries, queryIndex: 0, offset: 0, tedPage: 1 });
  }
  if (state.done) return { kind: "progressed", state, more: false };
  const icp = icpFrom(facts);
  let progress = mission.progress_value;

  const handle = async (candidates: ResearchCandidate[]) => {
    for (const c of dedupeCandidates(candidates)) {
      const q = qualify(c, icp);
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
