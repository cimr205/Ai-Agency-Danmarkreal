// Social account connections through OpenPost (Instagram Business/Creator,
// TikTok) and the UGCdrop sign-in. One endpoint, action-based:
//
//   status            readiness (BLOCKED reasons), accounts, policies, settings
//   set_workspace     link a company to its OpenPost workspace (platform operator)
//   start             OpenPost OAuth URL for instagram|tiktok (admin)
//   complete          OAuth return: finish account selection + sync accounts
//   sync              re-read accounts from OpenPost
//   disconnect        disconnect (or revoke the grant of) one account (admin)
//   ugcdrop_start / ugcdrop_complete / ugcdrop_tools / ugcdrop_disconnect
//
// Platform OAuth runs at the official Instagram/Meta and TikTok endpoints via
// OpenPost's provider apps; no scraping, cookies or browser automation.

import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { DEFAULT_POLICY, SOCIAL_PLATFORMS, type SocialPlatform } from "../_shared/social/types.ts";
import { ProviderError } from "../_shared/social/openpost.ts";
import { readiness } from "../_shared/social/readiness.ts";
import { seal, unseal } from "../_shared/social/crypto.ts";
import { discoverAuthServer, exchangeToken, McpError, pkcePair } from "../_shared/social/ugcdrop.ts";
import {
  ADMIN_ROLES, blockedResponse, claudeConfig, env, forbidden, hasAny, json, keyRing, openPost, socialAuth,
  storeUgcdropTokens, ugcdropClient, ugcdropUrl, type SocialCtx,
} from "../_shared/socialEdge.ts";
import { OPENPOST_NOT_CONFIGURED, OPENPOST_WORKSPACE_MISSING } from "../_shared/social/readiness.ts";

// Raised by the social_accounts_limit trigger.
const ACCOUNT_LIMIT_SQLSTATE = "P0A10";
const ACCOUNT_LIMIT = 10;

const isPlatform = (p: unknown): p is SocialPlatform => typeof p === "string" && (SOCIAL_PLATFORMS as readonly string[]).includes(p);

async function workspaceOf(ctx: SocialCtx): Promise<string | null> {
  const { data } = await ctx.db.from("social_openpost_workspaces").select("openpost_workspace_id").eq("company_id", ctx.companyId).maybeSingle();
  return data?.openpost_workspace_id ?? null;
}

function providerFailure(e: unknown): Response {
  if (e instanceof ProviderError) {
    const status = e.kind === "auth" ? 502 : e.kind === "rate_limited" ? 429 : e.kind === "timeout" ? 504 : e.kind === "readiness" || e.kind === "forbidden" ? 409 : 502;
    const body: Record<string, unknown> = { error: "openpost_error", kind: e.kind, code: e.code, provider_request_id: e.requestId };
    if (e.kind === "auth") body.message_da = "OpenPost afviste API-tokenet (udløbet eller tilbagekaldt). Opret et nyt OPENPOST_API_TOKEN.";
    if (e.kind === "readiness") body.message_da = "OpenPost/platformen er ikke klar (app-review, TikTok-audit eller kontotype). Se OpenPost-fejlkoden.";
    const headers: Record<string, string> = {};
    if (e.retryAfterMs) headers["Retry-After"] = String(Math.ceil(e.retryAfterMs / 1000));
    return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", ...headers } });
  }
  console.error("social-connect failed", e instanceof Error ? e.message : String(e));
  return json({ error: "internal_error" }, 500);
}

async function syncAccounts(ctx: SocialCtx, workspaceId: string) {
  const op = openPost()!;
  const remote = (await op.listAccounts(workspaceId)).filter((a) => isPlatform(a.platform));
  const seen = new Set(remote.map((a) => a.id));
  // Accounts removed in OpenPost are disconnected first, so their slots are free for new ones.
  const { data: local, error: localError } = await ctx.db.from("social_accounts").select("id,external_account_id,status").eq("company_id", ctx.companyId);
  if (localError) throw new Error(localError.message);
  for (const l of local ?? []) {
    if (!seen.has(l.external_account_id) && l.status !== "disconnected") {
      const { error } = await ctx.db.from("social_accounts").update({ status: "disconnected", disconnected_at: new Date().toISOString() }).eq("id", l.id).eq("company_id", ctx.companyId);
      if (error) throw new Error(error.message);
    }
  }
  // Accounts already here go first: a new one never takes an existing account's slot.
  const known = new Set((local ?? []).filter((l: { status: string }) => l.status !== "disconnected").map((l: { external_account_id: string }) => l.external_account_id));
  remote.sort((a, b) => Number(known.has(b.id)) - Number(known.has(a.id)));
  let skipped = 0;
  for (const a of remote) {
    const { data: row, error } = await ctx.db.from("social_accounts").upsert({
      company_id: ctx.companyId, provider: "openpost", platform: a.platform, external_account_id: a.id,
      username: a.account_username, avatar_url: a.account_avatar_url,
      status: a.is_active ? "connected" : "needs_reauth", disconnected_at: null, connected_by: ctx.userId,
    }, { onConflict: "company_id,external_account_id" }).select("id").single();
    if (error?.code === ACCOUNT_LIMIT_SQLSTATE) { skipped++; continue; }
    if (error) throw new Error(error.message);
    await ctx.db.from("social_automation_policies").upsert({ social_account_id: row.id, company_id: ctx.companyId, ...DEFAULT_POLICY }, { onConflict: "social_account_id", ignoreDuplicates: true });
  }
  return { accounts: remote.length - skipped, skipped_over_limit: skipped };
}

