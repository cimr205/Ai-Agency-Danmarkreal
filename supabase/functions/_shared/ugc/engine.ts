// One scheduler tick: order videos that may be made automatically, send queued
// renders, collect finished ones, and publish what is due. Portable.

import { downloadMedia, MAX_VOICE_SECONDS, type MediaDeps, MediaError, pollVideo, renderPlan, submitVideo, videoPrompt, wavSeconds } from "./media.ts";
import { createReel, InstagramError, publishReel, reelStatus } from "./instagram.ts";

export type Language = "da" | "en" | "de";

export interface Job {
  id: string;
  company_id: string;
  item_id: string;
  item_version: number;
  presenter_id: string;
  spend_id: string;
  model: string;
  seconds: number;
  polling_url: string | null;
  created_at: string;
}

export interface Publication {
  id: string;
  company_id: string;
  job_id: string;
  caption: string;
  scheduled_for: string;
  status: "scheduled" | "processing";
  container_id: string | null;
  ig_user_id: string;
  /** New on every release; a worker holding an older one can change nothing. */
  revision: string;
}

export interface RenderInput { script: string; language: Language; portraitPath: string; voicePath: string | null }

export interface AutoItem {
  id: string;
  company_id: string;
  version: number;
  status: "planned" | "approved";
  script: string;
  topic: string;
  language: Language;
  voice_path: string | null;
}

export interface Store {
  /** Items in the next 48 hours of companies that post automatically. */
  autoItems(): Promise<AutoItem[]>;
  /** Writes an AI draft and marks it approved, only if the item is unchanged. */
  autoScript(item: AutoItem): Promise<boolean>;
  newestPresenter(companyId: string): Promise<string | null>;
  queueRender(item: AutoItem, presenterId: string, plan: { model: string; seconds: number; cents: number }): Promise<void>;
  /** Schedules finished videos of automatic companies that have no post yet. */
  autoPublications(): Promise<number>;

  claimRenders(limit: number): Promise<Job[]>;
  renderInput(job: Job): Promise<RenderInput | null>;
  signedUrl(path: string): Promise<string>;
  submittedRenders(limit: number): Promise<Job[]>;
  updateJob(id: string, patch: Record<string, unknown>): Promise<void>;
  setSpend(spendId: string, cents: number): Promise<void>;
  saveVideo(job: Job, bytes: Uint8Array): Promise<string>;

  claimPublications(limit: number): Promise<Publication[]>;
  language(companyId: string): Promise<Language>;
  videoPath(jobId: string): Promise<string | null>;
  instagram(companyId: string): Promise<{ userId: string; token: string } | null>;
  /** Changes the post only while it still has the expected status. */
  movePublication(post: Publication, from: Publication["status"] | "publishing", patch: Record<string, unknown>): Promise<boolean>;
}

export interface EngineDeps {
  store: Store;
  media: MediaDeps | null;
  fetch: typeof fetch;
  now: () => number;
  log: (message: string) => void;
}

const DISCLOSURE = { da: "AI-genereret video.", en: "AI-generated video.", de: "KI-generiertes Video." } as const;

/** Every caption says the video is AI-made, whatever the person typed. */
export function withDisclosure(caption: string, language: Language): string {
  const line = DISCLOSURE[language];
  if (caption.includes(line)) return caption.slice(0, 2200);
  return `${caption.trim().slice(0, 2200 - line.length - 2)}\n\n${line}`.trim();
}

const reason = (e: unknown) => (e instanceof Error ? e.message : "error").slice(0, 200);

async function automate(deps: EngineDeps) {
  const { store } = deps;
  for (const item of await store.autoItems()) {
    try {
      if (item.status === "planned") {
        await store.autoScript(item); // rendered on the next tick
        continue;
      }
      const presenter = await store.newestPresenter(item.company_id);
      if (presenter) await store.queueRender(item, presenter, renderPlan(item.script, !!item.voice_path));
    } catch (e) {
      // over budget, already queued or changed meanwhile: nothing to spend
      if (reason(e) !== "ugc_already_queued") deps.log(`auto ${item.id}: ${reason(e)}`);
    }
  }
  await store.autoPublications();
}

