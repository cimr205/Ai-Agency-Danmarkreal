/// <reference types="node" />
/** Hourly learning: derive one bounded playbook test per company, decide running tests, watch promoted ones. */
import type { Db } from "../../supabase/functions/_shared/journey/conductor.ts";

export async function runLearningCycle(db: Db): Promise<{ proposed: number; decided: number; monitored: number }> {
  const out = { proposed: 0, decided: 0, monitored: 0 };
  const { data: companies } = await db.from("sales_journeys").select("company_id").limit(5000);
  for (const companyId of new Set<string>(((companies ?? []) as Array<{ company_id: string }>).map((r) => r.company_id))) {
    const { data } = await db.rpc("derive_strategy_proposal", { _company_id: companyId, _min_sample: 20 });
    if (data?.proposed) out.proposed++;
  }
  const { data: running } = await db.from("strategy_experiments").select("id").eq("status", "running");
  for (const e of (running ?? []) as Array<{ id: string }>) {
    const { data } = await db.rpc("evaluate_strategy_experiment", { _experiment_id: e.id });
    if (data?.status && data.status !== "running") out.decided++;
  }
  const { data: promoted } = await db.from("strategy_experiments").select("id").eq("status", "promoted");
  for (const e of (promoted ?? []) as Array<{ id: string }>) {
    await db.rpc("monitor_promoted_strategy", { _experiment_id: e.id });
    out.monitored++;
  }
  return out;
}