async function status(ctx: SocialCtx) {
  const [accounts, policies, settings, cred, workspace] = await Promise.all([
    ctx.db.from("social_accounts").select("id,platform,username,avatar_url,status,first_publish_approved_at,connected_at").eq("company_id", ctx.companyId).order("connected_at"),
    ctx.db.from("social_automation_policies").select("*").eq("company_id", ctx.companyId),
    ctx.db.from("social_settings").select("emergency_stop,brand_language").eq("company_id", ctx.companyId).maybeSingle(),
    ctx.db.from("social_provider_credentials").select("status,expires_at,updated_at").eq("company_id", ctx.companyId).eq("provider", "ugcdrop").maybeSingle(),
    workspaceOf(ctx),
  ]);
  const list = (accounts.data ?? []) as Array<{ platform: SocialPlatform; status: string }>;
  const connected = Object.fromEntries(SOCIAL_PLATFORMS.map((p) => [p, 0])) as Record<SocialPlatform, number>;
  for (const a of list) if (a.status === "connected") connected[a.platform]++;
  const r = readiness({
    openpostConfigured: !!openPost(),
    workspaceMapped: !!workspace,
    claudeConfigured: !!claudeConfig(),
    ugcdropConnected: cred.data?.status === "connected",
    ugcdropToolConfigured: !!env("UGCDROP_ASSET_TOOL"),
    connected,
    emergencyStop: !!settings.data?.emergency_stop,
  });
  return json({
    readiness: r,
    openpost_workspace_id: ctx.roles.has("system_admin") ? workspace : null,
    account_limit: ACCOUNT_LIMIT,
    accounts: list,
    policies: policies.data ?? [],
    settings: settings.data ?? { emergency_stop: false, brand_language: "da" },
    ugcdrop: cred.data ? { status: cred.data.status, expires_at: cred.data.expires_at } : null,
    roles: [...ctx.roles],
  });
}

