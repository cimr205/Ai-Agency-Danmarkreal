// Typed adapter for the self-hosted OpenPost HTTP API (getopenpost/openpost,
// AGPL-3.0). We only call its documented API; no OpenPost code is copied or
// modified. Every request/response shape used here is taken from
// https://openpo.st/docs/api-reference — fields the docs do not define (for
// example publication/delivery state enums) are handled defensively in
// publishState.ts instead of being guessed here.
//
// Platform OAuth (Instagram, TikTok) runs inside OpenPost: OpenPost holds and
// encrypts the platform grants. AAD only ever holds the OpenPost API token,
// server-side, and never sends it to a browser.

import type { SocialPlatform } from "./types.ts";

export interface OpenPostConfig {
  /** Public origin of the OpenPost instance, e.g. https://post.example.com (no trailing /api/v1). */
  origin: string;
  /** OpenPost API token (Settings → Personal → Developer), permissions api:read + api:write. */
  token: string;
  timeoutMs: number;
  /** Max attempts for retryable calls (safe reads, or writes carrying an Idempotency-Key). */
  maxAttempts: number;
}

export interface HttpDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export type ProviderErrorKind =
  | "auth" // 401: token invalid/expired
  | "forbidden" // 403: token permissions, workspace access or plan
  | "readiness" // 403/422 with code provider_readiness: provider app/review/account not ready
  | "not_found"
  | "conflict" // 409: revision conflict or idempotency key reused with other input
  | "invalid" // 400/422
  | "rate_limited" // 429
  | "timeout" // no response in time / network failure
  | "provider"; // 5xx

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number;
  readonly code: string | null;
  readonly requestId: string | null;
  readonly retryAfterMs: number | null;
  constructor(
    kind: ProviderErrorKind,
    status: number,
    message: string,
    code: string | null,
    requestId: string | null,
    retryAfterMs: number | null,
  ) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterMs = retryAfterMs;
  }
  get retryable(): boolean {
    return this.kind === "rate_limited" || this.kind === "timeout" || this.kind === "provider";
  }
}

