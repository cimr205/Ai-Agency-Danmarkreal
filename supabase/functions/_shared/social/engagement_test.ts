// YouTube comment replies: who gets one, and that nobody gets two.
import { test } from "node:test";
import assert from "node:assert/strict";
import { syncCommentReplies } from "./engagement.ts";
import { OpenPostAdapter, type OpenPostComment } from "./openpost.ts";
import { fakeFetch, json } from "./testkit.ts";

type Row = Record<string, unknown>;

const RULE = { id: "r1", company_id: "co-a", post_id: "pub_1", keywords: ["PRIS"], public_reply: "Se linket", activated_at: "2026-12-28T10:00:00Z", poll_cursor: null, platform: "youtube", active: true };

function comment(over: Partial<OpenPostComment> = {}): OpenPostComment {
  return { id: "c1", platform: "youtube", author_remote_id: "u1", author_name: "Bo", body: "pris tak", can_reply: true, remote_created_at: "2026-12-28T11:00:00Z", ...over };
}

function world(opts: { claim?: string; replyFails?: boolean; claimErrors?: number } = {}) {
  let claimErrors = opts.claimErrors ?? 0;
  const events: Row[] = [];
  const replies: string[] = [];
  const claimed = new Set<string>();
  const tables: Record<string, Row[]> = {
    social_comment_campaigns: [{ ...RULE }],
    social_openpost_workspaces: [{ company_id: "co-a", openpost_workspace_id: "ws_a" }],
    social_comment_events: events,
  };
  const db = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let patch: Row | null = null;
      const rows = () => tables[table].filter((r) => filters.every(([k, v]) => r[k] === undefined || r[k] === v));
      const run = () => {
        if (patch) rows().forEach((r) => Object.assign(r, patch));
        return { data: rows(), error: null };
      };
      const q = {
        select: () => q, order: () => q, limit: () => q,
        update: (p: Row) => ((patch = p), q),
        eq: (k: string, v: unknown) => (filters.push([k, v]), q),
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      return q;
    },
    async rpc(fn: string, args: { _event: { commentId: string; fromId: string }; _intent: string; _event_id: string }) {
      if (fn === "ingest_openpost_comment") {
        const id = `e-${args._event.commentId}`;
        events.push({ id, intent: args._intent, company_id: "co-a", platform: "youtube", comment_id: args._event.commentId, from: args._event.fromId, reply_queued_at: null, public_reply_sent_at: null, reply_error: null });
        return { data: { outcome: args._intent === "wants_offer" ? "lead" : "stored", event_id: id }, error: null };
      }
      const from = events.find((e) => e.id === args._event_id)!.from as string;
      if (claimErrors-- > 0) return { data: null, error: { message: "connection lost" } };
      if (opts.claim) return { data: opts.claim, error: null };
      if (claimed.has(from)) return { data: "already_answered", error: null };
      claimed.add(from);
      return { data: "claimed", error: null };
    },
  };
  let list: OpenPostComment[] = [comment()];
  const publisher = {
    listComments: async () => ({ items: list, cursor: null }),
    replyToComment: async (id: string) => {
      if (opts.replyFails) throw new Error("timeout");
      replies.push(id);
    },
  };
  return { db, publisher, events, replies, set: (c: OpenPostComment[]) => (list = c) };
}

test("a keyword comment is answered once, also when polled again and when the person writes twice", async () => {
  const w = world();
  assert.equal((await syncCommentReplies(w.db, w.publisher)).queued, 1);
  w.set([comment(), comment({ id: "c2", body: "PRIS igen" })]);
  assert.equal((await syncCommentReplies(w.db, w.publisher)).queued, 0);
  assert.deepEqual(w.replies, ["c1"]);
  assert.ok(w.events[0].reply_queued_at);
  assert.equal(w.events[0].public_reply_sent_at, null);
});