Deno.serve(withSentry("social-connect", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ctx = await socialAuth(req);
  if (ctx instanceof Response) return ctx;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const action = String(body.action ?? "status");
  const admin = hasAny(ctx, ADMIN_ROLES);

  try {
    if (action === "status") return await status(ctx);

    // ---- UGCdrop sign-in (MCP OAuth 2.1 + PKCE) ----------------------------
    if (action.startsWith("ugcdrop_")) {
      if (!admin) return forbidden();
      if (!Object.keys(keyRing()).length) {
        return blockedResponse([{ code: "ugcdrop_not_connected", da: "SOCIAL_TOKEN_ENCRYPTION_KEY mangler, så UGCdrop-tokens kan ikke gemmes krypteret.", en: "SOCIAL_TOKEN_ENCRYPTION_KEY is missing, so UGCdrop tokens cannot be stored encrypted." }]);
      }
      const redirectUri = env("UGCDROP_REDIRECT_URI");
      if (action === "ugcdrop_start") {
        if (!redirectUri) return blockedResponse([{ code: "ugcdrop_not_connected", da: "UGCDROP_REDIRECT_URI er ikke sat (fx https://www.aiagencydanmark.dk/da/app/marketing/social?ugcdrop=callback).", en: "UGCDROP_REDIRECT_URI is not set." }]);
        const server = await discoverAuthServer(ugcdropUrl(), { fetch });
        let clientId = env("UGCDROP_OAUTH_CLIENT_ID") ?? "";
        if (!clientId) {
          if (!server.registration_endpoint) return blockedResponse([{ code: "ugcdrop_not_connected", da: "UGCdrop tilbyder ikke dynamisk klientregistrering. Sæt UGCDROP_OAUTH_CLIENT_ID fra UGCdrop.", en: "UGCdrop does not offer dynamic client registration. Set UGCDROP_OAUTH_CLIENT_ID from UGCdrop." }]);
          const reg = await fetch(server.registration_endpoint, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ client_name: "AI Agency Danmark", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
          });
          const regBody = await reg.json().catch(() => ({}));
          if (!reg.ok || !regBody.client_id) return json({ error: "ugcdrop_registration_failed", status: reg.status }, 502);
          clientId = regBody.client_id;
        }
        const stateId = crypto.randomUUID();
        const { error } = await ctx.db.from("oauth_states").insert({ id: stateId, company_id: ctx.companyId, provider: "ugcdrop", created_by: ctx.userId, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
        if (error) throw new Error(error.message);
        const { verifier, challenge } = await pkcePair();
        const sealed = await seal(verifier, keyRing());
        await ctx.db.from("social_oauth_pending").insert({ state_id: stateId, verifier_ciphertext: sealed.ciphertext, verifier_iv: sealed.iv, key_version: sealed.key_version, oauth_client_id: clientId, redirect_uri: redirectUri });
        const u = new URL(server.authorization_endpoint);
        u.searchParams.set("response_type", "code");
        u.searchParams.set("client_id", clientId);
        u.searchParams.set("redirect_uri", redirectUri);
        u.searchParams.set("state", stateId);
        u.searchParams.set("code_challenge", challenge);
        u.searchParams.set("code_challenge_method", "S256");
        u.searchParams.set("resource", ugcdropUrl());
        return json({ authorization_url: u.toString(), expires_in: 600 });
      }
      if (action === "ugcdrop_complete") {
        const state = String(body.state ?? "");
        const code = String(body.code ?? "");
        if (!state || !code) return json({ error: "Missing code or state" }, 400);
        const { data: consumed } = await ctx.db.from("oauth_states").update({ consumed_at: new Date().toISOString() })
          .eq("id", state).eq("provider", "ugcdrop").eq("company_id", ctx.companyId).eq("created_by", ctx.userId)
          .is("consumed_at", null).gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
        if (!consumed) return json({ error: "Invalid, expired or already used OAuth state" }, 400);
        const { data: pending } = await ctx.db.from("social_oauth_pending").select("*").eq("state_id", state).maybeSingle();
        if (!pending) return json({ error: "OAuth session not found" }, 400);
        const verifier = await unseal({ ciphertext: pending.verifier_ciphertext, iv: pending.verifier_iv, key_version: pending.key_version }, keyRing());
        const server = await discoverAuthServer(ugcdropUrl(), { fetch });
        try {
          const tokens = await exchangeToken(server, { grant_type: "authorization_code", code, redirect_uri: pending.redirect_uri, client_id: pending.oauth_client_id, code_verifier: verifier, resource: ugcdropUrl() }, { fetch });
          await storeUgcdropTokens(ctx.db, ctx.companyId, tokens, pending.oauth_client_id, ctx.userId);
        } finally {
          await ctx.db.from("social_oauth_pending").delete().eq("state_id", state);
        }
        return json({ success: true, status: "connected" });
      }
      if (action === "ugcdrop_tools") {
        const c = await ugcdropClient(ctx.db, ctx.companyId).catch((e) => (e instanceof McpError && e.authRequired ? null : Promise.reject(e)));
        if (!c) return blockedResponse([{ code: "ugcdrop_not_connected", da: "UGCdrop er ikke forbundet eller login er udløbet.", en: "UGCdrop is not connected or the sign-in expired." }]);
        const tools = await c.listTools();
        return json({ tools: tools.map((t) => ({ name: t.name, description: t.description ?? null })), configured_asset_tool: env("UGCDROP_ASSET_TOOL") ?? null });
      }
      if (action === "ugcdrop_disconnect") {
        await ctx.db.from("social_provider_credentials").delete().eq("company_id", ctx.companyId).eq("provider", "ugcdrop");
        return json({ success: true });
      }
      return json({ error: "Unknown action" }, 400);
    }

    // ---- OpenPost --------------------------------------------------------------
    const op = openPost();
    if (!op) return blockedResponse([OPENPOST_NOT_CONFIGURED]);

    if (action === "set_workspace") {
      // Every workspace on the shared OpenPost token is visible here, so only the
      // platform operator may decide which company gets which one.
      if (!ctx.roles.has("system_admin")) return forbidden();
      const id = String(body.openpost_workspace_id ?? "").trim();
      const companyId = String(body.company_id ?? "").trim() || ctx.companyId;
      if (!id) return json({ error: "openpost_workspace_id required" }, 400);
      const workspaces = await op.listWorkspaces();
      if (!workspaces.some((w) => w.id === id)) return json({ error: "OpenPost workspace not found for this API token" }, 404);
      // A company with live accounts keeps its workspace: they belong to the old one.
      const { data: current, error: currentError } = await ctx.db.from("social_openpost_workspaces").select("openpost_workspace_id").eq("company_id", companyId).maybeSingle();
      if (currentError) throw new Error(currentError.message);
      if (current && current.openpost_workspace_id !== id) {
        const { count, error: countError } = await ctx.db.from("social_accounts").select("id", { count: "exact", head: true }).eq("company_id", companyId).neq("status", "disconnected");
        if (countError) throw new Error(countError.message);
        if (count) return json({ error: "Disconnect this company's accounts before changing its workspace" }, 409);
      }
      const { error } = await ctx.db.from("social_openpost_workspaces").upsert({ company_id: companyId, openpost_workspace_id: id }, { onConflict: "company_id" });
      // unique(openpost_workspace_id): a workspace can never be shared by two tenants.
      if (error) return json({ error: "That OpenPost workspace is already linked to another company" }, 409);
      return json({ success: true });
    }

    const workspaceId = await workspaceOf(ctx);
    if (!workspaceId) return blockedResponse([OPENPOST_WORKSPACE_MISSING]);

    if (action === "start") {
      if (!admin) return forbidden();
      if (!isPlatform(body.platform)) return json({ error: "Unsupported platform" }, 400);
      const mode = body.connection_mode === "instagram_login" ? "instagram_login" : "oauth";
      const stateId = crypto.randomUUID();
      const { error } = await ctx.db.from("oauth_states").insert({ id: stateId, company_id: ctx.companyId, provider: `openpost:${body.platform}`, created_by: ctx.userId, expires_at: new Date(Date.now() + 30 * 60_000).toISOString() });
      if (error) throw new Error(error.message);
      const url = await op.getAuthUrl(body.platform, workspaceId, { connectionMode: mode });
      return json({ authorization_url: url, state: stateId, expires_in: 1800 });
    }

    if (action === "complete") {
      if (!admin) return forbidden();
      const state = String(body.state ?? "");
      const { data: st } = await ctx.db.from("oauth_states").select("id,provider").eq("id", state).eq("company_id", ctx.companyId)
        .eq("created_by", ctx.userId).like("provider", "openpost:%").is("consumed_at", null).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (!st) return json({ error: "Invalid or expired connection session" }, 400);
      const connectionId = typeof body.connection_id === "string" ? body.connection_id : null;
      if (connectionId) {
        const sel = await op.getAccountSelection(connectionId);
        if (sel.workspace_id !== workspaceId) return json({ error: "OAuth tenant mismatch" }, 403);
        if (sel.platform !== st.provider.split(":")[1]) return json({ error: "Platform mismatch" }, 400);
        const ids = Array.isArray(body.selection_ids) ? body.selection_ids.map(String) : [];
        if (!ids.length) return json({ selection: { platform: sel.platform, expires_at: sel.expires_at, options: sel.options } });
        await op.completeAccountSelection(connectionId, ids);
      }
      await ctx.db.from("oauth_states").update({ consumed_at: new Date().toISOString() }).eq("id", state).is("consumed_at", null);
      return json({ success: true, ...await syncAccounts(ctx, workspaceId) });
    }

    if (action === "sync") {
      return json({ success: true, ...await syncAccounts(ctx, workspaceId) });
    }

    if (action === "disconnect") {
      if (!admin) return forbidden();
      const { data: acc } = await ctx.db.from("social_accounts").select("id,external_account_id").eq("id", String(body.account_id ?? "")).eq("company_id", ctx.companyId).maybeSingle();
      if (!acc) return json({ error: "Account not found" }, 404);
      try {
        if (body.revoke === true) await op.revokeAccountGrant(acc.external_account_id);
        else await op.disconnectAccount(acc.external_account_id);
      } catch (e) {
        if (!(e instanceof ProviderError && e.kind === "not_found")) throw e; // already gone at OpenPost
      }
      await ctx.db.from("social_accounts").update({ status: "disconnected", disconnected_at: new Date().toISOString() }).eq("id", acc.id).eq("company_id", ctx.companyId);
      await ctx.db.from("social_posts").update({ status: "cancelled", last_error: "account disconnected" })
        .eq("company_id", ctx.companyId).eq("social_account_id", acc.id).in("status", ["draft", "awaiting_approval", "approved", "failed", "blocked"]);
      return json({ success: true, revoked: body.revoke === true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return providerFailure(e);
  }
}));
