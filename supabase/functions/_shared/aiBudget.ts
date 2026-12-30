// The monthly AI budget for edge functions that call a paid model directly.
// The sales engine has its own copy of the same rules in growth-os/conductor/usage.ts.
// No URL imports.

interface Db {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

export const AI_BUDGET_MESSAGE = "Månedens AI-budget er brugt. / This month's AI budget is used up.";

/** False when the budget is used up, and also when it cannot be read: a paid call is never made blind. */
export async function aiBudgetAllows(db: Db, companyId: string): Promise<boolean> {
  const { data, error } = await db.rpc("ai_budget_status", { _company_id: companyId });
  if (error) console.error("ai_budget_status failed:", error.message);
  return !error && (data as { allowed?: boolean } | null)?.allowed === true;
}

/** DKK for a call when the owner configured prices (as in usage.ts), otherwise unknown. */
function costDkk(input: number, output: number): number | null {
  // deno-lint-ignore no-explicit-any
  const env = (k: string): string | undefined => (globalThis as any).Deno?.env?.get(k);
  const pin = env("AI_PRICE_IN_USD_PER_MTOK"), pout = env("AI_PRICE_OUT_USD_PER_MTOK"), fx = env("AI_USD_DKK");
  if (!pin || !fx) return null;
  const cost = ((input * Number(pin) + output * Number(pout)) / 1e6) * Number(fx);
  return Number.isFinite(cost) ? Number(cost.toFixed(4)) : null;
}

/** Books a model call. A failure is logged; the work already paid for is not thrown away. */
export async function recordAiUsage(db: Db, e: { companyId: string; agent: string; model: string; inputTokens: number; outputTokens: number }) {
  const { error } = await db.rpc("record_ai_usage", { _event: {
    company_id: e.companyId, agent: e.agent, model: e.model, channel: "other", input_tokens: e.inputTokens, output_tokens: e.outputTokens,
    cost_dkk: costDkk(e.inputTokens, e.outputTokens), outcome: "used",
  } });
  if (error) console.error("record_ai_usage failed:", error.message);
}

/** Marks the refusal below, so it is not mistaken for the provider's own rate limit. */
export const AI_BUDGET_HEADER = "x-ai-budget";

/**
 * fetch for a chat/completions call made on a company's behalf: refused with a
 * 429 once the month's budget is used up, and booked in the usage ledger when
 * the model answered. Callers keep their own handling of a non-ok response.
 */
export function budgetedFetch(db: Db, companyId: string, agent: string, fetchFn: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    if (!await aiBudgetAllows(db, companyId)) {
      return new Response(JSON.stringify({ error: { message: AI_BUDGET_MESSAGE } }),
        { status: 429, headers: { "content-type": "application/json", [AI_BUDGET_HEADER]: "exhausted" } });
    }
    const res = await fetchFn(input, init);
    if (!res.ok) return res;
    const sent = typeof init?.body === "string" ? init.body : "";
    let model = "unknown";
    try { model = JSON.parse(sent).model ?? model; } catch { /* not JSON */ }
    // A stream carries no usage to read: its size is estimated from what was sent.
    let inputTokens = Math.ceil(sent.length / 4), outputTokens = 0;
    if (!res.headers.get("content-type")?.includes("text/event-stream")) {
      const body = await res.clone().json().catch(() => null) as { model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
      model = body?.model ?? model;
      inputTokens = body?.usage?.prompt_tokens ?? inputTokens;
      outputTokens = body?.usage?.completion_tokens ?? outputTokens;
    }
    await recordAiUsage(db, { companyId, agent, model, inputTokens, outputTokens }).catch((e) => console.error("record_ai_usage failed:", e));
    return res;
  };
}
