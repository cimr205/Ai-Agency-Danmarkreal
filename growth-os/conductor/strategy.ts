/// <reference types="node" />
/**
 * Strategy cycle: for each active lead mission, the strategist proposes
 * segments, queries and channels from the company's confirmed knowledge.
 * It runs again only when that knowledge changed (an owner correction, a new
 * fact), so corrections change the strategy. Questions the model could not
 * answer become Control Room requests; the search goes on with the safe plan.
 */
import type { Db } from "../../supabase/functions/_shared/journey/conductor.ts";
import { planQueries, splitFact } from "../../supabase/functions/_shared/missionResearch.ts";
import { decideStrategy, factsHash, type StrategyBrain, type StrategyChannel, type StrategyInput } from "../../supabase/functions/_shared/strategist.ts";

const MAX_FACTS = 60;

async function factsFor(db: Db, companyId: string, now: Date) {
  const { data } = await db.from("ai_company_memory").select("memory_key,value,valid_until")
    .eq("company_id", companyId).eq("approval_status", "confirmed").in("memory_class", ["business_fact", "hard_policy"]).limit(MAX_FACTS);
  const rows = ((data ?? []) as Array<{ memory_key: string; value: unknown; valid_until: string | null }>)
    .filter((r) => !r.valid_until || new Date(r.valid_until) > now);
  const get = (k: string) => rows.filter((r) => r.memory_key === k).flatMap((r) => splitFact(r.value));
  return {
    facts: rows.map((r) => ({ id: `fact:${r.memory_key}`, text: splitFact(r.value).join(", ").slice(0, 400) })).filter((f) => f.text),
    industries: get("profile.target_industries"), services: get("profile.services"),
    regions: get("profile.target_regions"), exclusions: get("profile.exclusions"),
    cpvCodes: get("research.cpv_codes").filter((c) => /^\d{8}$/.test(c)),
  };
}

async function exists(db: Db, table: string, companyId: string, filters: Record<string, string> = {}) {
  let q = db.from(table).select("id", { head: true, count: "exact" }).eq("company_id", companyId);
  for (const [k, v] of Object.entries(filters)) q = q.eq(k, v);
  const { count } = await q;
  return (count ?? 0) > 0;
}

type Usage = (e: { companyId: string; agent: string; model: string | null; missionId?: string | null; channel?: string; inputTokens?: number; outputTokens?: number; outcome: string }) => Promise<void>;

/** What the company's earlier lead missions produced, for the strategist to learn from. */
async function performanceFor(db: Db, companyId: string, currentId: string): Promise<string[]> {
  const { data } = await db.from("growth_missions").select("id,title,status,progress_value,target_value,research_state")
    .eq("company_id", companyId).eq("goal_type", "qualified_leads").neq("id", currentId).in("status", ["completed", "failed", "stopped", "active"])
    .order("updated_at", { ascending: false }).limit(3);
  return ((data ?? []) as Array<{ title: string; status: string; progress_value: number; target_value: number; research_state: Record<string, unknown> | null }>).map((m) => {
    const st = (m.research_state?.stats ?? {}) as Record<string, number>;
    const strat = (m.research_state?.strategy ?? {}) as { source?: string; queries?: string[]; channels?: Array<{ channel: string }> };
    return `Mission "${m.title}" (${m.status}): ${Number(m.progress_value)} af ${Number(m.target_value)} kvalificerede leads; ${st.seen ?? 0} emner set, ${st.notQualified ?? 0} afvist`
      + `${strat.queries?.length ? `; søgninger: ${strat.queries.slice(0, 4).join(", ")}` : ""}${strat.channels?.length ? `; kanaler: ${strat.channels.map((c) => c.channel).join(", ")}` : ""}`;
  }).map((x) => x.slice(0, 400));
}

export async function runStrategyCycle(db: Db, brain: StrategyBrain | null, now = new Date(), usage?: Usage,
  aiAllowed?: (companyId: string) => Promise<boolean>) {
  const out = { missions: 0, model: 0, fallback: 0, unchanged: 0, questions: 0 };
  const { data: missions } = await db.from("growth_missions").select("id,company_id,goal_type,target_value,research_state")
    .eq("status", "active").eq("goal_type", "qualified_leads").limit(200);
  for (const m of (missions ?? []) as Array<{ id: string; company_id: string; goal_type: string; target_value: number; research_state: Record<string, unknown> | null }>) {
    out.missions++;
    const f = await factsFor(db, m.company_id, now);
    const { data: company } = await db.from("companies").select("name,industry,website").eq("id", m.company_id).maybeSingle();
    const available: Partial<Record<StrategyChannel, boolean>> = {
      email_reply: await exists(db, "email_accounts", m.company_id, { status: "connected" }),
      facebook: await exists(db, "meta_pages", m.company_id),
      instagram: await exists(db, "social_comment_campaigns", m.company_id, { platform: "instagram" }),
      meta_ads: await exists(db, "meta_ad_accounts", m.company_id),
      public_tenders: f.cpvCodes.length > 0,
      seo: !!company?.website, geo: !!company?.website,
    };
    const previous = (m.research_state?.strategy ?? null) as { factsHash?: string; decidedAt?: string } | null;
    const { data: corr } = await db.from("control_room_requests").select("title,decision,decided_at").eq("company_id", m.company_id)
      .eq("status", "corrected").gt("decided_at", previous?.decidedAt ?? "1970-01-01").limit(10);
    const input: StrategyInput = {
      company: { name: company?.name ?? "", industry: company?.industry ?? null }, facts: f.facts, regions: f.regions, exclusions: f.exclusions,
      goal: { type: m.goal_type, target: Number(m.target_value) }, available,
      corrections: ((corr ?? []) as Array<{ title: string; decision: { correction?: { value?: unknown } } | null }>)
        .map((c) => `${c.title}: ${JSON.stringify(c.decision?.correction?.value ?? "")}`.slice(0, 300)),
      performance: await performanceFor(db, m.company_id, m.id),
    };
    // Same knowledge as last time: the strategy stands.
    if (previous?.factsHash && previous.factsHash === await factsHash(input)) { out.unchanged++; continue; }
    // Budget used up: an existing strategy stands; a new mission gets the deterministic plan.
    const model = brain && (!aiAllowed || await aiAllowed(m.company_id).catch(() => false)) ? brain : null;
    if (brain && !model && previous?.factsHash) { out.unchanged++; continue; }
    const strategy = await decideStrategy(model, input, planQueries({ ...f }), now);
    if (model) await usage?.({ companyId: m.company_id, agent: "growth-strategist", model: strategy.model ?? model.id, missionId: m.id, channel: "strategy",
      inputTokens: strategy.usage?.inputTokens, outputTokens: strategy.usage?.outputTokens, outcome: strategy.source === "model" ? "used" : `fallback:${strategy.reason}` });
    const { error } = await db.rpc("save_mission_strategy", { _mission_id: m.id, _company_id: m.company_id, _strategy: strategy });
    if (error) throw new Error(`save_mission_strategy: ${error.message}`);
    out[strategy.source]++;
    for (const q of strategy.missing) {
      await db.rpc("open_control_room_request", { _company_id: m.company_id, _request: {
        kind: "missing_fact", mission_id: m.id, fact_key: q.fact_key, title: q.question,
        why: "Strategen mangler denne viden for at vælge målgruppe og kanaler sikkert.", dedupe_key: `strategy:${m.id}:${q.fact_key}`,
        data_basis: { strategy_source: strategy.source, model: strategy.model ?? null },
      } });
      out.questions++;
    }
  }
  return out;
}
