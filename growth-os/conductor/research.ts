/// <reference types="node" />
/**
 * Research cycle in the worker: one bounded step per active lead mission,
 * with the Mastra lead qualifier judging promising candidates. Enable with
 * GROWTH_RESEARCH_IN_WORKER=1 and then turn off the edge drain of
 * mission-research, so one place runs each mission.
 */
import type { Db } from "../../supabase/functions/_shared/journey/conductor.ts";
import type { MissionRow } from "../../supabase/functions/_shared/missionResearch.ts";
import { runMissionResearch, type RunnerDeps } from "../../supabase/functions/_shared/missionResearchRunner.ts";
import { budgetGate } from "./usage.ts";
import { createCache } from "../../supabase/functions/_shared/companyLookupCache.ts";
import type { QualifierBrain } from "../../supabase/functions/_shared/leadQualifier.ts";

export async function runResearchCycle(db: Db, qualifier: QualifierBrain | null, usage: RunnerDeps["usage"], env: (k: string) => string | undefined, limit = 3) {
  await db.rpc("evaluate_growth_missions", {});
  const { data: missions } = await db.from("growth_missions").select("id,company_id,goal_type,status,target_value,progress_value,research_state")
    .eq("status", "active").eq("goal_type", "qualified_leads")
    .or("research_state->>done.is.null,research_state->>done.eq.false")
    .order("last_evaluated_at", { ascending: true, nullsFirst: true }).limit(limit);
  const lookup = { fetch, env, cache: createCache(db as never) };
  const out: Array<Record<string, unknown>> = [];
  const aiAllowed = budgetGate(db, env);
  for (const m of (missions ?? []) as MissionRow[]) {
    try {
      const judge = qualifier && await aiAllowed(m.company_id) ? qualifier : null;
      out.push(await runMissionResearch(db, m, { env, lookup, qualifier: judge, usage }));
    }
    catch (e) { out.push({ mission_id: m.id, kind: "error", error: (e as Error).message }); }
  }
  return out;
}
