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

/** Books a model call. A failure is logged; the work already paid for is not thrown away. */
export async function recordAiUsage(db: Db, e: { companyId: string; agent: string; model: string; inputTokens: number; outputTokens: number }) {
  const { error } = await db.rpc("record_ai_usage", { _event: {
    company_id: e.companyId, agent: e.agent, model: e.model, channel: "other", input_tokens: e.inputTokens, output_tokens: e.outputTokens, outcome: "used",
  } });
  if (error) console.error("record_ai_usage failed:", error.message);
}
