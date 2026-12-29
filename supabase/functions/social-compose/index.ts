// UGCdrop asset → Claude caption/CTA/hashtags/time → stored post (awaiting
// approval, or approved under the account's AUTO policy). In AUTO, an
// approved post goes straight to the publish worker.
//
// body: { social_account_id, ugcdrop_asset_id, notes? }
//   or  { action: "edit", post_id, caption?, cta?, hashtags?, scheduled_for? }

import { withSentry } from "../_shared/sentry.ts";
import { AI_BUDGET_MESSAGE, aiBudgetAllows, recordAiUsage } from "../_shared/aiBudget.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { payloadHash } from "../_shared/growth-os/approval.ts";
import { CLAUDE_NOT_CONFIGURED, ClaudeError, generateCaption } from "../_shared/social/claude.ts";
import { sha256Hex } from "../_shared/social/crypto.ts";
import { evaluatePolicy, nextAllowedTime } from "../_shared/social/policy.ts";
import { DEFAULT_POLICY, type AutomationPolicy } from "../_shared/social/types.ts";
import { extractAsset, McpError, UGCDROP_NOT_CONNECTED, ugcdropToolUnknown } from "../_shared/social/ugcdrop.ts";
import { publishPost } from "../_shared/social/worker.ts";
import { OPENPOST_NOT_CONFIGURED } from "../_shared/social/readiness.ts";
import { blockedResponse, claudeConfig, COMPOSER_ROLES, env, forbidden, hasAny, json, openPost, socialAuth, ugcdropClient, workerDeps, type SocialCtx } from "../_shared/socialEdge.ts";

const PUBLISH_ACTION = "content.publish";

function publishPayload(p: { social_account_id: string; media_url: string; caption: string; cta: string | null; hashtags: string[]; scheduled_for: string | null }) {
  return { account: p.social_account_id, media: p.media_url, caption: p.caption, cta: p.cta, hashtags: p.hashtags, at: p.scheduled_for };
}

async function existingTimes(ctx: SocialCtx, accountId: string): Promise<Date[]> {
  const since = new Date(Date.now() - 2 * 86400_000).toISOString();
  const { data } = await ctx.db.from("social_posts").select("scheduled_for,updated_at,status").eq("company_id", ctx.companyId).eq("social_account_id", accountId)
    .in("status", ["scheduling", "scheduled", "published"]).gte("updated_at", since);
  return (data ?? []).map((r: { scheduled_for: string | null; updated_at: string }) => new Date(r.scheduled_for ?? r.updated_at));
}

async function edit(ctx: SocialCtx, body: Record<string, unknown>) {
  const { data: post } = await ctx.db.from("social_posts").select("*").eq("id", String(body.post_id ?? "")).eq("company_id", ctx.companyId).maybeSingle();
  if (!post) return json({ error: "Post not found" }, 404);
  if (!["draft", "awaiting_approval", "approved", "blocked"].includes(post.status)) return json({ error: `A ${post.status} post cannot be edited` }, 409);
  const next = {
    caption: typeof body.caption === "string" ? body.caption.slice(0, 2200) : post.caption,
    cta: typeof body.cta === "string" ? body.cta.slice(0, 200) : post.cta,
    hashtags: Array.isArray(body.hashtags) ? body.hashtags.map(String).slice(0, 10) : post.hashtags,
    scheduled_for: typeof body.scheduled_for === "string" && !Number.isNaN(Date.parse(body.scheduled_for)) ? new Date(body.scheduled_for).toISOString() : post.scheduled_for,
  };
  const hash = await payloadHash(PUBLISH_ACTION, publishPayload({ ...post, ...next }));
  // A changed payload clears approval (DB trigger) — a human edit always needs a new approval.
  const { error } = await ctx.db.from("social_posts").update({ ...next, payload_hash: hash, approval_required: true, status: "awaiting_approval" })
    .eq("id", post.id).eq("company_id", ctx.companyId);
  if (error) throw new Error(error.message);
  await ctx.db.from("social_post_events").insert({ company_id: ctx.companyId, post_id: post.id, event: "post.edited", from_status: post.status, to_status: "awaiting_approval", actor_kind: "user", actor_user_id: ctx.userId, detail: { fields: Object.keys(body).filter((k) => k in next) } });
  return json({ success: true, status: "awaiting_approval" });
}

