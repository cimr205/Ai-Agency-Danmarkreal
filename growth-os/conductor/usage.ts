/// <reference types="node" />
/**
 * The AI usage ledger from the worker side: token counts per company, agent,
 * mission, journey and channel, priced from AI_PRICE_*_USD_PER_MTOK and
 * AI_USD_DKK when the owner set them (otherwise cost stays unknown), and the
 * monthly AI budget check that switches agents to their deterministic paths.
 */
import type { Db } from "../../supabase/functions/_shared/journey/conductor.ts";

function prices(env: (k: string) => string | undefined) {
  const pin = Number(env("AI_PRICE_IN_USD_PER_MTOK")), pout = Number(env("AI_PRICE_OUT_USD_PER_MTOK")), fx = Number(env("AI_USD_DKK"));
  const priced = Number.isFinite(pin) && Number.isFinite(pout) && Number.isFinite(fx) && !!env("AI_PRICE_IN_USD_PER_MTOK") && !!env("AI_USD_DKK");
  return { pin, pout, fx, priced };
}

export function usageRecorder(db: Db, env: (k: string) => string | undefined) {
  const { pin, pout, fx, priced } = prices(env);
  return async (e: { companyId: string; agent: string; model: string | null; journeyId?: string; missionId?: string | null; channel?: string; inputTokens?: number; outputTokens?: number; outcome: string }) => {
    const i = e.inputTokens ?? 0, o = e.outputTokens ?? 0;
    const { error } = await db.rpc("record_ai_usage", { _event: {
      company_id: e.companyId, agent: e.agent, model: e.model, journey_id: e.journeyId ?? null, mission_id: e.missionId ?? null, channel: e.channel ?? "other",
      input_tokens: i, output_tokens: o, cost_dkk: priced ? Number((((i * pin + o * pout) / 1e6) * fx).toFixed(4)) : null, outcome: e.outcome,
    } });
    if (error) console.warn(`[conductor] usage not recorded: ${error.message}`);
  };
}

/** True while the company is within its monthly AI budget (or has none). Cached briefly. */
export function budgetGate(db: Db, env: (k: string) => string | undefined, ttlMs = 60_000) {
  const { priced } = prices(env);
  const cache = new Map<string, { ok: boolean; at: number }>();
  return async (companyId: string): Promise<boolean> => {
    const hit = cache.get(companyId);
    if (hit && Date.now() - hit.at < ttlMs) return hit.ok;
    const { data, error } = await db.rpc("ai_budget_status", { _company_id: companyId });
    // Unknown budget means no model: the rules answer instead of spending blind.
    const b = data as { allowed?: boolean; limit_dkk?: number | null; estimated_dkk?: number } | null;
    // A limit needs every call to count: either prices are set here, or the
    // database estimates unpriced calls (it then reports estimated_dkk).
    const ok = !error && b?.allowed === true && (b.limit_dkk == null || priced || typeof b.estimated_dkk === "number");
    cache.set(companyId, { ok, at: Date.now() });
    return ok;
  };
}
