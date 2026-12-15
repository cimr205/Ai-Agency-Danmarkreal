// Connector contract tests for the OpenPost adapter (no network).
// Run: deno test supabase/functions/_shared/social/   or   node --test supabase/functions/_shared/social/
import { test } from "node:test";
import assert from "node:assert/strict";
import { backoffMs, OpenPostAdapter, openPostConfigFromEnv, ProviderError } from "./openpost.ts";
import { adapterFor, FakeOpenPost, fakeFetch, json } from "./testkit.ts";

const env = (m: Record<string, string>) => (k: string) => m[k];

test("config: requires https origin + token, strips /api/v1, rejects plain http", () => {
  assert.equal(openPostConfigFromEnv(env({})), null);
  assert.equal(openPostConfigFromEnv(env({ OPENPOST_BASE_URL: "http://post.example.com", OPENPOST_API_TOKEN: "t" })), null);
  const cfg = openPostConfigFromEnv(env({ OPENPOST_BASE_URL: "https://post.example.com/api/v1/", OPENPOST_API_TOKEN: "t" }))!;
  assert.equal(cfg.origin, "https://post.example.com");
  assert.equal(cfg.maxAttempts, 3);
});

test("getAuthUrl calls the documented path with workspace_id and Instagram connection_mode", async () => {
  const log: Array<{ method: string; path: string; headers: Headers; body: unknown }> = [];
  let seen: URL | null = null;
  const a = new OpenPostAdapter({ origin: "https://op.test", token: "op-token", timeoutMs: 1000, maxAttempts: 1 }, {
    fetch: fakeFetch(({ url }) => { seen = url; return json(200, { url: "https://www.instagram.com/oauth/authorize?x=1" }); }, log),
    sleep: async () => {}, now: () => 0,
  });
  const url = await a.getAuthUrl("instagram", "ws_1", { connectionMode: "instagram_login" });
  assert.match(url, /^https:\/\/www\.instagram\.com/);
  assert.equal(seen!.pathname, "/api/v1/accounts/instagram/auth-url");
  assert.equal(seen!.searchParams.get("workspace_id"), "ws_1");
  assert.equal(seen!.searchParams.get("connection_mode"), "instagram_login");
  assert.equal(log[0].headers.get("authorization"), "Bearer op-token");
});

test("getAuthUrl never forwards connection_mode for TikTok and rejects a non-https URL", async () => {
  let seen: URL | null = null;
  const a = new OpenPostAdapter({ origin: "https://op.test", token: "op-token", timeoutMs: 1000, maxAttempts: 1 }, {
    fetch: fakeFetch(({ url }) => { seen = url; return json(200, { url: "javascript:alert(1)" }); }), sleep: async () => {}, now: () => 0,
  });
  await assert.rejects(a.getAuthUrl("tiktok", "ws_1", { connectionMode: "instagram_login" }), ProviderError);
  assert.equal(seen!.searchParams.has("connection_mode"), false);
});

test("OAuth error mapping: 401 → auth (not retryable), provider_readiness → readiness, 403 → forbidden", async () => {
  const mk = (res: Response) => new OpenPostAdapter({ origin: "https://op.test", token: "x", timeoutMs: 1000, maxAttempts: 3 }, {
    fetch: fakeFetch(() => res.clone()), sleep: async () => {}, now: () => 0,
  });
  const e401 = await mk(json(401, { code: "token_expired", detail: "expired" })).listAccounts("ws").catch((e) => e);
  assert.equal(e401.kind, "auth");
  assert.equal(e401.retryable, false);
  const eReady = await mk(json(422, { code: "provider_readiness", detail: "TikTok app not audited" })).getAuthUrl("tiktok", "ws").catch((e) => e);
  assert.equal(eReady.kind, "readiness");
  const e403 = await mk(json(403, { code: "workspace_role_required" })).listAccounts("ws").catch((e) => e);
  assert.equal(e403.kind, "forbidden");
});

test("429 honours Retry-After on safe reads, then succeeds", async () => {
  let n = 0;
  const sleeps: number[] = [];
  const a = new OpenPostAdapter({ origin: "https://op.test", token: "t", timeoutMs: 1000, maxAttempts: 3 }, {
    fetch: fakeFetch(() => (++n === 1 ? json(429, { code: "rate_limited" }, { "retry-after": "7" }) : json(200, [{ id: "a1", platform: "tiktok", account_id: "x", account_username: "u", account_avatar_url: null, is_active: true }]))),
    sleep: async (ms) => void sleeps.push(ms), now: () => 0,
  });
  const accounts = await a.listAccounts("ws");
  assert.equal(accounts.length, 1);
  assert.deepEqual(sleeps, [7000]);
});

