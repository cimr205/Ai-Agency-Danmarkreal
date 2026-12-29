// Publishing + status sync for one post. Pure logic over two ports (Store,
// SocialPublisher) so every failure path is unit-tested without network.
//
// Duplicate prevention, in layers:
//  1. Store.claimForPublish is an atomic status transition (SQL, with a
//     per-account lock); two workers cannot both claim the same post.
//  2. Every OpenPost write carries an Idempotency-Key derived from the
//     post's stable idempotency_key, so a retry after a timeout replays the
//     first result instead of creating a second publication.
//  3. The publication id is persisted right after creation; later attempts
//     re-read that publication instead of creating another one.
//  4. A provider "retry" is only requested after a fresh read shows the
//     rendition failed and is not published.

import { ProviderError, type SocialPublisher } from "./openpost.ts";
import { readRendition, renditionFor } from "./publishState.ts";
import type { BlockedReason, PostStatus, SocialPost } from "./types.ts";

export const MAX_ATTEMPTS = 5;

const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov" };

export type ClaimResult = { ok: true; post: SocialPost } | { ok: false; reason: BlockedReason | null; status: PostStatus | null };

export interface PostEvent {
  event: string;
  from_status?: PostStatus | null;
  to_status?: PostStatus | null;
  actor_kind: "user" | "system" | "auto";
  actor_user_id?: string | null;
  provider_request_id?: string | null;
  detail?: Record<string, unknown>;
}

/** Every method is scoped by companyId; implementations must filter on it. */
export interface Store {
  getPost(companyId: string, postId: string): Promise<SocialPost | null>;
  claimForPublish(companyId: string, postId: string): Promise<ClaimResult>;
  updatePost(companyId: string, postId: string, patch: Partial<SocialPost>): Promise<void>;
  logEvent(companyId: string, postId: string, e: PostEvent): Promise<void>;
  workspaceId(companyId: string): Promise<string | null>;
  accountExternalId(companyId: string, accountId: string): Promise<string | null>;
}

export interface WorkerDeps {
  store: Store;
  publisher: SocialPublisher;
  fetchMedia: (url: string) => Promise<Uint8Array>;
  now: () => Date;
  actor: { kind: "user" | "system" | "auto"; userId: string | null };
}

export type WorkerResult =
  | { outcome: "scheduled" | "published" | "already_done" | "pending"; post_id: string }
  | { outcome: "blocked"; post_id: string; reason: BlockedReason }
  | { outcome: "failed"; post_id: string; retryable: boolean; error: string; next_attempt_at: string | null };

const READINESS: BlockedReason = {
  code: "provider_readiness",
  da: "OpenPost/platformen er ikke klar til at publicere (fx manglende app-review, TikTok-audit eller kontotilladelser). Se fejlkoden i opslagets historik.",
  en: "OpenPost/the platform is not ready to publish (e.g. missing app review, TikTok audit or account permissions). See the error code in the post's history.",
};

const APPROVAL: BlockedReason = {
  code: "first_publish_needs_approval",
  da: "Opslaget skal godkendes af en person før publicering.",
  en: "The post must be approved by a person before publishing.",
};

export function retryDelayMs(attempt: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null) return Math.max(retryAfterMs, 1000);
  return Math.min(60_000 * 2 ** Math.max(0, attempt - 1), 6 * 3600_000);
}

async function failWith(deps: WorkerDeps, post: SocialPost, from: PostStatus, e: unknown): Promise<WorkerResult> {
  const { store } = deps;
  const pe = e instanceof ProviderError ? e : null;
  const message = (e instanceof Error ? e.message : String(e)).slice(0, 500);
  if (pe?.kind === "readiness") {
    await store.updatePost(post.company_id, post.id, { status: "blocked", last_error_code: pe.code ?? "provider_readiness", last_error: message, next_attempt_at: null });
    await store.logEvent(post.company_id, post.id, { event: "publish.blocked", from_status: from, to_status: "blocked", actor_kind: deps.actor.kind, actor_user_id: deps.actor.userId, provider_request_id: pe.requestId, detail: { code: pe.code, status: pe.status } });
    return { outcome: "blocked", post_id: post.id, reason: READINESS };
  }
  const attempts = post.attempt_count;
  const retryable = !!pe?.retryable && attempts < MAX_ATTEMPTS;
  const next = retryable ? new Date(deps.now().getTime() + retryDelayMs(attempts, pe?.retryAfterMs ?? null)).toISOString() : null;
  await store.updatePost(post.company_id, post.id, {
    status: "failed", last_error_code: pe?.code ?? pe?.kind ?? "error", last_error: message, next_attempt_at: next,
  });
  await store.logEvent(post.company_id, post.id, {
    event: retryable ? "publish.failed_retryable" : "publish.failed", from_status: from, to_status: "failed",
    actor_kind: deps.actor.kind, actor_user_id: deps.actor.userId, provider_request_id: pe?.requestId ?? null,
    detail: { kind: pe?.kind ?? "error", status: pe?.status ?? null, attempt: attempts, next_attempt_at: next },
  });
  return { outcome: "failed", post_id: post.id, retryable, error: message, next_attempt_at: next };
}

