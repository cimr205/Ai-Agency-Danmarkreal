import assert from "node:assert/strict";
import { type Job, type Publication, type Store, tick, withDisclosure } from "./engine.ts";
import { pollVideo, renderPlan, SPEAKING_MODEL, VOICE_MODEL, wavSeconds } from "./media.ts";
import { authorizeUrl, connect } from "./instagram.ts";

const job: Job = { id: "j", company_id: "c", item_id: "i", item_version: 1, presenter_id: "p", spend_id: "s", model: SPEAKING_MODEL, seconds: 10, polling_url: "https://openrouter.ai/api/v1/videos/x", created_at: "" };
const NOW = Date.parse("2027-01-04T10:00:00Z");

function memory(over: Partial<Store> = {}) {
  const log: Array<[string, unknown]> = [];
  const store: Store = {
    autoItems: async () => [],
    autoScript: async () => true,
    newestPresenter: async () => "p",
    queueRender: async (...a) => void log.push(["queue", a]),
    autoPublications: async () => 0,
    claimRenders: async () => [],
    renderInput: async () => ({ script: "Hej", language: "da", portraitPath: "face", voicePath: null }),
    signedUrl: async (p) => `https://files.test/${p}`,
    submittedRenders: async () => [],
    updateJob: async (_id, patch) => void log.push(["job", patch]),
    setSpend: async (_id, cents) => void log.push(["spend", cents]),
    saveVideo: async () => "c/videos/j.mp4",
    claimPublications: async () => [],
    language: async () => "da",
    videoPath: async () => "c/videos/j.mp4",
    instagram: async () => ({ userId: "17", token: "t" }),
    movePublication: async (_id, from, patch) => {
      log.push(["post", { from, ...patch }]);
      return true;
    },
    ...over,
  };
  return { store, log };
}

