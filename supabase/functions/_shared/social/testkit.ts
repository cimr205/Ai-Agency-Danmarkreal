// Test doubles for the social flow: a fake OpenPost server (honours
// Idempotency-Key like the real API documents) and an in-memory Store that
// enforces company scoping and the same claim rules as the SQL function.
// Used only by *_test.ts files.

import { OpenPostAdapter } from "./openpost.ts";
import type { OpenPostPublication } from "./openpost.ts";
import { REASONS } from "./policy.ts";
import type { AutomationPolicy, SocialPost } from "./types.ts";
import { DEFAULT_POLICY } from "./types.ts";
import { RETRY_LEASE_MS, type ClaimResult, type PostEvent, type Store, type WorkerDeps } from "./worker.ts";

export type Handler = (req: { method: string; path: string; headers: Headers; body: unknown; url: URL }) => Response | "timeout" | Promise<Response | "timeout">;

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

export function fakeFetch(handler: Handler, log: Array<{ method: string; path: string; headers: Headers; body: unknown }> = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const headers = new Headers(init?.headers);
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    } else if (init?.body) body = init.body;
    const entry = { method: init?.method ?? "GET", path: url.pathname, headers, body };
    log.push(entry);
    const out = await handler({ ...entry, url });
    if (out === "timeout") throw new DOMException("The operation timed out.", "TimeoutError");
    return out;
  }) as typeof fetch;
}

/** In-memory OpenPost: publications keyed by Idempotency-Key, like the real replay rule. */
export class FakeOpenPost {
  publications = new Map<string, OpenPostPublication>();
  byKey = new Map<string, { body: string; result: unknown }>();
  log: Array<{ method: string; path: string; headers: Headers; body: unknown }> = [];
  /** Queue of overrides consumed per matching request: return a Response or "timeout". */
  faults: Array<{ match: (m: string, p: string) => boolean; out: Response | "timeout"; afterHandling?: boolean }> = [];
  renditionState: Record<string, Partial<OpenPostPublication["renditions"][number]>> = {};
  private seq = 0;

  fetch = fakeFetch(async ({ method, path, headers, body }) => {
    const idx = this.faults.findIndex((f) => f.match(method, path));
    const fault = idx >= 0 ? this.faults.splice(idx, 1)[0] : null;
    if (fault && !fault.afterHandling) return fault.out;
    const res = this.handle(method, path, headers, body);
    if (fault?.afterHandling) return fault.out; // server did the work, client never sees the reply
    return res;
  }, this.log);

  private replay(headers: Headers, method: string, path: string, body: unknown, make: () => unknown): Response {
    const key = headers.get("idempotency-key");
    const canonical = JSON.stringify(body ?? null);
    if (key) {
      const hit = this.byKey.get(`${method} ${path} ${key}`);
      if (hit) return hit.body === canonical ? json(200, hit.result) : json(409, { status: 409, code: "idempotency_key_reused", detail: "different input" });
    }
    const result = make();
    if (key) this.byKey.set(`${method} ${path} ${key}`, { body: canonical, result });
    return json(200, result);
  }

