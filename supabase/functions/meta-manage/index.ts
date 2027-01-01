import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { decryptMetaToken } from "../_shared/metaToken.ts";
import { isCompanyManager } from "../_shared/roles.ts";
import {
  breakdownReport, copyObject, deleteObject, type Graph, listObjects, ManageInputError, previewAd, updateObject,
} from "../_shared/metaManage.ts";
import { getTargeting, listAudiences, searchInterests, updateTargeting } from "../_shared/metaTargeting.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const VERSION = Deno.env.get("META_GRAPH_VERSION") || "v26.0";
const WRITES = new Set(["update", "copy", "delete", "setTargeting"]);

Deno.serve(withSentry("meta-manage", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const auth = req.headers.get("authorization");
  if (!auth) return json({ error: "Unauthorized" }, 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: { user }, error: authError } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (authError || !user) return json({ error: "Unauthorized" }, 401);
  const { data: profile } = await db.from("profiles").select("company_id").eq("user_id", user.id).single();
  if (!profile?.company_id) return json({ error: "No company" }, 403);
  const companyId = profile.company_id as string;

  const input = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(input.action ?? "");
  // Changes spend the company's money.
  if (WRITES.has(action) && !(await isCompanyManager(db, user.id))) return json({ error: "Only an owner or admin can change ads" }, 403);

  const { data: connection } = await db.from("meta_connections").select("access_token_ciphertext,token_iv")
    .eq("company_id", companyId).eq("status", "connected").maybeSingle();
  const { data: accounts, error: accountsError } = await db.from("meta_ad_accounts")
    .select("account_id,account_name,currency").eq("company_id", companyId).order("account_name");
  if (accountsError) return json({ error: "Ad accounts could not be read" }, 500);
  if (action === "accounts") return json({ connected: !!connection, accounts: accounts ?? [] });

  const chosen = (accounts ?? []).find((a) => a.account_id === input.accountId);
  if (!chosen) return json({ error: "Unknown ad account" }, 400);
  if (!connection?.access_token_ciphertext || !connection?.token_iv) return json({ error: "Meta Ads is not connected" }, 409);
  const token = await decryptMetaToken(connection.access_token_ciphertext, connection.token_iv);

  const graph: Graph = async (path, method = "GET", params) => {
    const res = await fetch(`https://graph.facebook.com/${VERSION}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
      body: params ? new URLSearchParams(params).toString() : undefined,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(body.error?.error_user_msg || body.error?.message || `Meta request failed (${res.status})`);
    return body;
  };

  try {
    const id = chosen.account_id as string;
    const currency = chosen.currency as string | null;
    let result: unknown;
    if (action === "billing") {
      // Meta reports money in the currency's minor unit.
      const bill = await graph(`act_${id}?fields=balance`) as { balance?: string };
      result = { outstanding: bill.balance == null ? null : Number(bill.balance) / 100 };
    }
    else if (action === "list") result = { rows: await listObjects(graph, id, currency, input.level, input.datePreset) };
    else if (action === "report") result = { rows: await breakdownReport(graph, id, input.breakdown, input.datePreset) };
    else if (action === "preview") result = await previewAd(graph, id, input.objectId, input.format);
    else if (action === "update") result = await updateObject(graph, id, currency, input.objectId, (input.change ?? {}) as Record<string, unknown>);
    else if (action === "copy") result = await copyObject(graph, id, input.level, input.objectId);
    else if (action === "delete") result = await deleteObject(graph, id, input.objectId, input.confirmed);
    else if (action === "targeting") result = { targeting: await getTargeting(graph, id, input.objectId), audiences: await listAudiences(graph, id) };
    else if (action === "interests") result = { rows: await searchInterests(graph, input.q) };
    else if (action === "setTargeting") result = await updateTargeting(graph, id, input.objectId, (input.change ?? {}) as Record<string, unknown>, input.confirmed);
    else return json({ error: "Unknown action" }, 400);

    if (WRITES.has(action)) {
      await db.rpc("log_activity", {
        _user_id: user.id,
        _company_id: companyId,
        _action_type: `meta_ads_${action}`,
        _entity_type: "meta_campaign",
        _entity_id: String(input.objectId),
        _description: `Meta Ads: ${action}`,
        _metadata: result,
      });
    }
    return json(result);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Unknown error";
    console.error("meta-manage failed", action, message);
    return json({ error: message, detail: message }, cause instanceof ManageInputError ? 400 : 502);
  }
}));
