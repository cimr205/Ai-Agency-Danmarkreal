// Executes an approved Meta ads change. The guard runs again at execution:
// an approval does not override stale spend data or a too large step. Meta
// stores budgets in minor units; the CRM keeps whole currency units.
// deno-lint-ignore no-explicit-any
type Db = any;

export interface AdsDeps {
  decryptToken(ciphertext: string, iv: string): Promise<string>;
  fetchFn: typeof fetch;
  graphBase: string;
}

const HARD_STOPS = new Set(["stale_spend", "step_too_large", "unknown_campaign", "invalid_amount", "meta_change_rate", "managed_by_strategy"]);

export async function executeAdsAction(db: Db, companyId: string, name: "ads.campaign.pause" | "ads.budget.change",
  input: { campaign_id: string; daily_budget?: number }, deps: AdsDeps) {
  const { data: campaign } = await db.from("meta_campaigns").select("meta_campaign_id,daily_budget,status")
    .eq("company_id", companyId).eq("meta_campaign_id", input.campaign_id).maybeSingle();
  if (!campaign) throw new Error("Kampagnen findes ikke i jeres Meta-konto");

  const form = new URLSearchParams();
  if (name === "ads.budget.change") {
    const amount = Number(input.daily_budget);
    const { data: guard, error } = await db.rpc("ads_budget_guard", { _company_id: companyId, _meta_campaign_id: input.campaign_id, _new_daily_budget: amount });
    if (error) throw new Error(error.message);
    if (HARD_STOPS.has(guard?.reason) || guard?.decision === "deny") throw new Error(`Budgetændringen blev stoppet: ${guard?.reason ?? "ukendt"}`);
    form.set("daily_budget", String(Math.round(amount * 100)));
  } else {
    form.set("status", "PAUSED");
  }

  const { data: conn } = await db.from("meta_connections").select("access_token_ciphertext,token_iv").eq("company_id", companyId)
    .eq("status", "connected").maybeSingle();
  if (!conn?.access_token_ciphertext || !conn?.token_iv) throw new Error("Meta Ads skal forbindes igen sikkert");
  form.set("access_token", await deps.decryptToken(conn.access_token_ciphertext, conn.token_iv));

  const res = await deps.fetchFn(`${deps.graphBase}/${encodeURIComponent(input.campaign_id)}`, { method: "POST", body: form });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.success !== true) throw new Error(`Meta afviste ændringen (${res.status}) ${body?.error?.message ?? ""}`.trim());
  // Provider accepted; the next sync confirms the effective state.
  await db.from("meta_campaigns").update(name === "ads.budget.change" ? { daily_budget: Number(input.daily_budget) } : { status: "PAUSED" })
    .eq("company_id", companyId).eq("meta_campaign_id", input.campaign_id);
  return { campaign_id: input.campaign_id, status: "sent_to_provider", change: name === "ads.budget.change" ? { daily_budget: input.daily_budget } : { status: "PAUSED" } };
}