export function openPostConfigFromEnv(get: (k: string) => string | undefined): OpenPostConfig | null {
  const origin = (get("OPENPOST_BASE_URL") ?? "").trim().replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  const token = (get("OPENPOST_API_TOKEN") ?? "").trim();
  if (!origin || !token) return null;
  if (!/^https:\/\//.test(origin) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return null;
  return {
    origin,
    token,
    timeoutMs: Number(get("OPENPOST_TIMEOUT_MS")) || 20_000,
    maxAttempts: Math.min(Math.max(Number(get("OPENPOST_MAX_ATTEMPTS")) || 3, 1), 5),
  };
}

// ---- Response shapes (subset we read) --------------------------------------

export interface OpenPostAccount {
  id: string;
  platform: string;
  account_id: string;
  account_username: string | null;
  account_avatar_url: string | null;
  is_active: boolean;
  workspace_id?: string;
}

export interface OpenPostSelection {
  id: string;
  platform: string;
  workspace_id: string;
  expires_at: string;
  options: Array<{ id: string; kind: string; display_name: string | null; username: string | null }>;
}

export interface OpenPostDelivery {
  state?: string | null;
  external_id?: string | null;
  external_url?: string | null;
  error_code?: string | null;
  error_kind?: string | null;
  recovery_action?: string | null;
  terminal_reason?: string | null;
}

export interface OpenPostRendition {
  id: string;
  platform: string;
  social_account_id: string;
  status?: string | null;
  external_id?: string | null;
  external_url?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  error_retryable?: boolean | null;
  error_retry_at?: string | null;
  delivery?: OpenPostDelivery | null;
}

export interface OpenPostPublication {
  id: string;
  status: string;
  revision: number;
  scheduled_at?: string | null;
  workspace_id: string;
  renditions: OpenPostRendition[];
}

export interface OpenPostScheduleResult {
  publication_id: string;
  job_id?: string | null;
  revision: number;
  renditions: OpenPostRendition[];
}

export interface UploadSession {
  media_id: string;
  deduped: boolean;
  upload: { method: string; url: string; headers?: Record<string, string> };
}

export interface CreatePublicationInput {
  workspace_id: string;
  title: string;
  source_text: string;
  content_profile: string;
  creation_preset: "short_video" | "video" | "post";
  social_account_ids?: string[];
  renditions?: Array<{ social_account_id: string; body: string; title?: string; settings: Record<string, unknown>; media: Array<{ media_id: string }> }>;
  media: Array<{ media_id: string }>;
  scheduled_at?: string;
  metadata?: Record<string, unknown>;
}

/** A collected comment (GET /engagement); only the fields we use. */
export interface OpenPostComment {
  id: string;
  platform: string;
  publication_id?: string | null;
  author_remote_id?: string | null;
  author_name?: string | null;
  body?: string | null;
  is_ours?: boolean;
  can_reply?: boolean;
  created_at?: string | null;
  remote_created_at?: string | null;
  replied_at?: string | null;
  reply_operation_state?: string | null;
}

/** Provider-neutral contract the business logic depends on. */
export interface SocialPublisher {
  listWorkspaces(): Promise<Array<{ id: string; name: string }>>;
  getAuthUrl(platform: SocialPlatform, workspaceId: string, opts?: { connectionMode?: "oauth" | "instagram_login" }): Promise<string>;
  getAccountSelection(connectionId: string): Promise<OpenPostSelection>;
  completeAccountSelection(connectionId: string, selectionIds: string[]): Promise<OpenPostAccount>;
  listAccounts(workspaceId: string): Promise<OpenPostAccount[]>;
  disconnectAccount(accountId: string): Promise<void>;
  revokeAccountGrant(accountId: string): Promise<void>;
  uploadMedia(input: { workspaceId: string; filename: string; mime: string; bytes: Uint8Array; idempotencyKey: string }): Promise<string>;
  createPublication(input: CreatePublicationInput, idempotencyKey: string): Promise<OpenPostPublication>;
  schedulePublication(id: string, expectedRevision: number, idempotencyKey: string): Promise<OpenPostScheduleResult>;
  publishNow(id: string, expectedRevision: number, idempotencyKey: string): Promise<OpenPostScheduleResult>;
  getPublication(id: string): Promise<OpenPostPublication>;
  retryRendition(publicationId: string, accountId: string): Promise<OpenPostScheduleResult>;
}

// ---- Implementation ---------------------------------------------------------

interface RequestOpts {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  query?: Record<string, string | undefined>;
  body?: unknown;
  idempotencyKey?: string;
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 15 * 60_000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, Math.min(at - now, 15 * 60_000)) : null;
}

function kindFor(status: number, code: string | null): ProviderErrorKind {
  if (code === "provider_readiness") return "readiness";
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status === 408 || status === 504) return "timeout";
  if (status >= 500) return "provider";
  return "invalid";
}

/** Exponential backoff with full jitter, capped. `rand` injectable for tests. */
export function backoffMs(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(500 * 2 ** Math.max(0, attempt - 1), 30_000);
  return Math.round(base / 2 + rand() * (base / 2));
}

export class OpenPostAdapter implements SocialPublisher {
  private readonly cfg: OpenPostConfig;
  private readonly deps: HttpDeps;
  constructor(cfg: OpenPostConfig, deps: HttpDeps) {
    this.cfg = cfg;
    this.deps = deps;
  }

  private api(path: string): string {
    return `${this.cfg.origin}/api/v1${path}`;
  }

  private async once<T>(o: RequestOpts): Promise<{ data: T; requestId: string | null }> {
    const url = new URL(this.api(o.path));
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Authorization: `Bearer ${this.cfg.token}`, Accept: "application/json" };
    if (o.body !== undefined) headers["Content-Type"] = "application/json";
    if (o.idempotencyKey) headers["Idempotency-Key"] = o.idempotencyKey.slice(0, 200);
    let res: Response;
    try {
      res = await this.deps.fetch(url.toString(), {
        method: o.method,
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : "Error";
      throw new ProviderError("timeout", 0, `OpenPost unreachable (${name})`, null, null, null);
    }
    const requestId = res.headers.get("x-request-id");
    if (res.status === 204) return { data: undefined as T, requestId };
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      let code: string | null = null;
      let detail = text.slice(0, 300);
      try {
        const p = JSON.parse(text) as { code?: string; detail?: string; title?: string };
        code = p.code ?? null;
        detail = p.detail ?? p.title ?? detail;
      } catch { /* non-JSON error body */ }
      throw new ProviderError(
        kindFor(res.status, code), res.status, `OpenPost ${res.status}: ${detail}`, code, requestId,
        res.status === 429 ? parseRetryAfter(res.headers.get("retry-after"), this.deps.now()) : null,
      );
    }
    try {
      return { data: (text ? JSON.parse(text) : undefined) as T, requestId };
    } catch {
      throw new ProviderError("provider", res.status, "OpenPost returned invalid JSON", null, requestId, null);
    }
  }

