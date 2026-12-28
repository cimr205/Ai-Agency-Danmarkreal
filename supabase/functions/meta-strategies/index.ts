// Scheduler entry for the ad strategies. Approvals and settings are database
// calls from the app; only this function ever changes anything at Meta.

import { createClient } from "npm:@supabase/supabase-js@2";
import { withSentry } from "../_shared/sentry.ts";
import { tick } from "../_shared/metaStrategies/engine.ts";
import { createStore } from "../_shared/metaStrategies/store.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(withSentry("meta-strategies", async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = Deno.env.get("META_STRATEGY_CRON_SECRET");
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const log = (m: string) => console.error(m);
  const sync = async (companyId: string) => {
    const res = await fetch(`${url}/functions/v1/meta-sync`, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ company_id: companyId }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`meta_sync_${res.status}`);
  };
  await tick({
    store: createStore(db, sync, log),
    fetch,
    graphBase: `https://graph.facebook.com/${Deno.env.get("META_GRAPH_VERSION") || "v26.0"}`,
    today: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen" }).format(new Date()),
    execute: Deno.env.get("META_STRATEGY_EXECUTION") === "on",
    log,
  });
  return json({ ok: true });
}));