test("429 on every attempt surfaces rate_limited with retryAfterMs", async () => {
  const a = new OpenPostAdapter({ origin: "https://op.test", token: "t", timeoutMs: 1000, maxAttempts: 2 }, {
    fetch: fakeFetch(() => json(429, { code: "rate_limited" }, { "retry-after": "30" })), sleep: async () => {}, now: () => 0,
  });
  const e = await a.listAccounts("ws").catch((x) => x);
  assert.equal(e.kind, "rate_limited");
  assert.equal(e.retryAfterMs, 30_000);
});

test("timeout: safe read retried; non-idempotent write is attempted exactly once", async () => {
  let reads = 0;
  let writes = 0;
  const a = new OpenPostAdapter({ origin: "https://op.test", token: "t", timeoutMs: 1000, maxAttempts: 3 }, {
    fetch: fakeFetch(({ method }) => {
      if (method === "GET") return ++reads < 3 ? "timeout" : json(200, []);
      writes++;
      return "timeout";
    }),
    sleep: async () => {}, now: () => 0,
  });
  assert.deepEqual(await a.listAccounts("ws"), []);
  assert.equal(reads, 3);
  const e = await a.retryRendition("pub_1", "acc_1").catch((x) => x);
  assert.equal(e.kind, "timeout");
  assert.equal(writes, 1);
});

test("idempotent create: timeouts after the server did the work replay the same publication (no duplicate)", async () => {
  const server = new FakeOpenPost();
  // The first two replies are lost after the server created the publication.
  server.faults.push({ match: (m, p) => m === "POST" && p === "/api/v1/publications", out: "timeout", afterHandling: true });
  server.faults.push({ match: (m, p) => m === "POST" && p === "/api/v1/publications", out: "timeout", afterHandling: true });
  const a = adapterFor(server);
  const input = { workspace_id: "ws", title: "t", source_text: "s", content_profile: "short_video", creation_preset: "short_video" as const, social_account_ids: ["acc"], media: [{ media_id: "m" }] };
  const pub = await a.createPublication(input, "post-123");
  assert.equal(server.publications.size, 1);
  assert.equal(pub.id, [...server.publications.keys()][0]);
  const keys = new Set(server.calls("POST", /\/publications$/).map((c) => c.headers.get("idempotency-key")));
  assert.deepEqual([...keys], ["post-123"]);
});

test("media upload: bearer only goes to OpenPost, never to external storage URLs", async () => {
  const seen: Array<{ url: string; auth: string | null }> = [];
  const a = new OpenPostAdapter({ origin: "https://op.test", token: "secret-op", timeoutMs: 1000, maxAttempts: 1 }, {
    fetch: (async (u: string, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      seen.push({ url: String(u), auth: h.get("authorization") });
      if (String(u).endsWith("/media/upload-session")) return json(200, { media_id: "m1", deduped: false, upload: { method: "PUT", url: "https://bucket.s3.test/presigned?sig=1", headers: { "x-amz": "1" } } });
      if (String(u).startsWith("https://bucket")) return new Response(null, { status: 200 });
      return json(200, { id: "m1" });
    }) as typeof fetch,
    sleep: async () => {}, now: () => 0,
  });
  const id = await a.uploadMedia({ workspaceId: "ws", filename: "v.mp4", mime: "video/mp4", bytes: new Uint8Array([1]), idempotencyKey: "k" });
  assert.equal(id, "m1");
  const external = seen.find((s) => s.url.startsWith("https://bucket"))!;
  assert.equal(external.auth, null);
  assert.ok(seen.filter((s) => s.url.startsWith("https://op.test")).every((s) => s.auth === "Bearer secret-op"));
});

test("disconnect vs revoke use the documented paths", async () => {
  const server = new FakeOpenPost();
  const log: string[] = [];
  const a = new OpenPostAdapter({ origin: "https://op.test", token: "t", timeoutMs: 1000, maxAttempts: 1 }, {
    fetch: fakeFetch(({ method, path }) => { log.push(`${method} ${path}`); return new Response(null, { status: 204 }); }), sleep: async () => {}, now: () => 0,
  });
  void server;
  await a.disconnectAccount("acc 1");
  await a.revokeAccountGrant("acc_2");
  assert.deepEqual(log, ["DELETE /api/v1/accounts/acc%201", "DELETE /api/v1/accounts/acc_2/grant"]);
});

test("backoff grows and is capped", () => {
  assert.equal(backoffMs(1, () => 0), 250);
  assert.equal(backoffMs(3, () => 1), 2000);
  assert.ok(backoffMs(20, () => 1) <= 30_000);
});