  private handle(method: string, path: string, headers: Headers, body: unknown): Response {
    if (headers.get("authorization") !== "Bearer op-token") return json(401, { status: 401, code: "unauthorized", detail: "invalid token" });
    const p = path.replace(/^\/api\/v1/, "");
    if (method === "POST" && p === "/media/upload-session") {
      return this.replay(headers, method, p, body, () => ({ media_id: `med_${++this.seq}`, deduped: false, upload: { method: "PUT", url: `/api/v1/media/blob/${this.seq}` } }));
    }
    if (method === "PUT" && p.startsWith("/media/blob/")) return new Response(null, { status: 200 });
    if (method === "POST" && /^\/media\/upload-session\/[^/]+\/complete$/.test(p)) {
      return this.replay(headers, method, p, body, () => ({ id: p.split("/")[3] }));
    }
    if (method === "POST" && p === "/publications") {
      return this.replay(headers, method, p, body, () => {
        const b = body as { social_account_ids: string[]; workspace_id: string };
        const pub: OpenPostPublication = {
          id: `pub_${++this.seq}`, status: "draft", revision: 1, workspace_id: b.workspace_id,
          renditions: b.social_account_ids.map((a) => ({ id: `ren_${this.seq}`, platform: "tiktok", social_account_id: a, status: "draft", delivery: { state: "draft" } })),
        };
        this.publications.set(pub.id, pub);
        return pub;
      });
    }
    const m = /^\/publications\/([^/]+)(\/(schedule|publish-now|renditions\/([^/]+)\/retry))?$/.exec(p);
    if (m) {
      const pub = this.publications.get(m[1]);
      if (!pub) return json(404, { status: 404, code: "not_found" });
      if (method === "GET" && !m[2]) {
        const merged = { ...pub, renditions: pub.renditions.map((r) => ({ ...r, ...(this.renditionState[r.social_account_id] ?? {}) })) };
        return json(200, merged);
      }
      if (method === "POST" && (m[3] === "schedule" || m[3] === "publish-now")) {
        const key = headers.get("idempotency-key");
        const seen = key && this.byKey.has(`${method} ${p} ${key}`);
        if (!seen && (body as { expected_revision: number }).expected_revision !== pub.revision) {
          return json(409, { status: 409, code: "revision_conflict", detail: "stale revision" });
        }
        return this.replay(headers, method, p, body, () => {
          pub.revision += 1;
          pub.status = "scheduled";
          pub.renditions.forEach((r) => (r.delivery = { state: "queued" }));
          return { publication_id: pub.id, job_id: `job_${pub.id}`, revision: pub.revision, renditions: pub.renditions };
        });
      }
      if (method === "POST" && m[4]) {
        pub.revision += 1;
        return json(200, { publication_id: pub.id, revision: pub.revision, renditions: pub.renditions });
      }
    }
    return json(404, { status: 404, code: "not_found", detail: `${method} ${p}` });
  }

  calls(method: string, re: RegExp) {
    return this.log.filter((l) => l.method === method && re.test(l.path));
  }
}

export function adapterFor(server: FakeOpenPost, opts: { sleeps?: number[]; maxAttempts?: number } = {}) {
  return new OpenPostAdapter(
    { origin: "https://post.example.test", token: "op-token", timeoutMs: 1000, maxAttempts: opts.maxAttempts ?? 3 },
    { fetch: server.fetch, sleep: async (ms) => void opts.sleeps?.push(ms), now: () => Date.parse("2026-12-12T10:00:00Z") },
  );
}

export interface MemAccount { id: string; company_id: string; external_account_id: string; status: "connected" | "disconnected" | "needs_reauth"; policy: AutomationPolicy }

/** In-memory Store with the same claim rules as public.social_claim_post_for_publish. */
export class MemStore implements Store {
  posts = new Map<string, SocialPost & { updated_at: number }>();
  accounts = new Map<string, MemAccount>();
  workspaces = new Map<string, string>();
  emergency = new Set<string>();
  events: Array<PostEvent & { company_id: string; post_id: string }> = [];
  clock: () => number;
  constructor(clock: () => number) {
    this.clock = clock;
  }

  addPost(p: Partial<SocialPost> & { id: string; company_id: string; social_account_id: string }) {
    const post: SocialPost & { updated_at: number } = {
      platform: "tiktok", status: "approved", caption: "Hej", hashtags: ["#a"], cta: "Læs mere", scheduled_for: null,
      media_url: "https://cdn.ugcdrop.test/v.mp4", media_mime: "video/mp4", idempotency_key: `key-${p.id}`, payload_hash: "h",
      approval_required: false, approved_at: null, openpost_publication_id: null, openpost_revision: null, openpost_media_id: null,
      attempt_count: 0, next_attempt_at: null, external_post_id: null, external_url: null, last_error_code: null, last_error: null,
      updated_at: this.clock(), ...p,
    };
    this.posts.set(post.id, post);
    return post;
  }

  addAccount(a: Partial<MemAccount> & { id: string; company_id: string }) {
    this.accounts.set(a.id, { external_account_id: `acc_${a.id}`, status: "connected", policy: { ...DEFAULT_POLICY, max_posts_per_day: 5, min_minutes_between_posts: 0 }, ...a });
  }

