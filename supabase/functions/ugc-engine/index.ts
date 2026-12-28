// The video engine's server side.
//
// Scheduler (Bearer UGC_CRON_SECRET, every minute): { action: "tick" }
// People (their own session): status, queue_render, generate_presenter,
// erase_portrait, connect_start, connect_finish, disconnect.
//
// Nothing paid happens unless UGC_VIDEO_ENABLED=true, OPENROUTER_API_KEY is set
// and the company has a spending cap above zero.

import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { constantTimeEqual } from "../_shared/providerSignatures.ts";
import { requireActiveCompany } from "../_shared/subscriptionGate.ts";
import { ADMIN_ROLES, APPROVER_ROLES, env, forbidden, hasAny, json, socialAuth, type Db } from "../_shared/socialEdge.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { keyRingFromEnv, seal, sha256Hex, unseal } from "../_shared/social/crypto.ts";
import { tick } from "../_shared/ugc/engine.ts";
import { generatePortrait, IMAGE_CENTS, type MediaDeps, MediaError, renderPlan } from "../_shared/ugc/media.ts";
import { authorizeUrl, connect, type InstagramApp, InstagramError, refreshToken } from "../_shared/ugc/instagram.ts";
import { supabaseStore } from "../_shared/ugc/store.ts";

function media(): MediaDeps | null {
  const apiKey = env("OPENROUTER_API_KEY");
  return env("UGC_VIDEO_ENABLED") === "true" && apiKey ? { fetch, apiKey } : null;
}

function instagramApp(): InstagramApp | null {
  const appId = env("INSTAGRAM_APP_ID");
  const appSecret = env("INSTAGRAM_APP_SECRET");
  const appUrl = env("APP_URL");
  if (!appId || !appSecret || !appUrl || !Object.keys(keyRingFromEnv(env)).length) return null;
  return { appId, appSecret, redirectUri: `${appUrl.replace(/\/$/, "")}/da/app/marketing/studio` };
}

/** Instagram tokens last 60 days; renew the ones with less than ten left. */
async function refreshTokens(db: Db) {
  const ring = keyRingFromEnv(env);
  const { data } = await db.from("ugc_instagram").select("company_id,token_ciphertext,token_iv,token_key_version")
    .lt("expires_at", new Date(Date.now() + 10 * 86400_000).toISOString()).gt("expires_at", new Date().toISOString())
    .lt("updated_at", new Date(Date.now() - 86400_000).toISOString());
  for (const row of data ?? []) {
    try {
      const current = await unseal({ ciphertext: row.token_ciphertext, iv: row.token_iv, key_version: row.token_key_version }, ring);
      const next = await refreshToken(fetch, current);
      const sealed = await seal(next.token, ring);
      await db.from("ugc_instagram").update({
        token_ciphertext: sealed.ciphertext, token_iv: sealed.iv, token_key_version: sealed.key_version,
        expires_at: new Date(Date.now() + next.expiresIn * 1000).toISOString(), updated_at: new Date().toISOString(),
      }).eq("company_id", row.company_id);
    } catch (e) {
      console.warn(`instagram refresh ${row.company_id}: ${e instanceof Error ? e.message : "error"}`);
    }
  }
}