export async function publishPost(companyId: string, postId: string, deps: WorkerDeps): Promise<WorkerResult> {
  const { store, publisher } = deps;
  const current = await store.getPost(companyId, postId);
  if (!current) throw new Error("Post not found");
  if (current.status === "scheduled" || current.status === "published") return { outcome: "already_done", post_id: postId };
  if (current.approval_required && !current.approved_at) return { outcome: "blocked", post_id: postId, reason: APPROVAL };

  const claim = await store.claimForPublish(companyId, postId);
  if (!claim.ok) {
    if (claim.status === "scheduled" || claim.status === "published" || claim.status === "scheduling") return { outcome: "already_done", post_id: postId };
    const reason = claim.reason ?? APPROVAL;
    await store.logEvent(companyId, postId, { event: "publish.refused", from_status: current.status, to_status: current.status, actor_kind: deps.actor.kind, actor_user_id: deps.actor.userId, detail: { code: reason.code } });
    return { outcome: "blocked", post_id: postId, reason };
  }
  const post = claim.post;
  await store.logEvent(companyId, postId, { event: "publish.claimed", from_status: current.status, to_status: "scheduling", actor_kind: deps.actor.kind, actor_user_id: deps.actor.userId, detail: { attempt: post.attempt_count } });

  try {
    const workspaceId = await store.workspaceId(companyId);
    const accountExt = await store.accountExternalId(companyId, post.social_account_id);
    if (!workspaceId || !accountExt) throw new ProviderError("readiness", 0, "OpenPost workspace or account mapping missing", "provider_readiness", null, null);

    let pubId = post.openpost_publication_id;
    let revision = post.openpost_revision ?? 0;
    if (!pubId) {
      let mediaId = post.openpost_media_id;
      if (!mediaId) {
        const bytes = await deps.fetchMedia(post.media_url);
        const ext = EXTENSIONS[post.media_mime] ?? "mp4";
        mediaId = await publisher.uploadMedia({ workspaceId, filename: `${post.id}.${ext}`, mime: post.media_mime, bytes, idempotencyKey: `${post.idempotency_key}:media` });
        await store.updatePost(companyId, postId, { openpost_media_id: mediaId });
      }
      const future = post.scheduled_for && Date.parse(post.scheduled_for) > deps.now().getTime();
      const text = [post.caption, post.cta ?? "", post.hashtags.join(" ")].filter(Boolean).join("\n\n");
      const image = post.media_mime.startsWith("image/");
      const { title, ...settings } = post.publish_settings ?? {};
      const media = [{ media_id: mediaId }];
      // Destination settings (YouTube, TikTok) only travel on an explicit rendition.
      const destinations = title !== undefined || Object.keys(settings).length
        ? { renditions: [{ social_account_id: accountExt, body: text, ...(title !== undefined ? { title: String(title) } : {}), settings, media }] }
        : { social_account_ids: [accountExt] };
      const pub = await publisher.createPublication({
        workspace_id: workspaceId,
        title: `AAD ${post.platform} ${post.id}`,
        source_text: text,
        content_profile: image ? "image_post" : "short_video",
        creation_preset: image ? "post" : "short_video",
        ...destinations,
        media,
        scheduled_at: future ? post.scheduled_for! : undefined,
        metadata: { aad_post_id: post.id, aad_company_id: companyId },
      }, post.idempotency_key);
      pubId = pub.id;
      revision = pub.revision;
      await store.updatePost(companyId, postId, { openpost_publication_id: pubId, openpost_revision: revision });
      await store.logEvent(companyId, postId, { event: "openpost.publication_created", actor_kind: deps.actor.kind, actor_user_id: deps.actor.userId, detail: { publication_id: pubId, revision } });
    } else {
      // Re-read before any further write (OpenPost reliability rule).
      const pub = await publisher.getPublication(pubId);
      revision = pub.revision;
      const outcome = readRendition(renditionFor(pub, accountExt));
      if (outcome.kind === "published") {
        await store.updatePost(companyId, postId, { status: "published", external_post_id: outcome.externalId, external_url: outcome.externalUrl, openpost_revision: revision, next_attempt_at: null, last_error: null, last_error_code: null });
        await store.logEvent(companyId, postId, { event: "publish.confirmed", from_status: "scheduling", to_status: "published", actor_kind: deps.actor.kind, detail: { external_id: outcome.externalId } });
        return { outcome: "published", post_id: postId };
      }
      if (outcome.kind === "pending" && outcome.state && !/^(draft|failed)$/i.test(outcome.state) && pub.status && !/^draft$/i.test(pub.status)) {
        // Already queued at OpenPost by an earlier attempt whose reply we lost.
        await store.updatePost(companyId, postId, { status: "scheduled", openpost_revision: revision, next_attempt_at: null });
        return { outcome: "scheduled", post_id: postId };
      }
    }

    const future = post.scheduled_for && Date.parse(post.scheduled_for) > deps.now().getTime();
    let result;
    try {
      result = future
        ? await publisher.schedulePublication(pubId, revision, `${post.idempotency_key}:schedule:${revision}`)
        : await publisher.publishNow(pubId, revision, `${post.idempotency_key}:publish:${revision}`);
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "conflict") {
        // Someone (or a lost earlier reply) changed it: record the fresh revision, retry later.
        const fresh = await publisher.getPublication(pubId);
        await store.updatePost(companyId, postId, { openpost_revision: fresh.revision });
      }
      throw e;
    }
    await store.updatePost(companyId, postId, { status: "scheduled", openpost_revision: result.revision, next_attempt_at: null, last_error: null, last_error_code: null });
    await store.logEvent(companyId, postId, { event: future ? "openpost.scheduled" : "openpost.publish_now", from_status: "scheduling", to_status: "scheduled", actor_kind: deps.actor.kind, actor_user_id: deps.actor.userId, detail: { publication_id: pubId, job_id: result.job_id ?? null, revision: result.revision } });
    return { outcome: "scheduled", post_id: postId };
  } catch (e) {
    return await failWith(deps, post, "scheduling", e);
  }
}

