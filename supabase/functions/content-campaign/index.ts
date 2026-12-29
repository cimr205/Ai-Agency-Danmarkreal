// One upload → drafts for all platforms, and the comment rule for a published
// Facebook or Instagram post.
//
// POST { action: "generate", title, brief, keyword, offer_url?, media_path?, frames? }
//    | { action: "publish", content_campaign_id, account_id, text, hashtags, scheduled_for?, youtube_title?, privacy?, allow_comments? }
//    | { action: "posts" }
//    | { action: "rule", content_campaign_id, platform, account_id, post_id, public_reply?, private_message? }
//    | { action: "stop_rule", rule_id }

import { withSentry } from "../_shared/sentry.ts";
import { AI_BUDGET_MESSAGE, aiBudgetAllows, recordAiUsage } from "../_shared/aiBudget.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { buildContentMessage, captionWithLink, CONTENT_SYSTEM, parseVariants, trackedLink, validFrames, type ContentPlatform, type ContentVariant } from "../_shared/contentEngine.ts";
import { payloadHash } from "../_shared/growth-os/approval.ts";
import { companyPages, graphGet, instagramId, pageForAccount } from "../_shared/metaPage.ts";
import { CLAUDE_NOT_CONFIGURED } from "../_shared/social/claude.ts";
import { sha256Hex } from "../_shared/social/crypto.ts";
import { OPENPOST_NOT_CONFIGURED } from "../_shared/social/readiness.ts";
import { publishPost } from "../_shared/social/worker.ts";
import { ADMIN_ROLES, APPROVER_ROLES, blockedResponse, claudeConfig, COMPOSER_ROLES, env, forbidden, hasAny, json, socialAuth, workerDeps, type SocialCtx } from "../_shared/socialEdge.ts";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MEDIA_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|mp4|mov)$/;
const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime" };
// The download uses the service role, so only the exact shape <own company>/<uuid>.<ext> is accepted.
const ownMedia = (ctx: SocialCtx, path: string) => path.startsWith(`${ctx.companyId}/`) && MEDIA_NAME.test(path.slice(ctx.companyId.length + 1));
const mimeOf = (path: string) => MIME[path.split(".").pop() ?? ""] ?? "";
const version = () => env("META_GRAPH_VERSION") ?? "v26.0";
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function generate(ctx: SocialCtx, body: Record<string, unknown>) {
  const claude = claudeConfig();
  if (!claude) return blockedResponse([CLAUDE_NOT_CONFIGURED]);
  const title = str(body.title, 120);
  const brief = str(body.brief, 4000);
  const keyword = str(body.keyword, 30);
  const offerUrl = str(body.offer_url, 500);
  const mediaPath = str(body.media_path, 500);
  if (!title || !brief || keyword.length < 2) return json({ error: "Title, brief and keyword are required" }, 400);
  if (offerUrl && !offerUrl.startsWith("https://")) return json({ error: "The offer link must start with https://" }, 400);
  if (mediaPath && !ownMedia(ctx, mediaPath)) return forbidden();
  const frames = validFrames(body.frames);
  if (!frames) return json({ error: "Invalid video frames" }, 400);

  const content: unknown[] = [];
  let basis: "image" | "frames" | "brief" = "brief";
  // Videos are never downloaded here; the browser sends a few still frames instead.
  if (mediaPath && mimeOf(mediaPath).startsWith("image/")) {
    const { data: file, error } = await ctx.db.storage.from("content-media").download(mediaPath);
    if (error || !file) return json({ error: "The uploaded file was not found" }, 404);
    if (IMAGE_TYPES.includes(file.type) && file.size <= MAX_IMAGE_BYTES) {
      content.push({ type: "image", source: { type: "base64", media_type: file.type, data: base64(new Uint8Array(await file.arrayBuffer())) } });
      basis = "image";
    }
  } else if (mediaPath && frames.length) {
    for (const data of frames) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });
    basis = "frames";
  }
  content.push({ type: "text", text: buildContentMessage(brief, keyword) });

  if (!await aiBudgetAllows(ctx.db, ctx.companyId)) return json({ error: AI_BUDGET_MESSAGE }, 429);
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": claude.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: claude.model, max_tokens: 4000, system: CONTENT_SYSTEM, messages: [{ role: "user", content }] }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) return json({ error: `The text model answered ${res.status}. Try again.` }, 502);
  const answer = await res.json() as { content?: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
  await recordAiUsage(ctx.db, { companyId: ctx.companyId, agent: "content-writer", model: claude.model,
    inputTokens: answer.usage?.input_tokens ?? 0, outputTokens: answer.usage?.output_tokens ?? 0 });
  let variants;
  try {
    variants = parseVariants((answer.content ?? []).map((c) => c.text ?? "").join(""));
  } catch {
    return json({ error: "The drafts were incomplete. Try again." }, 502);
  }
  const { data, error } = await ctx.db.from("content_campaigns").insert({
    company_id: ctx.companyId, title, brief, keyword, offer_url: offerUrl || null, media_path: mediaPath || null,
    variants, model: claude.model, created_by: ctx.userId,
  }).select("id").single();
  if (error) throw new Error(error.message);
  return json({ id: data.id, basis });
}