  /**
   * Retries only when that cannot duplicate anything: safe reads (GET), or
   * writes that carry an Idempotency-Key (OpenPost replays the same result for
   * the same key + body). Other writes are attempted once — the caller must
   * re-read state before trying again (OpenPost reliability guidance).
   */
  async request<T>(o: RequestOpts): Promise<T> {
    const retrySafe = o.method === "GET" || !!o.idempotencyKey;
    const attempts = retrySafe ? this.cfg.maxAttempts : 1;
    let last: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        return (await this.once<T>(o)).data;
      } catch (e) {
        last = e;
        if (!(e instanceof ProviderError) || !e.retryable || attempt === attempts) throw e;
        await this.deps.sleep(e.retryAfterMs ?? backoffMs(attempt));
      }
    }
    throw last;
  }

  listWorkspaces() {
    return this.request<Array<{ id: string; name: string }> | { items: Array<{ id: string; name: string }> }>({ method: "GET", path: "/workspaces" })
      .then((r) => (Array.isArray(r) ? r : r?.items ?? []));
  }

  async getAuthUrl(platform: SocialPlatform, workspaceId: string, opts: { connectionMode?: "oauth" | "instagram_login" } = {}) {
    const r = await this.request<{ url: string }>({
      method: "GET",
      path: `/accounts/${platform}/auth-url`,
      query: { workspace_id: workspaceId, connection_mode: platform === "instagram" ? opts.connectionMode : undefined },
    });
    if (!r?.url || !/^https:\/\//.test(r.url)) throw new ProviderError("provider", 200, "OpenPost returned no OAuth URL", null, null, null);
    return r.url;
  }

  getAccountSelection(connectionId: string) {
    return this.request<OpenPostSelection>({ method: "GET", path: `/accounts/selections/${encodeURIComponent(connectionId)}` });
  }

  completeAccountSelection(connectionId: string, selectionIds: string[]) {
    return this.request<OpenPostAccount>({
      method: "POST",
      path: `/accounts/selections/${encodeURIComponent(connectionId)}/complete`,
      body: selectionIds.length === 1 ? { selection_id: selectionIds[0], selection_ids: selectionIds } : { selection_ids: selectionIds },
    });
  }

  listAccounts(workspaceId: string) {
    return this.request<OpenPostAccount[] | { items: OpenPostAccount[] }>({ method: "GET", path: "/accounts", query: { workspace_id: workspaceId } })
      .then((r) => {
        const items = Array.isArray(r) ? r : r?.items;
        // A half-read entry counts too: a missing account is treated as removed.
        if (!Array.isArray(items) || items.some((a) => typeof a?.id !== "string" || !a.id || typeof a.platform !== "string")) throw new ProviderError("provider", 200, "OpenPost returned no account list", null, null, null);
        return items;
      });
  }

  disconnectAccount(accountId: string) {
    return this.request<void>({ method: "DELETE", path: `/accounts/${encodeURIComponent(accountId)}` });
  }

  revokeAccountGrant(accountId: string) {
    return this.request<void>({ method: "DELETE", path: `/accounts/${encodeURIComponent(accountId)}/grant` });
  }

  async uploadMedia(input: { workspaceId: string; filename: string; mime: string; bytes: Uint8Array; idempotencyKey: string }) {
    const session = await this.request<UploadSession>({
      method: "POST",
      path: "/media/upload-session",
      idempotencyKey: `${input.idempotencyKey}:session`,
      body: { workspace_id: input.workspaceId, filename: input.filename, mime_type: input.mime, size: input.bytes.byteLength },
    });
    if (!session.deduped) {
      const target = session.upload;
      const relative = target.url.startsWith("/");
      // A relative URL is an authenticated OpenPost endpoint; an absolute one is
      // external storage that must never receive our bearer token.
      const url = relative ? `${this.cfg.origin}${target.url}` : target.url;
      const headers: Record<string, string> = { ...(target.headers ?? {}) };
      if (relative) headers.Authorization = `Bearer ${this.cfg.token}`;
      let res: Response;
      try {
        res = await this.deps.fetch(url, {
          method: target.method || "PUT", headers, body: input.bytes as unknown as BodyInit, signal: AbortSignal.timeout(this.cfg.timeoutMs * 6),
        });
      } catch (e) {
        throw new ProviderError("timeout", 0, `Media upload failed (${e instanceof Error ? e.name : "Error"})`, null, null, null);
      }
      if (!res.ok) {
        throw new ProviderError(kindFor(res.status, null), res.status, `Media upload failed (${res.status})`, null, res.headers.get("x-request-id"), null);
      }
    }
    const done = await this.request<{ id: string }>({
      method: "POST",
      path: `/media/upload-session/${encodeURIComponent(session.media_id)}/complete`,
      idempotencyKey: `${input.idempotencyKey}:complete`,
      body: { workspace_id: input.workspaceId },
    });
    return done?.id ?? session.media_id;
  }

  createPublication(input: CreatePublicationInput, idempotencyKey: string) {
    return this.request<OpenPostPublication>({ method: "POST", path: "/publications", body: input, idempotencyKey });
  }

  schedulePublication(id: string, expectedRevision: number, idempotencyKey: string) {
    return this.request<OpenPostScheduleResult>({
      method: "POST", path: `/publications/${encodeURIComponent(id)}/schedule`, body: { expected_revision: expectedRevision }, idempotencyKey,
    });
  }

  publishNow(id: string, expectedRevision: number, idempotencyKey: string) {
    return this.request<OpenPostScheduleResult>({
      method: "POST", path: `/publications/${encodeURIComponent(id)}/publish-now`, body: { expected_revision: expectedRevision }, idempotencyKey,
    });
  }

  getPublication(id: string) {
    return this.request<OpenPostPublication>({ method: "GET", path: `/publications/${encodeURIComponent(id)}` });
  }

  /**
   * Comments OpenPost has collected on one of its own publications. The first
   * page is always read; older pages continue from `resume`, so a busy post is
   * worked through over several polls. `cursor` is null when the end is reached.
   */
  async listComments(workspaceId: string, publicationId: string, resume: string | null = null, maxPages = 5): Promise<{ items: OpenPostComment[]; cursor: string | null }> {
    const read = (cursor?: string) => this.request<{ items?: OpenPostComment[] | null; next_cursor?: string | null }>({
      method: "GET", path: "/engagement",
      query: { workspace_id: workspaceId, kind: "comment", publication_id: publicationId, limit: "100", cursor },
    });
    const first = await read();
    const items = [...(first?.items ?? [])];
    let cursor = resume ?? first?.next_cursor ?? null;
    for (let page = 1; page < maxPages && cursor; page++) {
      const r = await read(cursor);
      items.push(...(r?.items ?? []));
      cursor = r?.next_cursor ?? null;
    }
    return { items, cursor };
  }

  /** Queues a public reply. No Idempotency-Key on this endpoint → single attempt. */
  async replyToComment(commentId: string, workspaceId: string, message: string, operationId: string): Promise<void> {
    await this.request<{ job_id: string }>({
      method: "POST", path: `/engagement/${encodeURIComponent(commentId)}/actions`,
      body: { action: "reply", workspace_id: workspaceId, message, client_operation_id: operationId },
    });
  }

  /** Not idempotent per the docs → single attempt; caller re-reads state first. */
  retryRendition(publicationId: string, accountId: string) {
    return this.request<OpenPostScheduleResult>({
      method: "POST", path: `/publications/${encodeURIComponent(publicationId)}/renditions/${encodeURIComponent(accountId)}/retry`,
    });
  }
}
