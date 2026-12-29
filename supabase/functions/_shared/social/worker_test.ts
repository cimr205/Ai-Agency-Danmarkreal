// Publish worker: approval gate, tenant isolation, retries, duplicate prevention, status sync.
import { test } from "node:test";
import assert from "node:assert/strict";
import { publishPost, syncPostStatus } from "./worker.ts";
import { FakeOpenPost, json, MemStore, workerDeps } from "./testkit.ts";

const T0 = Date.parse("2026-12-12T10:00:00Z");

function setup() {
  let now = T0;
  const store = new MemStore(() => now);
  const server = new FakeOpenPost();
  store.workspaces.set("co-a", "ws_a");
  store.workspaces.set("co-b", "ws_b");
  store.addAccount({ id: "acct-a", company_id: "co-a" });
  store.addAccount({ id: "acct-b", company_id: "co-b" });
  return { store, server, advance: (ms: number) => (now += ms), nowDate: () => new Date(now) };
}

test("tenant isolation: company B cannot read, claim or publish company A's post", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  await assert.rejects(publishPost("co-b", "p1", workerDeps(store, server)), /Post not found/);
  assert.equal(await store.getPost("co-b", "p1"), null);
  assert.equal(await store.accountExternalId("co-b", "acct-a"), null);
  await assert.rejects(store.updatePost("co-b", "p1", { status: "published" }), /cross-tenant/);
  assert.equal(server.log.length, 0);
  assert.equal(store.posts.get("p1")!.status, "approved");
});

test("tenant isolation: a post pointing at another tenant's account is refused before any provider call", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-b" });
  const r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome, "blocked");
  assert.equal(server.log.length, 0);
});

test("approval: a post that needs approval is never sent to OpenPost", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a", approval_required: true, approved_at: null, status: "awaiting_approval" });
  const r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome, "blocked");
  if (r.outcome === "blocked") assert.equal(r.reason.code, "first_publish_needs_approval");
  assert.equal(server.log.length, 0);
});

test("approval: once approved, the same post publishes", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a", approval_required: true, approved_at: "2026-12-12T09:00:00Z" });
  const r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome, "scheduled");
});

test("happy path: upload → create → publish-now; repeat call is a no-op (no duplicate)", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  const deps = workerDeps(store, server);
  assert.equal((await publishPost("co-a", "p1", deps)).outcome, "scheduled");
  assert.equal((await publishPost("co-a", "p1", deps)).outcome, "already_done");
  assert.equal(server.publications.size, 1);
  assert.equal(server.calls("POST", /publish-now$/).length, 1);
  const p = store.posts.get("p1")!;
  assert.equal(p.status, "scheduled");
  assert.ok(p.openpost_publication_id);
  const created = server.calls("POST", /\/publications$/)[0];
  assert.equal(created.headers.get("idempotency-key"), "key-p1");
  assert.deepEqual((created.body as { social_account_ids: string[] }).social_account_ids, ["acc_acct-a"]);
});

test("future time uses /schedule with scheduled_at, not publish-now", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a", scheduled_for: "2026-12-13T09:30:00Z" });
  await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(server.calls("POST", /\/schedule$/).length, 1);
  assert.equal(server.calls("POST", /publish-now$/).length, 0);
  assert.equal((server.calls("POST", /\/publications$/)[0].body as { scheduled_at: string }).scheduled_at, "2026-12-13T09:30:00Z");
});

test("concurrent publish of the same post: only one claim reaches OpenPost", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  const deps = workerDeps(store, server);
  const [a, b] = await Promise.all([publishPost("co-a", "p1", deps), publishPost("co-a", "p1", deps)]);
  assert.deepEqual([a.outcome, b.outcome].sort(), ["already_done", "scheduled"]);
  assert.equal(server.calls("POST", /\/publications$/).length, 1);
});

test("429 on every attempt → failed + retryable with next_attempt_at from Retry-After; retry later publishes once", async () => {
  const { store, server, advance, nowDate } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  for (let i = 0; i < 3; i++) server.faults.push({ match: (m, p) => m === "POST" && p.endsWith("/publications"), out: json(429, { code: "rate_limited" }, { "retry-after": "120" }) });
  const deps = workerDeps(store, server, { now: nowDate });
  const r = await publishPost("co-a", "p1", deps);
  assert.equal(r.outcome, "failed");
  if (r.outcome === "failed") {
    assert.equal(r.retryable, true);
    assert.equal(r.next_attempt_at, new Date(T0 + 120_000).toISOString());
  }
  // Not due yet → claim refused.
  assert.equal((await publishPost("co-a", "p1", deps)).outcome, "blocked");
  advance(121_000);
  assert.equal((await publishPost("co-a", "p1", deps)).outcome, "scheduled");
  assert.equal(server.publications.size, 1);
});