async function submitRenders(deps: EngineDeps, media: MediaDeps) {
  const { store } = deps;
  for (const job of await store.claimRenders(3)) {
    let sent = false;
    try {
      const input = await store.renderInput(job);
      if (!input) throw new MediaError("input_missing", true);
      if (input.voicePath) {
        const length = wavSeconds(await downloadMedia(media, await store.signedUrl(input.voicePath), 4 * 1024 * 1024));
        // a longer recording would cost more than what was booked
        if (length === null || length > MAX_VOICE_SECONDS) throw new MediaError("recording_too_long", true);
      }
      const request = {
        model: job.model,
        seconds: job.seconds,
        prompt: videoPrompt(input.script, input.language, !!input.voicePath),
        portraitUrl: await store.signedUrl(input.portraitPath),
        audioUrl: input.voicePath ? await store.signedUrl(input.voicePath) : undefined,
      };
      // the cap it was booked against is last month's; checked last, after the slow work
      if (job.created_at.slice(0, 7) !== new Date(deps.now()).toISOString().slice(0, 7)) throw new MediaError("month_changed", true);
      sent = true;
      const out = await submitVideo(media, request);
      await store.updateJob(job.id, { status: "submitted", provider_job_id: out.id, polling_url: out.pollingUrl });
    } catch (e) {
      const free = !sent || (e instanceof MediaError && e.rejected);
      await store.updateJob(job.id, { status: free ? "failed" : "unknown", error: reason(e) });
      if (free) await store.setSpend(job.spend_id, 0);
    }
  }
}

async function collectRenders(deps: EngineDeps, media: MediaDeps) {
  const { store } = deps;
  for (const job of await store.submittedRenders(10)) {
    try {
      const state = await pollVideo(media, job.polling_url ?? "");
      if (state.state === "working") {
        await store.updateJob(job.id, {});
        continue;
      }
      if (state.state === "failed") {
        await store.updateJob(job.id, { status: "failed", error: state.error });
        if (state.cents !== null) await store.setSpend(job.spend_id, state.cents);
        continue;
      }
      const path = await store.saveVideo(job, await downloadMedia(media, state.url));
      await store.updateJob(job.id, { status: "done", output_path: path, error: null });
      if (state.cents !== null) await store.setSpend(job.spend_id, state.cents);
    } catch (e) {
      // the video is paid for: keep trying to fetch it
      deps.log(`render ${job.id}: ${reason(e)}`);
      await store.updateJob(job.id, { error: reason(e) });
    }
  }
}

async function publish(deps: EngineDeps) {
  const { store } = deps;
  for (const post of await store.claimPublications(10)) {
    let publishing = false;
    try {
      const account = await store.instagram(post.company_id);
      // never to another account than the one it was released to
      if (!account || account.userId !== post.ig_user_id) continue;
      if (!post.container_id) {
        const path = await store.videoPath(post.job_id);
        if (!path) {
          await store.movePublication(post, post.status, { status: "failed", error: "video_missing" });
          continue;
        }
        const id = await createReel(deps.fetch, account.token, account.userId, await store.signedUrl(path), withDisclosure(post.caption, await store.language(post.company_id)));
        await store.movePublication(post, post.status, { status: "processing", container_id: id, locked_until: new Date(deps.now()).toISOString() });
        continue;
      }
      const state = await reelStatus(deps.fetch, account.token, post.container_id);
      if (state === "EXPIRED") {
        await store.movePublication(post, post.status, { status: "scheduled", container_id: null });
      } else if (state === "ERROR") {
        await store.movePublication(post, post.status, { status: "failed", error: "instagram_rejected_video" });
      } else if (state === "PUBLISHED") {
        await store.movePublication(post, post.status, { status: "published" });
      } else if (state === "FINISHED" && Date.parse(post.scheduled_for) <= deps.now()) {
        // lock it first: a post cancelled a moment ago must not go out
        if (!(await store.movePublication(post, post.status, { status: "publishing" }))) continue;
        publishing = true;
        const mediaId = await publishReel(deps.fetch, account.token, account.userId, post.container_id);
        await store.movePublication(post, "publishing", { status: "published", media_id: mediaId, error: null });
      } else {
        await store.movePublication(post, post.status, { locked_until: new Date(deps.now()).toISOString() });
      }
    } catch (e) {
      deps.log(`publish ${post.id}: ${reason(e)}`);
      if (publishing) {
        const refused = e instanceof InstagramError && e.rejected;
        await store.movePublication(post, "publishing", { status: refused ? "failed" : "unknown", error: reason(e) });
      } else if (e instanceof InstagramError && e.rejected) {
        await store.movePublication(post, post.status, { status: "failed", error: reason(e) });
      }
      // otherwise it stays as it is and is tried again when the lock runs out
    }
  }
}

export async function tick(deps: EngineDeps): Promise<void> {
  if (deps.media) {
    await automate(deps);
    await submitRenders(deps, deps.media);
    await collectRenders(deps, deps.media);
  }
  await publish(deps);
}
