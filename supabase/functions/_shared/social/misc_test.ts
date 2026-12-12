// UGCdrop MCP client, token crypto/rotation, status mapping, readiness and audit redaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyRingFromEnv, seal, unseal } from "./crypto.ts";
import { readRendition } from "./publishState.ts";
import { readiness } from "./readiness.ts";
import { redact, reasonForCode } from "./supabaseStore.ts";
import { exchangeToken, extractAsset, McpClient, McpError, pkcePair, ugcdropToolUnknown } from "./ugcdrop.ts";
import { fakeFetch, json } from "./testkit.ts";

test("MCP: initialize → tools/list over Streamable HTTP (SSE), session id is carried", async () => {
  const seen: Array<{ method: string; session: string | null }> = [];
  const f = fakeFetch(({ body, headers }) => {
    const b = body as { id?: number; method: string };
    seen.push({ method: b.method, session: headers.get("mcp-session-id") });
    if (b.method === "initialize") return json(200, { jsonrpc: "2.0", id: b.id, result: { protocolVersion: "2025-06-18" } }, { "mcp-session-id": "s-1" });
    if (b.method === "notifications/initialized") return new Response(null, { status: 202 });
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: b.id, result: { tools: [{ name: "list_videos" }, { name: "get_video" }] } })}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  const c = new McpClient("https://mcp.ugcdrop.test/mcp", "tok", { fetch: f });
  await c.initialize();
  const tools = await c.listTools();
  assert.deepEqual(tools.map((t) => t.name), ["list_videos", "get_video"]);
  assert.deepEqual(seen.map((s) => s.session), [null, "s-1", "s-1"]);
});

test("MCP: expired UGCdrop token (401) is reported as sign-in required", async () => {
  const c = new McpClient("https://mcp.ugcdrop.test/mcp", "expired", { fetch: fakeFetch(() => json(401, {})) });
  const e = await c.initialize().catch((x) => x);
  assert.ok(e instanceof McpError);
  assert.equal(e.authRequired, true);
});

test("OAuth token exchange failure (invalid_grant) requires re-auth", async () => {
  const server = { issuer: "https://auth.test", authorization_endpoint: "https://auth.test/a", token_endpoint: "https://auth.test/t" };
  const e = await exchangeToken(server, { grant_type: "refresh_token", refresh_token: "r" }, { fetch: fakeFetch(() => json(400, { error: "invalid_grant" })) }).catch((x) => x);
  assert.equal(e.authRequired, true);
  assert.match(e.message, /invalid_grant/);
});

test("PKCE pair: S256 challenge differs from verifier and is URL-safe", async () => {
  const { verifier, challenge } = await pkcePair();
  assert.ok(verifier.length >= 43);
  assert.notEqual(verifier, challenge);
  assert.match(challenge, /^[A-Za-z0-9_-]+$/);
});

test("asset extraction: needs an https video URL; ignores non-video and javascript: URLs", () => {
  const ok = extractAsset({ content: [{ type: "text", text: JSON.stringify({ video: { id: 42, title: "Hook A", download_url: "https://cdn.ugcdrop.test/42.mp4?sig=1", duration: 18 } }) }] }, "fallback");
  assert.deepEqual(ok && { id: ok.id, url: ok.video_url, mime: ok.mime, d: ok.duration_s }, { id: "42", url: "https://cdn.ugcdrop.test/42.mp4?sig=1", mime: "video/mp4", d: 18 });
  assert.equal(extractAsset({ structuredContent: { url: "javascript:alert(1)" } }, "x"), null);
  assert.equal(extractAsset({ structuredContent: { url: "https://cdn.test/file.pdf" } }, "x"), null);
});

test("unknown UGCdrop tool → BLOCKED that lists the server's real tools", () => {
  const r = ugcdropToolUnknown(["list_videos", "get_video"]);
  assert.equal(r.code, "ugcdrop_tool_unknown");
  assert.match(r.da, /list_videos, get_video/);
});

test("token encryption: round trip, rotation keeps old rows readable, wrong key fails", async () => {
  const v1 = keyRingFromEnv((k) => ({ SOCIAL_TOKEN_ENCRYPTION_KEY: "a".repeat(40) } as Record<string, string>)[k]);
  const sealed = await seal("ugc-access-token", v1);
  assert.notEqual(sealed.ciphertext, "ugc-access-token");
  assert.equal(await unseal(sealed, v1), "ugc-access-token");
  const v2 = keyRingFromEnv((k) => ({ SOCIAL_TOKEN_ENCRYPTION_KEY: "b".repeat(40), SOCIAL_TOKEN_KEY_VERSION: "2", SOCIAL_TOKEN_ENCRYPTION_KEY_PREVIOUS: "a".repeat(40) } as Record<string, string>)[k]);
  assert.equal(await unseal(sealed, v2), "ugc-access-token");
  assert.equal((await seal("x", v2)).key_version, 2);
  await assert.rejects(unseal(sealed, { 1: "c".repeat(40) }));
  await assert.rejects(seal("x", {}), /not configured/);
  await assert.rejects(seal("x", { 1: "short" }), /at least 32/);
});

test("rendition mapping is conservative", () => {
  assert.equal(readRendition(undefined).kind, "pending");
  assert.equal(readRendition({ id: "r", platform: "tiktok", social_account_id: "a", delivery: { state: "published" } }).kind, "pending");
  assert.equal(readRendition({ id: "r", platform: "tiktok", social_account_id: "a", delivery: { external_url: "https://www.instagram.com/p/x" } }).kind, "published");
  assert.equal(readRendition({ id: "r", platform: "tiktok", social_account_id: "a", status: "failed" }).kind, "failed");
  assert.equal(readRendition({ id: "r", platform: "tiktok", social_account_id: "a", error_code: "e", error_retryable: true }).kind, "retryable");
  assert.equal(readRendition({ id: "r", platform: "tiktok", social_account_id: "a", error_code: "e" }).kind, "failed");
});

test("readiness lists concrete BLOCKED reasons and only unlocks publishing when everything is in place", () => {
  const none = readiness({ openpostConfigured: false, workspaceMapped: false, claudeConfigured: false, ugcdropConnected: false, ugcdropToolConfigured: false, connected: { instagram: 0, tiktok: 0 }, emergencyStop: false });
  assert.deepEqual(none.blocked.map((b) => b.code), ["openpost_not_configured", "claude_not_configured", "ugcdrop_not_connected", "account_not_connected", "account_not_connected"]);
  assert.equal(none.canConnect, false);
  const ready = readiness({ openpostConfigured: true, workspaceMapped: true, claudeConfigured: true, ugcdropConnected: true, ugcdropToolConfigured: true, connected: { instagram: 1, tiktok: 0 }, emergencyStop: false });
  assert.deepEqual(ready.canPublish, { instagram: true, tiktok: false });
  const stopped = readiness({ openpostConfigured: true, workspaceMapped: true, claudeConfigured: true, ugcdropConnected: true, ugcdropToolConfigured: true, connected: { instagram: 1, tiktok: 1 }, emergencyStop: true });
  assert.deepEqual(stopped.canPublish, { instagram: false, tiktok: false });
});

test("audit redaction drops token-like keys and values", () => {
  const out = redact({ access_token: "x", nested: { refresh_token: "y", ok: 1 }, header: "Bearer abc", jwt: "eyJhbGci", fine: "hello" });
  assert.deepEqual(out, { nested: { ok: 1 }, fine: "hello" });
});

test("claim codes map to user-facing reasons", () => {
  assert.equal(reasonForCode("daily_limit")?.code, "daily_limit");
  assert.equal(reasonForCode("unknown"), null);
});