test("timeout with lost reply: next attempt replays the same Idempotency-Key → exactly one publication", async () => {
  const { store, server, advance, nowDate } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  // Server creates the publication each time, but every reply in the first attempt is lost.
  for (let i = 0; i < 3; i++) server.faults.push({ match: (m, p) => m === "POST" && p.endsWith("/publications"), out: "timeout", afterHandling: true });
  const deps = workerDeps(store, server, { now: nowDate });
  const first = await publishPost("co-a", "p1", deps);
  assert.equal(first.outcome, "failed");
  assert.equal(store.posts.get("p1")!.openpost_publication_id, null);
  advance(10 * 60_000);
  const second = await publishPost("co-a", "p1", deps);
  assert.equal(second.outcome, "scheduled");
  assert.equal(server.publications.size, 1, "no duplicate publication");
  assert.equal(server.calls("POST", /publish-now$/).length, 1);
});

test("409 revision conflict: fresh revision recorded, retry succeeds without a second publication", async () => {
  const { store, server, advance, nowDate } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  server.faults.push({ match: (m, p) => m === "POST" && p.endsWith("/publish-now"), out: json(409, { code: "revision_conflict" }) });
  const deps = workerDeps(store, server, { now: nowDate });
  const r = await publishPost("co-a", "p1", deps);
  assert.equal(r.outcome, "failed");
  if (r.outcome === "failed") assert.equal(r.retryable, false);
  assert.equal(store.posts.get("p1")!.last_error_code, "revision_conflict");
  // A human/operator retry: re-queue it.
  store.posts.get("p1")!.status = "approved";
  advance(60_000);
  assert.equal((await publishPost("co-a", "p1", deps)).outcome, "scheduled");
  assert.equal(server.publications.size, 1);
});

test("expired/invalid OpenPost token (401) → failed, not retried", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  server.faults.push({ match: () => true, out: json(401, { code: "token_expired" }) });
  const r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome, "failed");
  if (r.outcome === "failed") {
    assert.equal(r.retryable, false);
    assert.equal(r.next_attempt_at, null);
  }
});

test("provider_readiness (e.g. TikTok app not audited) → BLOCKED with explanation", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  server.faults.push({ match: (m, p) => p.endsWith("/publish-now"), out: json(422, { code: "provider_readiness", detail: "Direct Post not approved" }) });
  const r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome, "blocked");
  assert.equal(store.posts.get("p1")!.status, "blocked");
});

test("emergency stop, paused account and needs_reauth are refused by the claim", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  store.emergency.add("co-a");
  let r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome === "blocked" && r.reason.code, "emergency_stop");
  store.emergency.clear();
  store.accounts.get("acct-a")!.status = "needs_reauth";
  r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome === "blocked" && r.reason.code, "account_needs_reauth");
  store.accounts.get("acct-a")!.status = "connected";
  store.accounts.get("acct-a")!.policy.paused = true;
  r = await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(r.outcome === "blocked" && r.reason.code, "account_paused");
  assert.equal(server.log.length, 0);
});

test("daily limit is enforced at claim time", async () => {
  const { store, server } = setup();
  store.accounts.get("acct-a")!.policy.max_posts_per_day = 1;
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  store.addPost({ id: "p2", company_id: "co-a", social_account_id: "acct-a", idempotency_key: "key-p2" });
  assert.equal((await publishPost("co-a", "p1", workerDeps(store, server))).outcome, "scheduled");
  const r = await publishPost("co-a", "p2", workerDeps(store, server));
  assert.equal(r.outcome === "blocked" && r.reason.code, "daily_limit");
});