Deno.serve(withSentry("social-compose", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ctx = await socialAuth(req);
  if (ctx instanceof Response) return ctx;
  if (!hasAny(ctx, COMPOSER_ROLES)) return forbidden();
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  try {
    if (body.action === "edit") return await edit(ctx, body);

    // ---- preconditions → BLOCKED with concrete reasons -------------------------
    const blocked = [];
    const claude = claudeConfig();
    if (!claude) blocked.push(CLAUDE_NOT_CONFIGURED);
    if (!openPost()) blocked.push(OPENPOST_NOT_CONFIGURED);
    const assetTool = env("UGCDROP_ASSET_TOOL");
    if (blocked.length) return blockedResponse(blocked);

    const accountId = String(body.social_account_id ?? "");
    const assetId = String(body.ugcdrop_asset_id ?? "").trim();
    if (!accountId || !assetId) return json({ error: "social_account_id and ugcdrop_asset_id are required" }, 400);
    const { data: account } = await ctx.db.from("social_accounts").select("id,platform,status,first_publish_approved_at").eq("id", accountId).eq("company_id", ctx.companyId).maybeSingle();
    if (!account) return json({ error: "Account not found" }, 404);
    if (account.platform !== "instagram" && account.platform !== "tiktok") return json({ error: "UGCdrop captions are written for Instagram and TikTok only" }, 400);

    // ---- UGCdrop asset (untrusted) --------------------------------------------
    let client;
    try {
      client = await ugcdropClient(ctx.db, ctx.companyId);
    } catch (e) {
      if (e instanceof McpError && e.authRequired) client = null;
      else throw e;
    }
    if (!client) return blockedResponse([UGCDROP_NOT_CONNECTED]);
    if (!assetTool) return blockedResponse([ugcdropToolUnknown((await client.listTools()).map((t) => t.name))]);
    const result = await client.callTool(assetTool, { [env("UGCDROP_ASSET_ID_ARG") ?? "id"]: assetId });
    if (result.isError) return json({ error: "ugcdrop_tool_error", detail: (result.content ?? []).map((c) => c.text ?? "").join(" ").slice(0, 300) }, 502);
    const asset = extractAsset(result, assetId);
    if (!asset) return blockedResponse([{ code: "media_not_public", da: "UGCdrop-svaret indeholdt ingen offentlig HTTPS-video-URL for dette asset (renderet færdigt?).", en: "The UGCdrop response had no public HTTPS video URL for this asset (finished rendering?)." }]);

    // ---- brand sources + policy ------------------------------------------------
    const [{ data: sources }, { data: settings }, { data: pol }] = await Promise.all([
      ctx.db.from("social_brand_sources").select("id,title,body").eq("company_id", ctx.companyId).order("updated_at", { ascending: false }).limit(20),
      ctx.db.from("social_settings").select("emergency_stop,brand_language").eq("company_id", ctx.companyId).maybeSingle(),
      ctx.db.from("social_automation_policies").select("*").eq("social_account_id", account.id).eq("company_id", ctx.companyId).maybeSingle(),
    ]);
    const policy: AutomationPolicy = { ...DEFAULT_POLICY, ...(pol ?? {}) };

    // ---- Claude (only) ---------------------------------------------------------
    const notes = typeof body.notes === "string" ? body.notes.slice(0, 2000) : null;
    if (!await aiBudgetAllows(ctx.db, ctx.companyId)) return json({ error: AI_BUDGET_MESSAGE }, 429);
    let cap;
    try {
      cap = await generateCaption(claude!, {
        platform: account.platform, language: settings?.brand_language ?? "da", timezone: policy.timezone,
        quietHours: { start: policy.quiet_hours_start, end: policy.quiet_hours_end }, now: new Date().toISOString(),
        sources: (sources ?? []).map((s: { id: string; title: string; body: string }) => ({ id: s.id, title: s.title, text: s.body })),
        asset: { id: asset.id, title: asset.title, description: asset.description, transcript: asset.transcript, duration_s: asset.duration_s },
        ownerNotes: notes,
      }, { fetch });
    } catch (e) {
      if (e instanceof ClaudeError && !e.retryable) return blockedResponse([{ ...CLAUDE_NOT_CONFIGURED, da: `Claude afviste kaldet (${e.status}). Tjek ANTHROPIC_API_KEY.`, en: `Claude rejected the call (${e.status}). Check ANTHROPIC_API_KEY.` }]);
      if (e instanceof ClaudeError) return json({ error: "claude_unavailable", retryable: true, message: e.message }, 503);
      throw e;
    }

    await recordAiUsage(ctx.db, { companyId: ctx.companyId, agent: "social-composer", model: cap.model,
      inputTokens: cap.usage?.inputTokens ?? 0, outputTokens: cap.usage?.outputTokens ?? 0 });

    const proposed = cap.suggestedPublishAt ? new Date(cap.suggestedPublishAt) : new Date(Date.now() + 3600_000);
    const at = nextAllowedTime(proposed.getTime() < Date.now() ? new Date(Date.now() + 15 * 60_000) : proposed, policy);
    const decision = evaluatePolicy({
      policy, account, emergencyStop: !!settings?.emergency_stop, at, existing: await existingTimes(ctx, account.id),
      creditsUsedThisMonth: 0, creditsNeeded: 0, // reusing an existing UGCdrop asset; no render
    });
    // Unverified factual claims always go to a human, even in AUTO.
    const approvalRequired = decision.requiresApproval || cap.unverifiedClaims.length > 0;
    const scheduledFor = decision.at.toISOString();
    const payload = publishPayload({ social_account_id: account.id, media_url: asset.video_url, caption: cap.caption, cta: cap.cta || null, hashtags: cap.hashtags, scheduled_for: scheduledFor });
    const hash = await payloadHash(PUBLISH_ACTION, payload);
    const idem = await sha256Hex(`${ctx.companyId}|${account.id}|ugcdrop:${asset.id}|${scheduledFor}`);
    const autoApproved = !approvalRequired && decision.allowed;

    const { data: post, error } = await ctx.db.from("social_posts").insert({
      company_id: ctx.companyId, social_account_id: account.id, platform: account.platform,
      status: autoApproved ? "approved" : decision.allowed ? "awaiting_approval" : "blocked",
      source_kind: "ugcdrop", source_asset_id: asset.id, media_url: asset.video_url, media_mime: asset.mime,
      caption: cap.caption, cta: cap.cta || null, hashtags: cap.hashtags, scheduled_for: scheduledFor,
      prompt_version: cap.promptVersion, model_provider: "anthropic", model: cap.model,
      input_refs: { ugcdrop_asset_id: asset.id, ugcdrop_tool: assetTool, brand_source_ids: (sources ?? []).map((s: { id: string }) => s.id), notes_present: !!notes, claude_request_id: cap.requestId },
      claims: cap.claims, unverified_claims: cap.unverifiedClaims,
      approval_required: !autoApproved, payload_hash: hash,
      approved_at: autoApproved ? new Date().toISOString() : null, approved_payload_hash: autoApproved ? hash : null,
      idempotency_key: idem, created_by: ctx.userId,
      last_error_code: decision.allowed ? null : decision.reasons[0]?.code ?? null,
    }).select("id,status").single();
    if (error) {
      if (String(error.code) === "23505") return json({ error: "duplicate", message_da: "Dette asset er allerede planlagt til samme konto og tidspunkt." }, 409);
      throw new Error(error.message);
    }
    await ctx.db.from("social_post_events").insert({
      company_id: ctx.companyId, post_id: post.id, event: "post.composed", to_status: post.status,
      actor_kind: autoApproved ? "auto" : "user", actor_user_id: ctx.userId,
      detail: { prompt_version: cap.promptVersion, model: cap.model, unverified_claims: cap.unverifiedClaims.length, policy_mode: policy.mode, blocked: decision.reasons.map((r) => r.code) },
    });

    let publish = null;
    if (autoApproved) {
      const deps = workerDeps(ctx.db, { kind: "auto", userId: null });
      publish = deps ? await publishPost(ctx.companyId, post.id, deps) : null;
    }
    return json({ post_id: post.id, status: post.status, approval_required: !autoApproved, unverified_claims: cap.unverifiedClaims, blocked: decision.reasons, scheduled_for: scheduledFor, publish });
  } catch (e) {
    if (e instanceof McpError) return json({ error: "ugcdrop_error", message: e.message }, e.authRequired ? 409 : 502);
    console.error("social-compose failed", e instanceof Error ? e.message : String(e));
    return json({ error: "internal_error" }, 500);
  }
}));