/** Polls OpenPost for one scheduled post and records the provider outcome. */
export async function syncPostStatus(companyId: string, postId: string, deps: WorkerDeps): Promise<WorkerResult> {
  const { store, publisher } = deps;
  const post = await store.getPost(companyId, postId);
  if (!post) throw new Error("Post not found");
  if (post.status === "published") return { outcome: "already_done", post_id: postId };
  if (!post.openpost_publication_id) return { outcome: "pending", post_id: postId };
  try {
    const accountExt = await store.accountExternalId(companyId, post.social_account_id);
    const pub = await publisher.getPublication(post.openpost_publication_id);
    await store.updatePost(companyId, postId, { last_synced_at: deps.now().toISOString() });
    const outcome = readRendition(accountExt ? renditionFor(pub, accountExt) : undefined);
    if (outcome.kind === "published") {
      await store.updatePost(companyId, postId, { status: "published", external_post_id: outcome.externalId, external_url: outcome.externalUrl, openpost_revision: pub.revision, next_attempt_at: null, last_error: null, last_error_code: null });
      await store.logEvent(companyId, postId, { event: "publish.confirmed", from_status: post.status, to_status: "published", actor_kind: "system", detail: { external_id: outcome.externalId, external_url: outcome.externalUrl } });
      return { outcome: "published", post_id: postId };
    }
    if (outcome.kind === "failed") {
      await store.updatePost(companyId, postId, { status: "failed", last_error_code: outcome.code, last_error: outcome.message.slice(0, 500), next_attempt_at: null });
      await store.logEvent(companyId, postId, { event: "publish.failed", from_status: post.status, to_status: "failed", actor_kind: "system", detail: { code: outcome.code } });
      return { outcome: "failed", post_id: postId, retryable: false, error: outcome.message, next_attempt_at: null };
    }
    if (outcome.kind === "retryable") {
      if (post.attempt_count >= MAX_ATTEMPTS || !accountExt) {
        await store.updatePost(companyId, postId, { status: "failed", last_error_code: outcome.code, last_error: outcome.message.slice(0, 500), next_attempt_at: null });
        return { outcome: "failed", post_id: postId, retryable: false, error: outcome.message, next_attempt_at: null };
      }
      const due = outcome.retryAt ? Date.parse(outcome.retryAt) : 0;
      if (due > deps.now().getTime()) return { outcome: "pending", post_id: postId };
      // Fresh read above shows failed + not published → safe to ask once.
      await store.updatePost(companyId, postId, { attempt_count: post.attempt_count + 1 });
      await publisher.retryRendition(post.openpost_publication_id, accountExt);
      await store.logEvent(companyId, postId, { event: "openpost.rendition_retry", actor_kind: "system", detail: { code: outcome.code, attempt: post.attempt_count + 1 } });
      return { outcome: "pending", post_id: postId };
    }
    return { outcome: "pending", post_id: postId };
  } catch (e) {
    if (e instanceof ProviderError && e.retryable) return { outcome: "pending", post_id: postId };
    return await failWith(deps, post, post.status, e);
  }
}
