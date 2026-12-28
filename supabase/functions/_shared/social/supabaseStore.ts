// Store implementation on Supabase (service role). Every query filters on
// company_id explicitly: the service role bypasses RLS, so tenant isolation
// in edge functions must not depend on it.

import { REASONS } from "./policy.ts";
import type { BlockedReason, SocialPost } from "./types.ts";
import { RETRY_LEASE_MS, type ClaimResult, type PostEvent, type Store } from "./worker.ts";

// Minimal structural type so this file has no supabase-js import.
// deno-lint-ignore no-explicit-any
export type Db = any;

const CODE_REASON: Record<string, BlockedReason> = {
  emergency_stop: REASONS.emergency_stop,
  account_paused: REASONS.account_paused,
  account_not_connected: REASONS.account_not_connected,
  account_needs_reauth: REASONS.account_needs_reauth,
  first_publish_needs_approval: REASONS.first_publish_needs_approval,
  daily_limit: REASONS.daily_limit,
  min_gap: REASONS.min_gap,
};

export function reasonForCode(code: string | null | undefined): BlockedReason | null {
  return code ? CODE_REASON[code] ?? null : null;
}

const POST_COLUMNS = "id,company_id,social_account_id,platform,status,caption,hashtags,cta,scheduled_for,media_url,media_mime,idempotency_key,payload_hash,approval_required,approved_at,openpost_publication_id,openpost_revision,openpost_media_id,attempt_count,next_attempt_at,external_post_id,external_url,last_error_code,last_error";

// Columns the worker may change. Anything else in a patch is dropped.
const WRITABLE = new Set([
  "status", "openpost_media_id", "openpost_publication_id", "openpost_revision", "external_post_id", "external_url",
  "attempt_count", "next_attempt_at", "last_error_code", "last_error", "last_synced_at",
]);

export class SupabaseStore implements Store {
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  async getPost(companyId: string, postId: string): Promise<SocialPost | null> {
    const { data, error } = await this.db.from("social_posts").select(POST_COLUMNS).eq("id", postId).eq("company_id", companyId).maybeSingle();
    if (error) throw new Error(error.message);
    return data as SocialPost | null;
  }

  async claimForPublish(companyId: string, postId: string): Promise<ClaimResult> {
    const { data, error } = await this.db.rpc("social_claim_post_for_publish", { p_company_id: companyId, p_post_id: postId });
    if (error) throw new Error(error.message);
    const r = data as { ok: boolean; code?: string; status?: string | null; post?: SocialPost };
    if (r.ok && r.post) return { ok: true, post: r.post };
    return { ok: false, reason: reasonForCode(r.code), status: (r.status ?? null) as SocialPost["status"] | null };
  }

  async updatePost(companyId: string, postId: string, patch: Partial<SocialPost>): Promise<void> {
    const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => WRITABLE.has(k)));
    if (!Object.keys(clean).length) return;
    const { error } = await this.db.from("social_posts").update(clean).eq("id", postId).eq("company_id", companyId);
    if (error) throw new Error(error.message);
  }

  async claimRetry(companyId: string, postId: string, seenAttempts: number, now: Date): Promise<boolean> {
    // next_attempt_at is otherwise only read for 'failed' posts, so on a scheduled post it serves as the lease.
    const { data, error } = await this.db.from("social_posts")
      .update({ attempt_count: seenAttempts + 1, next_attempt_at: new Date(now.getTime() + RETRY_LEASE_MS).toISOString() })
      .eq("id", postId).eq("company_id", companyId).eq("attempt_count", seenAttempts)
      .or(`next_attempt_at.is.null,next_attempt_at.lte.${now.toISOString()}`).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    return !!data;
  }

  async logEvent(companyId: string, postId: string, e: PostEvent): Promise<void> {
    const { error } = await this.db.from("social_post_events").insert({
      company_id: companyId, post_id: postId, event: e.event, from_status: e.from_status ?? null, to_status: e.to_status ?? null,
      actor_kind: e.actor_kind, actor_user_id: e.actor_user_id ?? null, provider_request_id: e.provider_request_id ?? null,
      detail: redact(e.detail ?? {}),
    });
    if (error) console.error("social_post_events insert failed", error.message);
  }

  async workspaceId(companyId: string): Promise<string | null> {
    const { data } = await this.db.from("social_openpost_workspaces").select("openpost_workspace_id").eq("company_id", companyId).maybeSingle();
    return data?.openpost_workspace_id ?? null;
  }

  async accountExternalId(companyId: string, accountId: string): Promise<string | null> {
    const { data } = await this.db.from("social_accounts").select("external_account_id").eq("id", accountId).eq("company_id", companyId).maybeSingle();
    return data?.external_account_id ?? null;
  }
}

const SECRET_KEY = /token|secret|authorization|password|cookie|code_verifier|refresh/i;

/** Drops anything that looks like a credential before it reaches the audit log. */
export function redact(detail: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (SECRET_KEY.test(k)) continue;
    if (typeof v === "string" && /^(Bearer\s|sk-|eyJ)/.test(v)) continue;
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? redact(v as Record<string, unknown>) : v;
  }
  return out;
}