test("status sync: published only when the provider returns an id/url", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  const deps = workerDeps(store, server);
  await publishPost("co-a", "p1", deps);
  server.renditionState["acc_acct-a"] = { delivery: { state: "published" } };
  assert.equal((await syncPostStatus("co-a", "p1", deps)).outcome, "pending", "a 'published' word without provider id is not trusted");
  server.renditionState["acc_acct-a"] = { delivery: { state: "published", external_id: "7311", external_url: "https://www.tiktok.com/@x/video/7311" } };
  assert.equal((await syncPostStatus("co-a", "p1", deps)).outcome, "published");
  const p = store.posts.get("p1")!;
  assert.equal(p.external_post_id, "7311");
  assert.equal(p.status, "published");
});

test("status sync: retryable rendition error → one provider retry; non-retryable → failed", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  const deps = workerDeps(store, server);
  await publishPost("co-a", "p1", deps);
  server.renditionState["acc_acct-a"] = { error_code: "provider_timeout", error_retryable: true, delivery: { state: "retrying" } };
  assert.equal((await syncPostStatus("co-a", "p1", deps)).outcome, "pending");
  assert.equal(server.calls("POST", /\/retry$/).length, 1);
  server.renditionState["acc_acct-a"] = { error_code: "media_rejected", error_retryable: false, error_message: "Video too short" };
  const r = await syncPostStatus("co-a", "p1", deps);
  assert.equal(r.outcome, "failed");
  assert.equal(store.posts.get("p1")!.last_error, "Video too short");
  assert.equal(server.calls("POST", /\/retry$/).length, 1);
});

test("audit events never carry tokens", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a" });
  await publishPost("co-a", "p1", workerDeps(store, server));
  const dump = JSON.stringify(store.events);
  assert.ok(!dump.includes("op-token"));
  assert.ok(store.events.some((e) => e.event === "openpost.publication_created"));
});

test("worker crash recovery: a stale 'scheduling' post re-reads its publication and schedules it without creating another", async () => {
  const { store, server, advance, nowDate } = setup();
  const deps = workerDeps(store, server, { now: nowDate });
  const pub = await deps.publisher.createPublication({ workspace_id: "ws_a", title: "t", source_text: "s", content_profile: "short_video", creation_preset: "short_video", social_account_ids: ["acc_acct-a"], media: [{ media_id: "m" }] }, "key-p1");
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a", status: "scheduling", openpost_publication_id: pub.id, openpost_revision: pub.revision, attempt_count: 1 });
  assert.equal((await publishPost("co-a", "p1", deps)).outcome, "already_done", "a fresh claim is left alone");
  advance(11 * 60_000);
  assert.equal((await publishPost("co-a", "p1", deps)).outcome, "scheduled");
  assert.equal(server.publications.size, 1);
  assert.equal(server.calls("POST", /\/publications$/).length, 1);
  assert.equal(server.calls("POST", /publish-now$/).length, 1);
});

test("a campaign photo publishes as an image post, a YouTube video with its title and visibility", async () => {
  const { store, server } = setup();
  store.addPost({ id: "img", company_id: "co-a", social_account_id: "acct-a", platform: "instagram", media_url: "content-media:co-a/x.jpg", media_mime: "image/jpeg" });
  store.addPost({ id: "yt", company_id: "co-a", social_account_id: "acct-a", platform: "youtube", publish_settings: { title: "Nyt bad", privacy: "public" } });
  const deps = workerDeps(store, server);
  await publishPost("co-a", "img", deps);
  await publishPost("co-a", "yt", deps);
  const [image, video] = server.calls("POST", /\/publications$/).map((c) => c.body as Record<string, unknown>);
  assert.equal(image.content_profile, "image_post");
  assert.equal(image.creation_preset, "post");
  assert.deepEqual(image.social_account_ids, ["acc_acct-a"]);
  assert.equal(video.social_account_ids, undefined);
  const [rendition] = video.renditions as Array<Record<string, unknown>>;
  assert.equal(rendition.title, "Nyt bad");
  assert.deepEqual(rendition.settings, { privacy: "public" });
});

test("a post planned a few seconds ahead is scheduled, never published at once", async () => {
  const { store, server } = setup();
  store.addPost({ id: "p1", company_id: "co-a", social_account_id: "acct-a", scheduled_for: "2026-12-12T10:00:20Z" });
  await publishPost("co-a", "p1", workerDeps(store, server));
  assert.equal(server.calls("POST", /\/schedule$/).length, 1);
  assert.equal(server.calls("POST", /\/publish-now$/).length, 0);
});