async function publish(ctx: SocialCtx, body: Record<string, unknown>) {
  // The click is the approval, so only roles that may approve can publish.
  if (!hasAny(ctx, APPROVER_ROLES)) return forbidden();
  const deps = workerDeps(ctx.db, { kind: "user", userId: ctx.userId });
  if (!deps) return blockedResponse([OPENPOST_NOT_CONFIGURED]);

  const [{ data: campaign }, { data: account }] = await Promise.all([
    ctx.db.from("content_campaigns").select("id,keyword,offer_url,media_path,variants,model").eq("id", str(body.content_campaign_id, 36)).eq("company_id", ctx.companyId).maybeSingle(),
    ctx.db.from("social_accounts").select("id,platform,status").eq("id", str(body.account_id, 36)).eq("company_id", ctx.companyId).maybeSingle(),
  ]);
  if (!campaign || !account) return json({ error: "Campaign or account not found" }, 404);
  if (account.status !== "connected") return json({ error: "Reconnect the account first" }, 409);
  const platform = (account.platform === "googlebusiness" ? "google_business" : account.platform) as ContentPlatform;
  const variant = (campaign.variants as Partial<Record<ContentPlatform, ContentVariant>>)[platform];
  if (!variant) return json({ error: "There is no draft for this platform" }, 409);
  // The click approves the text on the screen; a draft changed by someone else must be seen first.
  if (body.text !== variant.text || JSON.stringify(body.hashtags) !== JSON.stringify(variant.hashtags)) {
    return json({ error: "The draft was changed. Reload the page and read it again." }, 409);
  }
  if (!campaign.media_path || !ownMedia(ctx, campaign.media_path)) return json({ error: "Upload a photo or video to publish" }, 409);
  const mime = mimeOf(campaign.media_path);
  if ((platform === "youtube" || platform === "tiktok") && !mime.startsWith("video/")) return json({ error: "YouTube and TikTok need a video" }, 409);
  if (platform === "google_business" && !mime.startsWith("image/")) return json({ error: "Google Business needs a photo" }, 409);

  // Visibility is chosen by the person, never defaulted.
  const privacy = str(body.privacy, 40);
  let settings: Record<string, unknown> = {};
  if (platform === "youtube") {
    const title = str(body.youtube_title, 100);
    if (!title || !["public", "unlisted", "private"].includes(privacy)) return json({ error: "Choose a title and visibility" }, 400);
    settings = { title, privacy };
  } else if (platform === "tiktok") {
    if (!["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"].includes(privacy)) return json({ error: "Choose who can see the video" }, 400);
    settings = { privacy_level: privacy, comment: body.allow_comments === true, duet: false, stitch: false };
  }

  let scheduledFor: string | null = null;
  const wanted = str(body.scheduled_for, 40);
  if (wanted) {
    const at = Date.parse(wanted);
    if (Number.isNaN(at) || at < Date.now() + 60_000) return json({ error: "Choose a time in the future" }, 400);
    scheduledFor = new Date(at).toISOString();
  }

  const caption = captionWithLink(variant.text, platform, campaign.offer_url, campaign.id);
  const media = `content-media:${campaign.media_path}`;
  const hash = await payloadHash("content.publish", { account: account.id, media, caption, hashtags: variant.hashtags, at: scheduledFor, settings });
  const key = await sha256Hex(`${ctx.companyId}|campaign:${campaign.id}|${hash}`);
  // The same click twice finds the first row instead of posting again.
  const find = () => ctx.db.from("social_posts").select("id,status").eq("company_id", ctx.companyId).eq("idempotency_key", key).maybeSingle();
  let { data: post } = await find();
  if (post?.status === "cancelled") return json({ error: "This post was cancelled. Change the text to publish it again." }, 409);
  if (!post) {
    const now = new Date().toISOString();
    const { data: created, error } = await ctx.db.from("social_posts").insert({
      company_id: ctx.companyId, social_account_id: account.id, platform: account.platform, status: "approved",
      source_kind: "content_campaign", source_asset_id: campaign.id, media_url: media, media_mime: mime,
      caption, hashtags: variant.hashtags, scheduled_for: scheduledFor, publish_settings: settings,
      prompt_version: "content-campaign@1", model: campaign.model, input_refs: { content_campaign_id: campaign.id },
      approval_required: true, payload_hash: hash, approved_at: now, approved_by: ctx.userId, approved_payload_hash: hash,
      idempotency_key: key, created_by: ctx.userId,
    }).select("id,status").single();
    if (error?.code === "23505") ({ data: post } = await find());
    else if (error) throw new Error(error.message);
    else {
      post = created;
      await ctx.db.from("social_post_events").insert({ company_id: ctx.companyId, post_id: created.id, event: "post.approved", to_status: "approved", actor_kind: "user", actor_user_id: ctx.userId, detail: { payload_hash: hash } });
      await ctx.db.from("social_accounts").update({ first_publish_approved_at: now, first_publish_approved_by: ctx.userId })
        .eq("id", account.id).eq("company_id", ctx.companyId).is("first_publish_approved_at", null);
    }
  }
  return json({ post_id: post!.id, result: await publishPost(ctx.companyId, post!.id, deps) });
}

