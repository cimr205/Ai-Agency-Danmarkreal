// Deno-only glue shared by the social-* edge functions: auth, roles, env,
// adapters. The portable logic lives in _shared/social/ (unit-tested).

import { requireCompanyAuth } from "./auth.ts";
import { corsHeaders } from "./cors.ts";
import { claudeConfigFromEnv } from "./social/claude.ts";
import { keyRingFromEnv, seal, unseal } from "./social/crypto.ts";
import { OpenPostAdapter, openPostConfigFromEnv } from "./social/openpost.ts";
import { SupabaseStore } from "./social/supabaseStore.ts";
import { discoverAuthServer, exchangeToken, McpClient, UGCDROP_MCP_URL } from "./social/ugcdrop.ts";
import type { WorkerDeps } from "./social/worker.ts";

export const env = (k: string) => Deno.env.get(k);

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

export type Role = "owner" | "company_admin" | "manager" | "employee" | "readonly" | "partner" | "system_admin";
export const ADMIN_ROLES: Role[] = ["owner", "company_admin", "system_admin"];
export const APPROVER_ROLES: Role[] = ["owner", "company_admin", "manager", "system_admin"];
export const COMPOSER_ROLES: Role[] = ["owner", "company_admin", "manager", "employee", "system_admin"];

// deno-lint-ignore no-explicit-any
export type Db = any;

export interface SocialCtx { db: Db; userId: string; companyId: string; roles: Set<Role> }

export async function socialAuth(req: Request): Promise<SocialCtx | Response> {
  const ctx = await requireCompanyAuth(req);
  if (ctx instanceof Response) return ctx;
  // requireCompanyAuth reads the profile alone; a deactivated employee has no company here.
  const { data: activeCompany, error } = await ctx.supabase.rpc("get_user_company_id", { _user_id: ctx.user.id });
  if (error || activeCompany !== ctx.companyId) return json({ error: "No active company membership" }, 403);
  // Same rule as public.has_role(): a role counts only in the user's own company (system_admin is global).
  const { data } = await ctx.supabase.from("user_roles").select("role,company_id").eq("user_id", ctx.user.id);
  const roles = new Set<Role>(
    (data ?? [])
      .filter((r: { role: Role; company_id: string | null }) => r.role === "system_admin" || r.company_id === ctx.companyId)
      .map((r: { role: Role }) => r.role),
  );
  return { db: ctx.supabase, userId: ctx.user.id, companyId: ctx.companyId, roles };
}

export function hasAny(ctx: SocialCtx, allowed: Role[]): boolean {
  return allowed.some((r) => ctx.roles.has(r));
}

export function forbidden(): Response {
  return json({ error: "forbidden", message_da: "Din rolle må ikke udføre denne handling.", message_en: "Your role may not perform this action." }, 403);
}

export function blockedResponse(reasons: Array<{ code: string; da: string; en: string }>, status = 409): Response {
  return json({ status: "BLOCKED", blocked: reasons }, status);
}

export function openPost(): OpenPostAdapter | null {
  const cfg = openPostConfigFromEnv(env);
  return cfg ? new OpenPostAdapter(cfg, { fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now }) : null;
}

export const claudeConfig = () => claudeConfigFromEnv(env);
export const keyRing = () => keyRingFromEnv(env);
export const ugcdropUrl = () => env("UGCDROP_MCP_URL") ?? UGCDROP_MCP_URL;

const MAX_MEDIA_BYTES = () => Number(env("SOCIAL_MAX_MEDIA_BYTES")) || 200 * 1024 * 1024;