  async getPost(companyId: string, postId: string) {
    const p = this.posts.get(postId);
    return p && p.company_id === companyId ? { ...p } : null;
  }

  async claimForPublish(companyId: string, postId: string): Promise<ClaimResult> {
    const p = this.posts.get(postId);
    if (!p || p.company_id !== companyId) return { ok: false, reason: null, status: null };
    if (p.status === "scheduled" || p.status === "published") return { ok: false, reason: null, status: p.status };
    if (p.status === "scheduling" && p.updated_at > this.clock() - 10 * 60_000) return { ok: false, reason: null, status: p.status };
    const retryDue = p.status === "failed" && p.next_attempt_at !== null && Date.parse(p.next_attempt_at) <= this.clock() && p.attempt_count < 5;
    if (!(p.status === "approved" || retryDue || p.status === "scheduling")) return { ok: false, reason: null, status: p.status };
    if (p.approval_required && !p.approved_at) return { ok: false, reason: REASONS.first_publish_needs_approval, status: p.status };
    if (this.emergency.has(companyId)) return { ok: false, reason: REASONS.emergency_stop, status: p.status };
    const a = this.accounts.get(p.social_account_id);
    if (!a || a.company_id !== companyId || a.status === "disconnected") return { ok: false, reason: REASONS.account_not_connected, status: p.status };
    if (a.status === "needs_reauth") return { ok: false, reason: REASONS.account_needs_reauth, status: p.status };
    if (a.policy.paused) return { ok: false, reason: REASONS.account_paused, status: p.status };
    const others = [...this.posts.values()].filter((o) => o.social_account_id === a.id && o.id !== p.id && ["scheduling", "scheduled", "published"].includes(o.status));
    if (others.length >= a.policy.max_posts_per_day) return { ok: false, reason: REASONS.daily_limit, status: p.status };
    // Approved by AUTO (no person) and the account has since left AUTO.
    if (!p.approval_required && p.approved_at && !(p as { approved_by?: string }).approved_by && a.policy.mode !== "auto") {
      Object.assign(p, { status: "awaiting_approval", approval_required: true, approved_at: null, next_attempt_at: null });
      return { ok: false, reason: REASONS.first_publish_needs_approval, status: p.status };
    }
    p.status = "scheduling";
    p.attempt_count += 1;
    p.next_attempt_at = null;
    p.updated_at = this.clock();
    return { ok: true, post: { ...p } };
  }

  async updatePost(companyId: string, postId: string, patch: Partial<SocialPost>) {
    const p = this.posts.get(postId);
    if (!p || p.company_id !== companyId) throw new Error("cross-tenant or missing post");
    Object.assign(p, patch, { updated_at: this.clock() });
  }

  async claimRetry(companyId: string, postId: string, seenAttempts: number, now: Date) {
    const p = this.posts.get(postId);
    if (!p || p.company_id !== companyId || p.attempt_count !== seenAttempts) return false;
    if (p.next_attempt_at && Date.parse(p.next_attempt_at) > now.getTime()) return false;
    p.attempt_count += 1;
    p.next_attempt_at = new Date(now.getTime() + RETRY_LEASE_MS).toISOString();
    return true;
  }

  async logEvent(companyId: string, postId: string, e: PostEvent) {
    this.events.push({ ...e, company_id: companyId, post_id: postId });
  }

  async workspaceId(companyId: string) {
    return this.workspaces.get(companyId) ?? null;
  }

  async accountExternalId(companyId: string, accountId: string) {
    const a = this.accounts.get(accountId);
    return a && a.company_id === companyId ? a.external_account_id : null;
  }
}

export function workerDeps(store: Store, server: FakeOpenPost, opts: { sleeps?: number[]; now?: () => Date; maxAttempts?: number } = {}): WorkerDeps {
  return {
    store,
    publisher: adapterFor(server, opts),
    fetchMedia: async () => new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
    now: opts.now ?? (() => new Date("2026-12-12T10:00:00Z")),
    actor: { kind: "user", userId: "user-a" },
  };
}