async function posts(ctx: SocialCtx) {
  const out: Array<{ platform: string; account_id: string; post_id: string; label: string }> = [];
  const { data: videos } = await ctx.db.from("social_posts").select("openpost_publication_id,caption,social_accounts!inner(external_account_id)")
    .eq("company_id", ctx.companyId).eq("platform", "youtube").in("status", ["scheduled", "published"])
    .not("openpost_publication_id", "is", null).order("created_at", { ascending: false }).limit(15);
  for (const v of (videos ?? []) as Array<{ openpost_publication_id: string; caption: string; social_accounts: { external_account_id: string } }>) {
    out.push({ platform: "youtube", account_id: v.social_accounts.external_account_id, post_id: v.openpost_publication_id, label: v.caption.slice(0, 80) });
  }
  try {
    for (const page of await companyPages(ctx.db, ctx.companyId)) {
      const fb = await graphGet<{ data?: Array<{ id: string; message?: string }> }>(`${encodeURIComponent(page.pageId)}/posts?fields=id,message&limit=15`, page.token, version());
      for (const p of fb.data ?? []) out.push({ platform: "facebook", account_id: page.pageId, post_id: p.id, label: (p.message ?? p.id).slice(0, 80) });
      const ig = await instagramId(page, version());
      if (!ig) continue;
      const media = await graphGet<{ data?: Array<{ id: string; caption?: string }> }>(`${ig}/media?fields=id,caption&limit=15`, page.token, version());
      for (const m of media.data ?? []) out.push({ platform: "instagram", account_id: ig, post_id: m.id, label: (m.caption ?? m.id).slice(0, 80) });
    }
  } catch (e) {
    // A Meta problem must not hide the YouTube videos; with nothing to show, it is reported.
    if (!out.length) throw e;
    console.error("content-campaign posts: Meta listing failed", e instanceof Error ? e.message : String(e));
  }
  return json({ posts: out });
}

