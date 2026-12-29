// Approval + publishing controls for social posts.
//
//   approve        { post_id, payload_hash }  approver roles; binds approval to the exact payload
//   publish        { post_id }                send an approved post to OpenPost (idempotent)
//   retry          { post_id }                re-queue a failed post (approver roles)
//   cancel         { post_id }
//   set_policy     { social_account_id, mode, paused, max_posts_per_day, ... }   admin
//   emergency_stop { on: boolean }            on: approver roles; off: admin

import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { OPENPOST_NOT_CONFIGURED } from "../_shared/social/readiness.ts";
import { publishPost } from "../_shared/social/worker.ts";
import { ADMIN_ROLES, APPROVER_ROLES, blockedResponse, forbidden, hasAny, json, socialAuth, workerDeps, type SocialCtx } from "../_shared/socialEdge.ts";

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function validTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

async function event(ctx: SocialCtx, postId: string, e: { event: string; from?: string | null; to?: string | null; detail?: Record<string, unknown> }) {
  await ctx.db.from("social_post_events").insert({ company_id: ctx.companyId, post_id: postId, event: e.event, from_status: e.from ?? null, to_status: e.to ?? null, actor_kind: "user", actor_user_id: ctx.userId, detail: e.detail ?? {} });
}

Deno.serve(withSentry("social-publish", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ctx = await socialAuth(req);
  if (ctx instanceof Response) return ctx;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const action = String(body.action ?? "");

  try {
    if (action === "emergency_stop") {
      const on = body.on === true;
      if (on ? !hasAny(ctx, APPROVER_ROLES) : !hasAny(ctx, ADMIN_ROLES)) return forbidden();
      const { error } = await ctx.db.from("social_settings").upsert({ company_id: ctx.companyId, emergency_stop: on, emergency_stop_at: on ? new Date().toISOString() : null, emergency_stop_by: on ? ctx.userId : null, updated_at: new Date().toISOString() }, { onConflict: "company_id" });
      if (error) throw new Error(error.message);
      return json({ success: true, emergency_stop: on });
    }

    if (action === "set_policy") {
      if (!hasAny(ctx, ADMIN_ROLES)) return forbidden();
      const accountId = String(body.social_account_id ?? "");
      const { data: acc } = await ctx.db.from("social_accounts").select("id").eq("id", accountId).eq("company_id", ctx.companyId).maybeSingle();
      if (!acc) return json({ error: "Account not found" }, 404);
      const patch: Record<string, unknown> = { social_account_id: acc.id, company_id: ctx.companyId, updated_by: ctx.userId, updated_at: new Date().toISOString() };
      if (body.mode === "manual" || body.mode === "auto") patch.mode = body.mode;
      if (typeof body.paused === "boolean") patch.paused = body.paused;
      if (Number.isInteger(body.max_posts_per_day)) patch.max_posts_per_day = Math.min(25, Math.max(1, body.max_posts_per_day as number));
      if (Number.isInteger(body.min_minutes_between_posts)) patch.min_minutes_between_posts = Math.min(1440, Math.max(0, body.min_minutes_between_posts as number));
      if (typeof body.quiet_hours_start === "string" && HHMM.test(body.quiet_hours_start)) patch.quiet_hours_start = body.quiet_hours_start;
      if (typeof body.quiet_hours_end === "string" && HHMM.test(body.quiet_hours_end)) patch.quiet_hours_end = body.quiet_hours_end;
      if (typeof body.timezone === "string" && validTimezone(body.timezone)) patch.timezone = body.timezone;
      if (body.monthly_credit_cap === null || (Number.isInteger(body.monthly_credit_cap) && (body.monthly_credit_cap as number) >= 0)) patch.monthly_credit_cap = body.monthly_credit_cap;
      const { error } = await ctx.db.from("social_automation_policies").upsert(patch, { onConflict: "social_account_id" });
      if (error) throw new Error(error.message);
      return json({ success: true });
    }

    const postId = String(body.post_id ?? "");
    const { data: post } = await ctx.db.from("social_posts").select("id,status,payload_hash,social_account_id,unverified_claims").eq("id", postId).eq("company_id", ctx.companyId).maybeSingle();
    if (!post) return json({ error: "Post not found" }, 404);

    if (action === "approve") {
      if (!hasAny(ctx, APPROVER_ROLES)) return forbidden();
      if (!["awaiting_approval", "blocked", "draft"].includes(post.status)) return json({ error: `A ${post.status} post cannot be approved` }, 409);
      if (body.payload_hash !== post.payload_hash) return json({ error: "stale_payload", message_da: "Opslaget er ændret siden du så det. Genindlæs og godkend igen." }, 409);
      const now = new Date().toISOString();
      const { data: updated, error } = await ctx.db.from("social_posts").update({ status: "approved", approved_at: now, approved_by: ctx.userId, approved_payload_hash: post.payload_hash, last_error_code: null, last_error: null })
        .eq("id", post.id).eq("company_id", ctx.companyId).eq("payload_hash", post.payload_hash).in("status", ["awaiting_approval", "blocked", "draft"]).select("id").maybeSingle();
      if (error) throw new Error(error.message);
      if (!updated) return json({ error: "stale_payload" }, 409);
      // Unlocks AUTO for this account (the first post on an account is always human-approved).
      await ctx.db.from("social_accounts").update({ first_publish_approved_at: now, first_publish_approved_by: ctx.userId })
        .eq("id", post.social_account_id).eq("company_id", ctx.companyId).is("first_publish_approved_at", null);
      await event(ctx, post.id, { event: "post.approved", from: post.status, to: "approved", detail: { payload_hash: post.payload_hash, unverified_claims: (post.unverified_claims ?? []).length } });
      if (body.publish === false) return json({ success: true, status: "approved" });
      const deps = workerDeps(ctx.db, { kind: "user", userId: ctx.userId });
      if (!deps) return blockedResponse([OPENPOST_NOT_CONFIGURED]);
      return json({ success: true, publish: await publishPost(ctx.companyId, post.id, deps) });
    }

    if (action === "publish") {
      if (!hasAny(ctx, APPROVER_ROLES)) return forbidden();
      const deps = workerDeps(ctx.db, { kind: "user", userId: ctx.userId });
      if (!deps) return blockedResponse([OPENPOST_NOT_CONFIGURED]);
      return json(await publishPost(ctx.companyId, post.id, deps));
    }

    if (action === "retry") {
      if (!hasAny(ctx, APPROVER_ROLES)) return forbidden();
      if (!["failed", "blocked"].includes(post.status)) return json({ error: `A ${post.status} post cannot be retried` }, 409);
      // Back to approved only if it was approved for this exact payload; else it needs approval again.
      const { data: full } = await ctx.db.from("social_posts").select("approved_payload_hash").eq("id", post.id).eq("company_id", ctx.companyId).single();
      const to = full?.approved_payload_hash === post.payload_hash ? "approved" : "awaiting_approval";
      const { data: requeued, error } = await ctx.db.from("social_posts").update({ status: to, next_attempt_at: null }).eq("id", post.id).eq("company_id", ctx.companyId).eq("status", post.status).select("id").maybeSingle();
      if (error) throw new Error(error.message);
      if (!requeued) return json({ error: "changed_meanwhile" }, 409);
      await event(ctx, post.id, { event: "post.requeued", from: post.status, to });
      if (to !== "approved") return json({ success: true, status: to });
      const deps = workerDeps(ctx.db, { kind: "user", userId: ctx.userId });
      if (!deps) return blockedResponse([OPENPOST_NOT_CONFIGURED]);
      return json({ success: true, publish: await publishPost(ctx.companyId, post.id, deps) });
    }

    if (action === "cancel") {
      if (!hasAny(ctx, APPROVER_ROLES)) return forbidden();
      if (["scheduled", "scheduling", "published"].includes(post.status)) {
        return json({ error: "already_sent", message_da: "Opslaget er allerede sendt til OpenPost. Annullér det i OpenPost." }, 409);
      }
      const { data: cancelled, error } = await ctx.db.from("social_posts").update({ status: "cancelled" }).eq("id", post.id).eq("company_id", ctx.companyId).eq("status", post.status).select("id").maybeSingle();
      if (error) throw new Error(error.message);
      if (!cancelled) return json({ error: "changed_meanwhile" }, 409);
      await event(ctx, post.id, { event: "post.cancelled", from: post.status, to: "cancelled" });
      return json({ success: true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("social-publish failed", e instanceof Error ? e.message : String(e));
    return json({ error: "internal_error" }, 500);
  }
}));
