// Supabase side of the engine (service role). Deno only.

import { env, type Db } from "../socialEdge.ts";
import { keyRingFromEnv, unseal } from "../social/crypto.ts";
import { draftScript, modelsFor } from "./draft.ts";
import { renderPlan } from "./media.ts";
import { type AutoItem, type Job, type Language, type Publication, type Store, withDisclosure } from "./engine.ts";

const BUCKET = "ugc";
const JOB = "id,company_id,item_id,item_version,presenter_id,spend_id,model,seconds,polling_url";

const must = <T>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

export function supabaseStore(db: Db): Store {
  const language = async (companyId: string): Promise<Language> =>
    (must<{ language: Language } | null>(await db.from("ugc_plans").select("language").eq("company_id", companyId).maybeSingle()))?.language ?? "da";

  const autoCompanies = async () =>
    must<Array<{ company_id: string; language: Language; brief: string; trend_notes: string }>>(
      await db.from("ugc_plans").select("company_id,language,brief,trend_notes").eq("auto_publish", true).eq("paused", false),
    );

  return {
    language,

    async autoItems() {
      const out: AutoItem[] = [];
      for (const plan of await autoCompanies()) {
        const items = must<Array<Omit<AutoItem, "language">>>(
          await db.from("ugc_items").select("id,company_id,version,status,script,topic,voice_path")
            .eq("company_id", plan.company_id).in("status", ["planned", "approved"])
            .gt("scheduled_for", new Date(Date.now() + 3600_000).toISOString())
            .lt("scheduled_for", new Date(Date.now() + 48 * 3600_000).toISOString()),
        );
        // one attempt per version: a failed render is never ordered again by itself
        const jobs = items.length
          ? must<Array<{ item_id: string; item_version: number }>>(
            await db.from("ugc_render_jobs").select("item_id,item_version").in("item_id", items.map((i) => i.id)).neq("status", "cancelled"),
          )
          : [];
        const tried = new Set(jobs.map((j) => `${j.item_id}:${j.item_version}`));
        out.push(...items.filter((i) => !tried.has(`${i.id}:${i.version}`)).map((i) => ({ ...i, language: plan.language })));
      }
      return out;
    },

    async autoScript(item) {
      const apiKey = env("OPENROUTER_API_KEY");
      if (!apiKey) return false;
      const quota = must<boolean>(await db.rpc("increment_usage_quota", { _company_id: item.company_id, _quota_type: "ugc_drafts" }));
      if (quota === false) return false;
      const plan = must<{ brief: string; trend_notes: string } | null>(
        await db.from("ugc_plans").select("brief,trend_notes").eq("company_id", item.company_id).maybeSingle(),
      );
      const company = must<{ name: string } | null>(await db.from("companies").select("name").eq("id", item.company_id).maybeSingle());
      const recent = must<Array<{ topic: string }>>(
        await db.from("ugc_items").select("topic").eq("company_id", item.company_id).neq("topic", "").neq("status", "cancelled")
          .order("updated_at", { ascending: false }).limit(10),
      );
      const draft = await draftScript(
        { companyName: company?.name ?? "", brief: plan?.brief ?? "", trendNotes: plan?.trend_notes ?? "", topic: item.topic, language: item.language, recentTopics: recent.map((r) => r.topic) },
        { apiKey, models: modelsFor("script", env("UGC_SCRIPT_MODELS")) },
        { fetch, now: Date.now, log: (m) => console.warn(m) },
      );
      if (!draft.ok) return false;
      renderPlan(draft.script, false); // a script too long to film is not saved
      const updated = must<{ id: string } | null>(
        await db.from("ugc_items").update({
          topic: draft.topic, script: draft.script, status: "approved", approved_at: new Date().toISOString(),
          edited: true, version: item.version + 1, updated_at: new Date().toISOString(),
        }).eq("id", item.id).eq("version", item.version).eq("status", "planned").select("id").maybeSingle(),
      );
      return !!updated;
    },

    async newestPresenter(companyId) {
      const rows = must<Array<{ id: string }>>(
        await db.from("ugc_presenters").select("id").eq("company_id", companyId).is("revoked_at", null).order("created_at", { ascending: false }).limit(1),
      );
      return rows[0]?.id ?? null;
    },

    async queueRender(item, presenterId, plan) {
      must(await db.rpc("ugc_queue_render", {
        p_company: item.company_id, p_item: item.id, p_version: item.version, p_presenter: presenterId,
        p_model: plan.model, p_seconds: plan.seconds, p_cents: plan.cents,
      }));
    },

    async autoPublications() {
      let made = 0;
      for (const plan of await autoCompanies()) {
        const jobs = must<Array<{ id: string; item_version: number; item: { version: number; status: string; topic: string; scheduled_for: string } }>>(
          await db.from("ugc_render_jobs").select("id,item_version,item:ugc_items!inner(version,status,topic,scheduled_for)")
            .eq("company_id", plan.company_id).eq("status", "done").gt("item.scheduled_for", new Date().toISOString()),
        );
        const posted = new Set(must<Array<{ job_id: string }>>(
          await db.from("ugc_publications").select("job_id").eq("company_id", plan.company_id),
        ).map((p) => p.job_id));
        for (const job of jobs) {
          if (posted.has(job.id) || job.item.version !== job.item_version || job.item.status !== "approved") continue;
          const { error } = await db.rpc("ugc_create_publication", {
            p_company: plan.company_id, p_job: job.id, p_caption: withDisclosure(job.item.topic, plan.language), p_user: null,
          });
          if (!error) made++;
        }
      }
      return made;
    },

    async claimRenders(limit) {
      return must<Job[]>(await db.rpc("ugc_claim_renders", { p_limit: limit }));
    },

    async renderInput(job) {
      const item = must<{ script: string; voice_path: string | null; version: number } | null>(
        await db.from("ugc_items").select("script,voice_path,version").eq("id", job.item_id).maybeSingle(),
      );
      const face = must<{ portrait_path: string } | null>(
        await db.from("ugc_presenters").select("portrait_path").eq("id", job.presenter_id).is("revoked_at", null).maybeSingle(),
      );
      if (!item || !face || item.version !== job.item_version) return null;
      return { script: item.script, voicePath: item.voice_path, portraitPath: face.portrait_path, language: await language(job.company_id) };
    },

    async signedUrl(path) {
      const data = must<{ signedUrl: string } | null>(await db.storage.from(BUCKET).createSignedUrl(path, 86400));
      if (!data) throw new Error("file_missing");
      return data.signedUrl;
    },

    async submittedRenders(limit) {
      return must<Job[]>(await db.from("ugc_render_jobs").select(JOB).eq("status", "submitted").order("updated_at").limit(limit));
    },

    async updateJob(id, patch) {
      must(await db.from("ugc_render_jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id));
    },

    async setSpend(spendId, cents) {
      must(await db.from("ugc_spend").update({ cents }).eq("id", spendId));
    },

    async saveVideo(job, bytes) {
      const path = `${job.company_id}/videos/${job.id}.mp4`;
      must(await db.storage.from(BUCKET).upload(path, bytes, { contentType: "video/mp4", upsert: true }));
      return path;
    },

    async claimPublications(limit) {
      return must<Publication[]>(await db.rpc("ugc_claim_publications", { p_limit: limit }));
    },

    async videoPath(jobId) {
      return must<{ output_path: string | null } | null>(
        await db.from("ugc_render_jobs").select("output_path").eq("id", jobId).maybeSingle(),
      )?.output_path ?? null;
    },

    async instagram(companyId) {
      const row = must<{ ig_user_id: string; token_ciphertext: string; token_iv: string; token_key_version: number } | null>(
        await db.from("ugc_instagram").select("ig_user_id,token_ciphertext,token_iv,token_key_version").eq("company_id", companyId).maybeSingle(),
      );
      if (!row) return null;
      const token = await unseal({ ciphertext: row.token_ciphertext, iv: row.token_iv, key_version: row.token_key_version }, keyRingFromEnv(env));
      return { userId: row.ig_user_id, token };
    },

    async movePublication(post, from, patch) {
      const row = must<{ id: string } | null>(
        await db.from("ugc_publications").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", post.id).eq("revision", post.revision).eq("status", from).select("id").maybeSingle(),
      );
      return !!row;
    },
  };
}