function http(handler: (url: string, init?: RequestInit) => Response) {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher = ((url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return Promise.resolve(handler(url, init));
  }) as unknown as typeof fetch;
  return { fetcher, seen };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
job.created_at = new Date(NOW).toISOString();
const run = (store: Store, fetcher: typeof fetch) =>
  tick({ store, media: { fetch: fetcher, apiKey: "secret" }, fetch: fetcher, now: () => NOW, log: () => {} });

const post: Publication = { id: "u", company_id: "c", job_id: "j", caption: "x", scheduled_for: new Date(NOW - 1000).toISOString(), status: "processing", container_id: "box", ig_user_id: "17", revision: "r1" };

Deno.test("a recorded voice picks the lip-sync model and books the longest length", () => {
  assert.equal(renderPlan("Hej med jer", false).model, SPEAKING_MODEL);
  assert.deepEqual(renderPlan("Hej", true), { model: VOICE_MODEL, seconds: 60, cents: 300 });
  // 5 s of reference video plus the reference image
  assert.equal(renderPlan("Hej", false).cents, 44);
  assert.throws(() => renderPlan("ord ".repeat(70), false), /ugc_script_too_long/);
});

Deno.test("every caption says AI, once", () => {
  assert.equal(withDisclosure("Se med", "da"), "Se med\n\nAI-genereret video.");
  assert.equal(withDisclosure("Se med\n\nAI-genereret video.", "da"), "Se med\n\nAI-genereret video.");
  assert.ok(withDisclosure("a".repeat(2200), "en").endsWith("AI-generated video."));
});

Deno.test("a refused render costs nothing; a lost reply is parked and never resent", async () => {
  for (const [status, expected, spend] of [[402, "failed", true], [500, "unknown", false]] as const) {
    const { store, log } = memory({ claimRenders: async () => [job] });
    await run(store, http(() => json({}, status)).fetcher);
    assert.equal((log.find(([k]) => k === "job")![1] as { status: string }).status, expected);
    assert.equal(log.some(([k]) => k === "spend"), spend);
  }
});

Deno.test("a finished video is stored and the real price replaces the estimate", async () => {
  const { store, log } = memory({ submittedRenders: async () => [job] });
  const { fetcher, seen } = http((url) =>
    url.includes("/videos/x") ? json({ status: "completed", urls: ["https://cdn.test/out.mp4"], usage: { cost: 0.61 } }) : new Response(new Uint8Array([1, 2, 3])));
  await run(store, fetcher);
  assert.deepEqual(log, [["job", { status: "done", output_path: "c/videos/j.mp4", error: null }], ["spend", 61]]);
  // the API key never leaves for another host
  assert.deepEqual(seen[1].init?.headers, {});
});

Deno.test("the key is not sent to a polling address on another host", async () => {
  const { fetcher, seen } = http(() => json({}));
  await assert.rejects(pollVideo({ fetch: fetcher, apiKey: "secret" }, "https://evil.test/x"));
  assert.equal(seen.length, 0);
});

Deno.test("a due, processed reel is published once, declared as AI", async () => {
  const uploaded = http(() => json({ id: "box" }));
  await run(memory({ claimPublications: async () => [{ ...post, status: "scheduled", container_id: null }] }).store, uploaded.fetcher);
  const sent = JSON.parse(String(uploaded.seen[0].init?.body));
  assert.equal(sent.is_ai_generated, true);
  assert.ok(sent.caption.endsWith("AI-genereret video."));
  assert.ok(!uploaded.seen.some((r) => r.url.endsWith("media_publish")));

  const { store, log } = memory({ claimPublications: async () => [post] });
  await run(store, http((url) => url.includes("status_code") ? json({ status_code: "FINISHED" }) : json({ id: "m1" })).fetcher);
  assert.deepEqual(log, [["post", { from: "processing", status: "publishing" }], ["post", { from: "publishing", status: "published", media_id: "m1", error: null }]]);
});

Deno.test("nothing is published early, after a cancel, or twice after a lost reply", async () => {
  const finished = () => http((url) => url.includes("status_code") ? json({ status_code: "FINISHED" }) : json({}, 500));
  const early = finished();
  await run(memory({ claimPublications: async () => [{ ...post, scheduled_for: new Date(NOW + 60_000).toISOString() }] }).store, early.fetcher);
  assert.ok(!early.seen.some((r) => r.url.endsWith("media_publish")));

  const cancelled = finished();
  await run(memory({ claimPublications: async () => [post], movePublication: async () => false }).store, cancelled.fetcher);
  assert.ok(!cancelled.seen.some((r) => r.url.endsWith("media_publish")));

  const { store, log } = memory({ claimPublications: async () => [post] });
  await run(store, finished().fetcher);
  assert.equal((log.at(-1)![1] as { status: string }).status, "unknown");
});

Deno.test("automatic mode drafts first and orders the video only for approved text", async () => {
  const item = { id: "i", company_id: "c", version: 1, script: "", topic: "", language: "da" as const, voice_path: null };
  const drafted: string[] = [];
  const { store, log } = memory({
    autoItems: async () => [{ ...item, status: "planned" }, { ...item, id: "k", status: "approved", script: "Hej" }],
    autoScript: async (i) => (drafted.push(i.id), true),
  });
  await run(store, http(() => json({})).fetcher);
  assert.deepEqual(drafted, ["i"]);
  assert.equal(log.filter(([k]) => k === "queue").length, 1);
});

Deno.test("connecting requires the publishing permission", async () => {
  const app = { appId: "1", appSecret: "s", redirectUri: "https://app.test/cb" };
  assert.ok(authorizeUrl(app, "abc").includes("instagram_business_content_publish"));
  await assert.rejects(connect(http(() => json({ data: [{ access_token: "a", user_id: "1", permissions: "instagram_business_basic" }] })).fetcher, app, "code"), /permission/);
});

function wav(seconds: number, rate = 32000): Uint8Array {
  const data = seconds * rate;
  const out = new Uint8Array(44 + data);
  const view = new DataView(out.buffer);
  const put = (at: number, s: string) => out.set([...s].map((c) => c.charCodeAt(0)), at);
  put(0, "RIFF"); put(8, "WAVE"); put(12, "fmt "); view.setUint32(16, 16, true); view.setUint32(28, rate, true);
  put(36, "data"); view.setUint32(40, 10, true); // a header that understates the length
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate / 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  return out;
}

Deno.test("a recording is measured by what is in the file, and a long one is never sent", async () => {
  assert.equal(wavSeconds(wav(12)), 12);
  const inflated = wav(90);
  new DataView(inflated.buffer).setUint32(28, 10_000_000, true);
  assert.equal(wavSeconds(inflated), null);
  assert.equal(wavSeconds(new Uint8Array(100)), null);
  const { store, log } = memory({ claimRenders: async () => [job], renderInput: async () => ({ script: "Hej", language: "da", portraitPath: "f", voicePath: "v" }) });
  const { fetcher, seen } = http(() => new Response(wav(90) as unknown as BodyInit));
  await run(store, fetcher);
  assert.equal(seen.length, 1);
  assert.equal((log[0][1] as { status: string }).status, "failed");
});

Deno.test("a post released to another Instagram account stays put", async () => {
  const { fetcher, seen } = http(() => json({ id: "x" }));
  await run(memory({ claimPublications: async () => [{ ...post, ig_user_id: "99" }] }).store, fetcher);
  assert.equal(seen.length, 0);
});

Deno.test("a job booked last month is not sent", async () => {
  const old = { ...job, created_at: new Date(NOW - 40 * 86_400_000).toISOString() };
  const { store, log } = memory({ claimRenders: async () => [old] });
  const { fetcher, seen } = http(() => json({ id: "v" }));
  await run(store, fetcher);
  assert.equal(seen.length, 0);
  assert.equal((log.find(([k]) => k === "job")![1] as { error: string }).error, "month_changed");
});

Deno.test("a finished job without video or price keeps its booking", async () => {
  const { store, log } = memory({ submittedRenders: async () => [job] });
  await run(store, http(() => json({ status: "completed" })).fetcher);
  assert.equal(log.some(([k]) => k === "spend"), false);
});