async function rule(ctx: SocialCtx, body: Record<string, unknown>) {
  if (!hasAny(ctx, ADMIN_ROLES)) return forbidden();
  const platform = str(body.platform, 20);
  const accountId = str(body.account_id, 64);
  const postId = str(body.post_id, 64);
  const publicReply = str(body.public_reply, 500);
  const privateMessage = str(body.private_message, 1000);
  const youtube = platform === "youtube";
  const valid = youtube
    ? /^[A-Za-z0-9_-]+$/.test(accountId) && /^[A-Za-z0-9_-]+$/.test(postId)
    : ["facebook", "instagram"].includes(platform) && /^[0-9]+$/.test(accountId) && /^[0-9_]+$/.test(postId);
  if (!valid) return json({ error: "Invalid post" }, 400);
  if (youtube ? !publicReply : !publicReply && !privateMessage) return json({ error: "Write a reply first" }, 400);

  const { data: campaign } = await ctx.db.from("content_campaigns").select("id,keyword,offer_url").eq("id", str(body.content_campaign_id, 36)).eq("company_id", ctx.companyId).maybeSingle();
  if (!campaign) return json({ error: "Campaign not found" }, 404);

  if (youtube) {
    // Only a video this company published itself.
    const { data: video } = await ctx.db.from("social_posts").select("id,social_accounts!inner(external_account_id)")
      .eq("company_id", ctx.companyId).eq("platform", "youtube").eq("openpost_publication_id", postId)
      .eq("social_accounts.external_account_id", accountId).maybeSingle();
    if (!video) return forbidden();
  } else {
    // The account and the post must belong to a Page this company has connected.
    let page;
    try { page = await pageForAccount(ctx.db, ctx.companyId, platform, accountId, version()); } catch { return forbidden(); }
    if (platform === "facebook") {
      if (!postId.startsWith(`${accountId}_`)) return forbidden();
    } else {
      const media = await graphGet<{ owner?: { id: string } }>(`${postId}?fields=owner`, page.token, version());
      if (media.owner?.id !== accountId) return forbidden();
    }
  }

  // The link is tagged with the platform of the chosen post.
  const link = campaign.offer_url ? trackedLink(campaign.offer_url, platform as ContentPlatform, campaign.id) : "";
  const withLink = (text: string, max: number) => text.replaceAll("{link}", link).trim().slice(0, max) || null;
  const { error } = await ctx.db.from("social_comment_campaigns").upsert({
    company_id: ctx.companyId, platform, account_id: accountId, post_id: postId, keywords: [campaign.keyword],
    public_reply: withLink(publicReply, 500), active: true,
    // Comments written while the rule was off are not answered afterwards.
    activated_at: new Date().toISOString(), poll_cursor: null,
    private_message: youtube ? null : withLink(privateMessage, 1000),
    content_campaign_id: campaign.id, created_by: ctx.userId,
  }, { onConflict: "company_id,platform,post_id" });
  if (error) throw new Error(error.message);
  return json({ success: true });
}

async function stopRule(ctx: SocialCtx, body: Record<string, unknown>) {
  if (!hasAny(ctx, ADMIN_ROLES)) return forbidden();
  const { error } = await ctx.db.from("social_comment_campaigns").update({ active: false }).eq("id", str(body.rule_id, 36)).eq("company_id", ctx.companyId);
  if (error) throw new Error(error.message);
  return json({ success: true });
}

Deno.serve(withSentry("content-campaign", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ctx = await socialAuth(req);
  if (ctx instanceof Response) return ctx;
  if (!hasAny(ctx, COMPOSER_ROLES)) return forbidden();
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  if (body.action === "generate") return await generate(ctx, body);
  if (body.action === "publish") return await publish(ctx, body);
  if (body.action === "posts") return await posts(ctx);
  if (body.action === "rule") return await rule(ctx, body);
  if (body.action === "stop_rule") return await stopRule(ctx, body);
  return json({ error: "Unknown action" }, 400);
}));