/** Downloads an asset for upload to OpenPost. https only, size-capped. */
export async function fetchMedia(url: string): Promise<Uint8Array> {
  if (!/^https:\/\//.test(url)) throw new Error("Media URL must be https");
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Media download failed (${res.status})`);
  const len = Number(res.headers.get("content-length"));
  if (len && len > MAX_MEDIA_BYTES()) throw new Error("Media file is larger than SOCIAL_MAX_MEDIA_BYTES");
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_MEDIA_BYTES()) throw new Error("Media file is larger than SOCIAL_MAX_MEDIA_BYTES");
  return buf;
}

/** Campaign files are private; the DB only allows the company's own path on such a post. */
async function campaignMedia(db: Db, url: string): Promise<Uint8Array> {
  if (!url.startsWith("content-media:")) return await fetchMedia(url);
  const { data, error } = await db.storage.from("content-media").download(url.slice("content-media:".length));
  if (error || !data) throw new Error("The uploaded file was not found");
  return new Uint8Array(await data.arrayBuffer());
}

export function workerDeps(db: Db, actor: WorkerDeps["actor"]): WorkerDeps | null {
  const publisher = openPost();
  if (!publisher) return null;
  return { store: new SupabaseStore(db), publisher, fetchMedia: (url) => campaignMedia(db, url), now: () => new Date(), actor };
}

/** Returns a live UGCdrop access token for the tenant, refreshing it when expired. null = not connected / needs re-auth. */
export async function ugcdropToken(db: Db, companyId: string): Promise<string | null> {
  const { data: row } = await db.from("social_provider_credentials").select("*").eq("company_id", companyId).eq("provider", "ugcdrop").maybeSingle();
  if (!row || row.status !== "connected") return null;
  const ring = keyRing();
  const fresh = !row.expires_at || Date.parse(row.expires_at) > Date.now() + 60_000;
  if (fresh) return await unseal({ ciphertext: row.access_ciphertext, iv: row.access_iv, key_version: row.key_version }, ring);
  if (!row.refresh_ciphertext || !row.oauth_client_id) {
    await db.from("social_provider_credentials").update({ status: "needs_reauth", updated_at: new Date().toISOString() }).eq("company_id", companyId).eq("provider", "ugcdrop");
    return null;
  }
  try {
    const refresh = await unseal({ ciphertext: row.refresh_ciphertext, iv: row.refresh_iv, key_version: row.key_version }, ring);
    const server = await discoverAuthServer(ugcdropUrl(), { fetch });
    const t = await exchangeToken(server, { grant_type: "refresh_token", refresh_token: refresh, client_id: row.oauth_client_id }, { fetch });
    await storeUgcdropTokens(db, companyId, t, row.oauth_client_id, row.connected_by);
    return t.access_token;
  } catch (e) {
    console.warn("ugcdrop refresh failed", e instanceof Error ? e.message : String(e));
    await db.from("social_provider_credentials").update({ status: "needs_reauth", updated_at: new Date().toISOString() }).eq("company_id", companyId).eq("provider", "ugcdrop");
    return null;
  }
}

export async function storeUgcdropTokens(db: Db, companyId: string, t: { access_token: string; refresh_token?: string; expires_in?: number; scope?: string }, clientId: string, userId: string | null) {
  const ring = keyRing();
  const access = await seal(t.access_token, ring);
  const refresh = t.refresh_token ? await seal(t.refresh_token, ring) : null;
  const { error } = await db.from("social_provider_credentials").upsert({
    company_id: companyId, provider: "ugcdrop",
    access_ciphertext: access.ciphertext, access_iv: access.iv,
    refresh_ciphertext: refresh?.ciphertext ?? null, refresh_iv: refresh?.iv ?? null,
    key_version: access.key_version, oauth_client_id: clientId, scopes: t.scope ?? null,
    expires_at: t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null,
    status: "connected", connected_by: userId, updated_at: new Date().toISOString(),
  }, { onConflict: "company_id,provider" });
  if (error) throw new Error(error.message);
}

export async function ugcdropClient(db: Db, companyId: string): Promise<McpClient | null> {
  const token = await ugcdropToken(db, companyId);
  if (!token) return null;
  const c = new McpClient(ugcdropUrl(), token, { fetch });
  await c.initialize();
  return c;
}