test("queued becomes sent only when OpenPost reports the reply", async () => {
  const w = world();
  await syncCommentReplies(w.db, w.publisher);
  w.set([comment({ replied_at: "2026-12-28T11:05:00Z" })]);
  await syncCommentReplies(w.db, w.publisher);
  assert.equal(w.events[0].public_reply_sent_at, "2026-12-28T11:05:00Z");
});

test("no reply: own, old, no keyword, not repliable or already answered by hand", async () => {
  for (const over of [
    { is_ours: true },
    { remote_created_at: "2026-12-28T09:00:00Z" },
    { body: "hvad koster det?" },
    { can_reply: false },
    { replied_at: "2026-12-28T11:01:00Z" },
    { platform: "facebook" },
  ] as Partial<OpenPostComment>[]) {
    const w = world();
    w.set([comment(over)]);
    await syncCommentReplies(w.db, w.publisher);
    assert.deepEqual(w.replies, [], JSON.stringify(over));
  }
});

test("a refused claim or a failed send is never retried", async () => {
  const stopped = world({ claim: "emergency_stop" });
  await syncCommentReplies(stopped.db, stopped.publisher);
  assert.deepEqual(stopped.replies, []);

  const broken = world({ replyFails: true });
  assert.equal((await syncCommentReplies(broken.db, broken.publisher)).failed, 1);
  assert.equal(broken.events[0].reply_error, "timeout");
  assert.equal((await syncCommentReplies(broken.db, broken.publisher)).failed, 0);
});

test("the OpenPost client pages through comments and sends a failing reply exactly once", async () => {
  const log: Array<{ method: string; path: string; headers: Headers; body: unknown }> = [];
  const api = new OpenPostAdapter(
    { origin: "https://post.example.test", token: "t", timeoutMs: 1000, maxAttempts: 3 },
    {
      fetch: fakeFetch(({ method }) => {
        if (method === "POST") return json(500, { status: 500 });
        return json(200, log.length === 1 ? { items: [comment({ id: "a" })], next_cursor: "n" } : { items: [comment({ id: "b" })] });
      }, log),
      sleep: async () => {}, now: () => 0,
    },
  );
  assert.deepEqual((await api.listComments("ws_a", "pub_1")).items.map((c) => c.id), ["a", "b"]);
  await assert.rejects(api.replyToComment("c1", "ws_a", "Hej", "e1"));
  assert.equal(log.filter((l) => l.method === "POST").length, 1);
});

test("a claim call that failed is tried again, an emergency stop is not replayed later", async () => {
  const flaky = world({ claimErrors: 1 });
  await syncCommentReplies(flaky.db, flaky.publisher);
  assert.deepEqual(flaky.replies, []);
  await syncCommentReplies(flaky.db, flaky.publisher);
  await syncCommentReplies(flaky.db, flaky.publisher);
  assert.deepEqual(flaky.replies, ["c1"]);

  const stopped = world({ claim: "emergency_stop" });
  await syncCommentReplies(stopped.db, stopped.publisher);
  assert.equal(stopped.events[0].reply_error, "emergency_stop");
});

test("a busy post is read on over several polls, newest page first each time", async () => {
  const log: Array<{ method: string; path: string; headers: Headers; body: unknown }> = [];
  const seen: Array<string | null> = [];
  const api = new OpenPostAdapter(
    { origin: "https://post.example.test", token: "t", timeoutMs: 1000, maxAttempts: 1 },
    {
      fetch: fakeFetch(({ url }) => {
        const at = url.searchParams.get("cursor");
        seen.push(at);
        const n = Number(at ?? 0);
        return json(200, { items: [comment({ id: `p${n}` })], next_cursor: n < 7 ? String(n + 1) : null });
      }, log),
      sleep: async () => {}, now: () => 0,
    },
  );
  const first = await api.listComments("ws_a", "pub_1", null, 3);
  assert.equal(first.cursor, "3");
  seen.length = 0;
  await api.listComments("ws_a", "pub_1", first.cursor, 3);
  assert.deepEqual(seen, [null, "3", "4"]);
});
