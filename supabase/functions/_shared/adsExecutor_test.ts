import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { executeAdsAction } from "./adsExecutor.ts";

function fakeDb(guard: Record<string, unknown>) {
  const calls: string[] = [];
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    const self = new Proxy(q, { get: (_t, k) => {
      if (k === "maybeSingle") return async () => ({ data: table === "meta_campaigns" ? { meta_campaign_id: "c1", daily_budget: 100 } : { access_token_ciphertext: "x", token_iv: "y" } });
      if (k === "then") return undefined;
      if (k === "update") { calls.push(`update:${table}`); }
      return () => self;
    } });
    return self;
  };
  return { calls, from: chain, rpc: async () => ({ data: guard, error: null }) };
}
const deps = (ok = true, seen: string[] = []) => ({
  decryptToken: async () => "tok", graphBase: "https://graph.test/v26.0",
  fetchFn: (async (url: string, init: RequestInit) => { seen.push(`${url} ${init.body}`); return new Response(JSON.stringify(ok ? { success: true } : { error: { message: "nope" } }), { status: ok ? 200 : 400 }); }) as typeof fetch,
});

Deno.test("ads: stale spend stops an approved increase before Meta is called", async () => {
  const seen: string[] = [];
  await assertRejects(() => executeAdsAction(fakeDb({ allowed: false, reason: "stale_spend" }), "co", "ads.budget.change", { campaign_id: "c1", daily_budget: 120 }, deps(true, seen)));
  assertEquals(seen.length, 0);
});

Deno.test("ads: an owner-approved change within the data checks is sent in minor units", async () => {
  const seen: string[] = [];
  const r = await executeAdsAction(fakeDb({ allowed: false, reason: "require_approval", decision: "require_approval" }), "co", "ads.budget.change", { campaign_id: "c1", daily_budget: 120 }, deps(true, seen));
  assertEquals(r.status, "sent_to_provider");
  assertEquals(seen[0].includes("daily_budget=12000"), true);
});

Deno.test("ads: pause is sent as PAUSED and a provider refusal is an error", async () => {
  const seen: string[] = [];
  await executeAdsAction(fakeDb({}), "co", "ads.campaign.pause", { campaign_id: "c1" }, deps(true, seen));
  assertEquals(seen[0].includes("status=PAUSED"), true);
  await assertRejects(() => executeAdsAction(fakeDb({}), "co", "ads.campaign.pause", { campaign_id: "c1" }, deps(false)));
});

Deno.test("ads: a fifth change within the hour never reaches Meta", async () => {
  const seen: string[] = [];
  await assertRejects(() => executeAdsAction(fakeDb({ allowed: false, reason: "meta_change_rate" }), "co", "ads.budget.change", { campaign_id: "c1", daily_budget: 120 }, deps(true, seen)));
  assertEquals(seen.length, 0);
});