Deno.serve(withSentry("ugc-engine", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");

  if (action === "tick") {
    const secret = env("UGC_CRON_SECRET");
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!secret || !constantTimeEqual(token, secret)) return json({ error: "forbidden" }, 403);
    const db = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    await refreshTokens(db);
    await tick({ store: supabaseStore(db), media: media(), fetch, now: Date.now, log: (m) => console.warn(m) });
    return json({ ok: true });
  }

  const ctx = await socialAuth(req);
  if (ctx instanceof Response) return ctx;
  const { db, companyId, userId } = ctx;

  if (action === "status") {
    const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
    const [{ data: ig }, { data: budget }, { data: spend }] = await Promise.all([
      db.from("ugc_instagram").select("username,expires_at").eq("company_id", companyId).maybeSingle(),
      db.from("ugc_budgets").select("monthly_cap_cents").eq("company_id", companyId).maybeSingle(),
      db.from("ugc_spend").select("cents").eq("company_id", companyId).gte("created_at", month),
    ]);
    return json({
      engine_ready: !!media(),
      instagram_ready: !!instagramApp(),
      instagram: ig ? { username: ig.username, expired: Date.parse(ig.expires_at) < Date.now() } : null,
      cap_cents: budget?.monthly_cap_cents ?? 0,
      used_cents: (spend ?? []).reduce((sum: number, r: { cents: number }) => sum + r.cents, 0),
    });
  }

  if (action === "queue_render" || action === "generate_presenter") {
    if (!hasAny(ctx, APPROVER_ROLES)) return forbidden();
    const gate = await requireActiveCompany(companyId);
    if (gate) return gate;
    const m = media();
    if (!m) return json({ error: "provider_not_configured" }, 503);

    if (action === "queue_render") {
      const { data: item } = await db.from("ugc_items").select("id,version,script,voice_path")
        .eq("id", String(body.item_id ?? "")).eq("company_id", companyId).maybeSingle();
      if (!item) return json({ error: "not_found" }, 404);
      let plan;
      try {
        plan = renderPlan(item.script, !!item.voice_path);
      } catch {
        return json({ error: "ugc_script_too_long" }, 409);
      }
      const { error } = await db.rpc("ugc_queue_render", {
        p_company: companyId, p_item: item.id, p_version: item.version, p_presenter: String(body.presenter_id ?? ""),
        p_model: plan.model, p_seconds: plan.seconds, p_cents: plan.cents,
      });
      if (error) return json({ error: error.message }, 409);
      return json({ ok: true, estimated_cents: plan.cents });
    }

    const name = String(body.name ?? "").trim().slice(0, 80);
    if (!name) return json({ error: "name_missing" }, 400);
    const { data: spendId, error } = await db.rpc("ugc_reserve_spend", { p_company: companyId, p_cents: IMAGE_CENTS, p_kind: "image" });
    if (error) throw new Error(error.message);
    if (!spendId) return json({ error: "ugc_over_budget" }, 409);
    try {
      const image = await generatePortrait(m, String(body.description ?? ""));
      const path = `${companyId}/faces/${crypto.randomUUID()}.${image.mime === "image/png" ? "png" : "jpg"}`;
      const up = await db.storage.from("ugc").upload(path, image.bytes, { contentType: image.mime });
      if (up.error) throw new Error(up.error.message);
      const ins = await db.from("ugc_presenters").insert({ company_id: companyId, name, portrait_path: path, source: "generated" });
      if (ins.error) throw new Error(ins.error.message);
      return json({ ok: true });
    } catch (e) {
      if (e instanceof MediaError && e.rejected) await db.from("ugc_spend").update({ cents: 0 }).eq("id", spendId);
      return json({ error: e instanceof Error ? e.message : "generation_failed" }, 502);
    }
  }

  // Deletes the picture of a face that has been withdrawn (ugc_revoke_presenter).
  if (action === "erase_portrait") {
    const { data: face } = await db.from("ugc_presenters").select("portrait_path,owner_user_id,revoked_at")
      .eq("id", String(body.presenter_id ?? "")).eq("company_id", companyId).maybeSingle();
    if (!face?.revoked_at) return json({ error: "not_found" }, 404);
    if (face.owner_user_id !== userId && !hasAny(ctx, ADMIN_ROLES)) return forbidden();
    const { error } = await db.storage.from("ugc").remove([face.portrait_path]);
    if (error) return json({ error: "erase_failed" }, 502);
    return json({ ok: true });
  }

  if (!["connect_start", "connect_finish", "disconnect"].includes(action)) return json({ error: "unknown_action" }, 400);
  if (!hasAny(ctx, ADMIN_ROLES)) return forbidden();

  if (action === "disconnect") {
    await db.from("ugc_publications").update({ status: "cancelled", error: "instagram_disconnected" })
      .eq("company_id", companyId).in("status", ["scheduled", "processing"]);
    const { error } = await db.from("ugc_instagram").delete().eq("company_id", companyId);
    if (error) throw new Error(error.message);
    return json({ ok: true });
  }

  const app = instagramApp();
  if (!app) return json({ error: "instagram_not_configured" }, 503);

  if (action === "connect_start") {
    const state = crypto.randomUUID() + crypto.randomUUID();
    const { error } = await db.from("ugc_oauth_states").insert({ state_hash: await sha256Hex(state), company_id: companyId, user_id: userId });
    if (error) throw new Error(error.message);
    return json({ url: authorizeUrl(app, state) });
  }

  // The state is single-use and only valid for the person who started it.
  const { data: started } = await db.from("ugc_oauth_states").delete()
    .eq("state_hash", await sha256Hex(String(body.state ?? ""))).eq("user_id", userId).eq("company_id", companyId)
    .gt("expires_at", new Date().toISOString()).select("state_hash").maybeSingle();
  if (!started) return json({ error: "state_invalid" }, 400);
  try {
    const account = await connect(fetch, app, String(body.code ?? ""));
    const sealed = await seal(account.token, keyRingFromEnv(env));
    const { error } = await db.from("ugc_instagram").upsert({
      company_id: companyId, ig_user_id: account.userId, username: account.username,
      token_ciphertext: sealed.ciphertext, token_iv: sealed.iv, token_key_version: sealed.key_version,
      expires_at: new Date(Date.now() + account.expiresIn * 1000).toISOString(), connected_by: userId, updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
    // videos released to a previous account need a new release
    await db.from("ugc_publications").update({ status: "cancelled", error: "instagram_changed" })
      .eq("company_id", companyId).neq("ig_user_id", account.userId).in("status", ["scheduled", "processing"]);
    return json({ ok: true, username: account.username });
  } catch (e) {
    if (!(e instanceof InstagramError)) throw e;
    return json({ error: e.message }, 502);
  }
}));
