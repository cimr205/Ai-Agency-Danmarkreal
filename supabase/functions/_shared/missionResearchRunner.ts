// One research step for a lead mission, wired to the real connectors:
// TED (public tenders), Brave web search, the CVR register, Firecrawl (the
// company's own site), Brave News, and, when a model is configured, the lead
// qualifier agent. Shared by the edge function (scheduler drain, owner "run")
// and the Node worker, where the Mastra qualifier runs. No URL imports.
import { type CvrCheck, type ConfirmedFacts, type MissionRow, runResearchStep, splitFact, type StepResult } from "./missionResearch.ts";
import { firecrawlSite, type Qualified, type ResearchCandidate, searchBraveNews, type SiteFacts } from "./researchSources.ts";
import { createPacer, cvrVerdict, enrichWithCvr } from "./leadCvr.ts";
import type { LookupDeps } from "./companyLookup.ts";
import { decideQualification, type QualifierBrain, qualifierInputFor } from "./leadQualifier.ts";

/** Register lookups per minute for research; kept below the lead module's own pace. */
const CVR_PER_MINUTE = 6;

// deno-lint-ignore no-explicit-any
type Db = any;

export async function confirmedFacts(db: Db, companyId: string): Promise<ConfirmedFacts & { all: Array<{ id: string; text: string }> }> {
  const KEYS = ["profile.target_industries", "profile.services", "profile.exclusions", "profile.target_regions", "research.cpv_codes"];
  const [{ data: keyed }, { data: other }] = await Promise.all([
    db.from("ai_company_memory").select("memory_key,value,valid_until").eq("company_id", companyId).eq("approval_status", "confirmed").in("memory_key", KEYS),
    db.from("ai_company_memory").select("memory_key,value,valid_until").eq("company_id", companyId).eq("approval_status", "confirmed")
      .in("memory_class", ["business_fact", "hard_policy"]).limit(60),
  ]);
  const now = Date.now();
  type Row = { memory_key: string; value: unknown; valid_until: string | null };
  const live = (xs: unknown) => ((xs ?? []) as Row[]).filter((r) => !r.valid_until || new Date(r.valid_until).getTime() > now);
  const rows = live(keyed);
  const everything = [...rows, ...live(other).filter((r) => !KEYS.includes(r.memory_key))];
  const get = (k: string) => rows.filter((r) => r.memory_key === k).flatMap((r) => splitFact(r.value));
  return {
    industries: get("profile.target_industries"),
    services: get("profile.services"),
    exclusions: get("profile.exclusions"),
    regions: get("profile.target_regions"),
    cpvCodes: get("research.cpv_codes").filter((c: string) => /^\d{8}$/.test(c)),
    all: everything.map((r) => ({ id: `fact:${r.memory_key}`, text: `${r.memory_key}: ${splitFact(r.value).join(", ")}`.slice(0, 400) })),
  };
}

export interface RunnerDeps {
  env: (k: string) => string | undefined;
  lookup: LookupDeps;
  /** The Mastra lead qualifier (Node worker). Absent in the edge function: rules only. */
  qualifier?: QualifierBrain | null;
  /** Records the qualifier's token use against the mission. */
  usage?: (e: { companyId: string; missionId: string; model: string | null; inputTokens?: number; outputTokens?: number; outcome: string }) => Promise<void>;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
}

export async function runMissionResearch(db: Db, mission: MissionRow, d: RunnerDeps): Promise<{ mission_id: string } & StepResult> {
  const facts = await confirmedFacts(db, mission.company_id);
  const braveKey = d.env("BRAVE_SEARCH_API_KEY") || undefined;
  const firecrawlKey = d.env("FIRECRAWL_API_KEY") || undefined;
  const cvrDeps = { ...d.lookup, reserve: createPacer({ perMinute: CVR_PER_MINUTE, deadline: Date.now() + 45_000, shared: d.lookup.cache }) };
  const verifyCvr = async (c: ResearchCandidate, site: SiteFacts | null): Promise<CvrCheck> => {
    const enr = await enrichWithCvr({ company_name: c.name, website: c.website, email: site?.emails[0] ?? null, phones: site?.phones ?? [], address: null,
      site_cvrs: site?.siteCvrs ?? [] }, cvrDeps);
    const v = cvrVerdict(enr, { terms: [...facts.industries, ...facts.services], city: facts.regions[0], allVariants: true });
    if (!v) return null;
    const cvr = enr.status === "matched" ? enr.cvr : undefined;
    return v.status === "verified" ? { verdict: "verified", cvr } : { verdict: v.status, reason: v.reason, cvr };
  };
  let company: { name?: string; industry?: string | null } | null = null;
  const qualifier = d.qualifier ? async (c: ResearchCandidate, rule: Qualified) => {
    company ??= (await db.from("companies").select("name,industry").eq("id", mission.company_id).maybeSingle()).data ?? {};
    const input = qualifierInputFor(c, { company: { name: company?.name ?? "", industry: company?.industry ?? null }, facts: facts.all,
      segments: facts.industries, exclusions: facts.exclusions });
    const r = await decideQualification(d.qualifier, input, rule);
    await d.usage?.({ companyId: mission.company_id, missionId: mission.id, model: r.audit.model, inputTokens: r.audit.usage?.inputTokens, outputTokens: r.audit.usage?.outputTokens,
      outcome: r.audit.source === "model" ? "used" : `fallback:${r.audit.reason}` }).catch(() => undefined);
    return r.result;
  } : undefined;
  const result = await runResearchStep(mission, facts, {
    braveKey,
    verifyCvr,
    readSite: firecrawlKey ? async (url) => { const r = await firecrawlSite(url, firecrawlKey, d.fetcher); return r.ok ? r.facts : null; } : undefined,
    newsFor: braveKey ? async (name) => { const r = await searchBraveNews(name, braveKey, d.fetcher); return r.ok ? r.items : null; } : undefined,
    qualifier,
    fetcher: d.fetcher,
    reserveBudget: async (amount, key) => {
      const { data, error } = await db.rpc("reserve_mission_budget", {
        _mission_id: mission.id, _company_id: mission.company_id, _amount: amount, _idempotency_key: key, _detail: { kind: key.split(":")[0] },
      });
      return !error && data === true;
    },
    store: async (c, score, reasons, qualified) => {
      const { data, error } = await db.rpc("store_research_candidate", {
        _mission_id: mission.id, _company_id: mission.company_id, _candidate: c, _score: score, _reasons: reasons, _qualified: qualified,
      });
      if (error) throw new Error(error.message);
      return data;
    },
    saveState: async (s) => {
      await db.rpc("save_mission_research_state", { _mission_id: mission.id, _company_id: mission.company_id, _state: s });
    },
  });
  if (result.kind === "needs_facts" || result.kind === "blocked") {
    await db.rpc("emit_workspace_event", {
      _company_id: mission.company_id, _type: "mission.research.blocked", _source: "mission-research",
      _entity_type: "growth_mission", _entity_id: mission.id,
      _payload: result.kind === "needs_facts" ? { reason: "needs_facts", missing: result.missing } : { reason: result.reason },
      _actor: null, _idempotency_key: `mission-research:${mission.id}:${result.kind === "needs_facts" ? "facts" : result.reason}`,
    });
  }
  return { mission_id: mission.id, ...result };
}
