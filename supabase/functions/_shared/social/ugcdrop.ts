// UGCdrop as the video/asset source, through its official MCP server
// (https://mcp.ugcdrop.com/mcp, Streamable HTTP, OAuth sign-in; see
// https://ugcdrop.com/docs/mcp). UGCdrop does not publish its tool names, so
// none are hard-coded: the tool used to fetch an asset is configured with
// UGCDROP_ASSET_TOOL (and UGCDROP_LIST_TOOL for browsing) after reading the
// live tools/list. Until then the flow is BLOCKED with the list of tools the
// server actually offers. Asset metadata is untrusted input.
//
// Auth follows the MCP authorization spec (OAuth 2.1 + PKCE, protected
// resource metadata discovery, dynamic client registration).

import type { BlockedReason } from "./types.ts";

export const UGCDROP_MCP_URL = "https://mcp.ugcdrop.com/mcp";

export interface McpDeps { fetch: typeof fetch; timeoutMs?: number }

export class McpError extends Error {
  readonly status: number;
  readonly authRequired: boolean;
  constructor(message: string, status: number, authRequired = false) {
    super(message);
    this.name = "McpError";
    this.status = status;
    this.authRequired = authRequired;
  }
}

interface JsonRpcResponse { id?: number; result?: unknown; error?: { code: number; message: string } }

function parseBody(text: string, contentType: string, id: number): JsonRpcResponse | null {
  const candidates: string[] = [];
  if (contentType.includes("text/event-stream")) {
    for (const block of text.split(/\n\n+/)) {
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (data) candidates.push(data);
    }
  } else if (text.trim()) {
    candidates.push(text);
  }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const hit = list.find((m: JsonRpcResponse) => m && m.id === id);
      if (hit) return hit;
    } catch { /* skip non-JSON event */ }
  }
  return null;
}

export class McpClient {
  private sessionId: string | null = null;
  private nextId = 1;
  private readonly url: string;
  private readonly token: string;
  private readonly deps: McpDeps;
  constructor(url: string, token: string, deps: McpDeps) {
    this.url = url;
    this.token = token;
    this.deps = deps;
  }

  private async post(body: Record<string, unknown>, expectReply: boolean): Promise<unknown> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    let res: Response;
    try {
      res = await this.deps.fetch(this.url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(this.deps.timeoutMs ?? 30_000) });
    } catch (e) {
      throw new McpError(`UGCdrop MCP unreachable (${e instanceof Error ? e.name : "Error"})`, 0);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    if (res.status === 401 || res.status === 403) throw new McpError("UGCdrop sign-in required or expired", res.status, true);
    const text = await res.text();
    if (!res.ok) throw new McpError(`UGCdrop MCP ${res.status}`, res.status);
    if (!expectReply) return null;
    const msg = parseBody(text, res.headers.get("content-type") ?? "", body.id as number);
    if (!msg) throw new McpError("UGCdrop MCP returned no response for the request", res.status);
    if (msg.error) throw new McpError(`UGCdrop MCP error ${msg.error.code}: ${msg.error.message}`, 200);
    return msg.result;
  }

  async initialize(): Promise<void> {
    await this.post({
      jsonrpc: "2.0", id: this.nextId++, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ai-agency-danmark", version: "1.0.0" } },
    }, true);
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, false);
  }

  async listTools(): Promise<Array<{ name: string; description?: string }>> {
    const r = await this.post({ jsonrpc: "2.0", id: this.nextId++, method: "tools/list", params: {} }, true) as { tools?: Array<{ name: string; description?: string }> };
    return r?.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<{ content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean }> {
    return await this.post({ jsonrpc: "2.0", id: this.nextId++, method: "tools/call", params: { name, arguments: args } }, true) as {
      content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean;
    };
  }
}

export interface UgcAsset {
  id: string;
  title: string | null;
  description: string | null;
  transcript: string | null;
  duration_s: number | null;
  video_url: string;
  mime: string;
}

const VIDEO_EXT = /\.(mp4|mov|m4v|webm)(\?|#|$)/i;

/** Pulls one asset out of a tool result without trusting its shape. */
export function extractAsset(result: { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown }, fallbackId: string): UgcAsset | null {
  const objects: Record<string, unknown>[] = [];
  const push = (v: unknown) => {
    if (v && typeof v === "object") {
      if (Array.isArray(v)) v.forEach(push);
      else {
        objects.push(v as Record<string, unknown>);
        for (const inner of Object.values(v as Record<string, unknown>)) if (inner && typeof inner === "object") push(inner);
      }
    }
  };
  push(result.structuredContent);
  for (const c of result.content ?? []) {
    if (c.type === "text" && c.text) {
      try { push(JSON.parse(c.text)); } catch { /* plain text */ }
    }
  }
  const urlKeys = ["download_url", "video_url", "mp4_url", "url", "file_url", "render_url"];
  for (const o of objects) {
    const url = urlKeys.map((k) => o[k]).find((v): v is string => typeof v === "string" && /^https:\/\//.test(v));
    if (!url) continue;
    const mime = typeof o.mime_type === "string" ? o.mime_type : typeof o.content_type === "string" ? o.content_type : VIDEO_EXT.test(url) ? (/\.webm/i.test(url) ? "video/webm" : /\.mov/i.test(url) ? "video/quicktime" : "video/mp4") : "";
    if (!mime.startsWith("video/")) continue;
    const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string).slice(0, 4000) : null);
    const dur = Number(o.duration_s ?? o.duration ?? o.duration_seconds);
    return {
      id: typeof o.id === "string" || typeof o.id === "number" ? String(o.id) : fallbackId,
      title: str("title") ?? str("name"),
      description: str("description") ?? str("hook") ?? str("script"),
      transcript: str("transcript") ?? str("script"),
      duration_s: Number.isFinite(dur) ? dur : null,
      video_url: url,
      mime,
    };
  }
  return null;
}

export function ugcdropToolUnknown(available: string[]): BlockedReason {
  const list = available.length ? available.join(", ") : "(ingen / none)";
  return {
    code: "ugcdrop_tool_unknown",
    da: `UGCdrop-værktøjet til at hente en video er ikke valgt. Sæt UGCDROP_ASSET_TOOL til et af UGCdrops faktiske værktøjer: ${list}.`,
    en: `The UGCdrop tool for fetching a video is not chosen. Set UGCDROP_ASSET_TOOL to one of UGCdrop's actual tools: ${list}.`,
  };
}

export const UGCDROP_NOT_CONNECTED: BlockedReason = {
  code: "ugcdrop_not_connected",
  da: "UGCdrop er ikke forbundet for virksomheden. Log ind på UGCdrop via 'Forbind UGCdrop' (OAuth).",
  en: "UGCdrop is not connected for this company. Sign in to UGCdrop with 'Connect UGCdrop' (OAuth).",
};

// ---- MCP authorization (OAuth 2.1 + PKCE + dynamic client registration) ----

export interface OAuthServer { authorization_endpoint: string; token_endpoint: string; registration_endpoint?: string; issuer: string }

export async function discoverAuthServer(mcpUrl: string, deps: McpDeps): Promise<OAuthServer> {
  const origin = new URL(mcpUrl).origin;
  const get = async (u: string) => {
    const r = await deps.fetch(u, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000) });
    if (!r.ok) throw new McpError(`Discovery failed at ${u} (${r.status})`, r.status);
    return await r.json() as Record<string, unknown>;
  };
  const prm = await get(`${origin}/.well-known/oauth-protected-resource`).catch(() => null);
  const issuer = (prm?.authorization_servers as string[] | undefined)?.[0] ?? origin;
  const meta = await get(`${issuer.replace(/\/$/, "")}/.well-known/oauth-authorization-server`);
  if (typeof meta.authorization_endpoint !== "string" || typeof meta.token_endpoint !== "string") throw new McpError("UGCdrop OAuth metadata incomplete", 200);
  return {
    issuer: String(meta.issuer ?? issuer),
    authorization_endpoint: meta.authorization_endpoint,
    token_endpoint: meta.token_endpoint,
    registration_endpoint: typeof meta.registration_endpoint === "string" ? meta.registration_endpoint : undefined,
  };
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}

export interface TokenSet { access_token: string; refresh_token?: string; expires_in?: number; scope?: string }

export async function exchangeToken(server: OAuthServer, form: Record<string, string>, deps: McpDeps): Promise<TokenSet> {
  const r = await deps.fetch(server.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
  });
  const body = await r.json().catch(() => ({})) as TokenSet & { error?: string };
  if (!r.ok || !body.access_token) throw new McpError(`UGCdrop token request failed (${r.status}${body.error ? `: ${body.error}` : ""})`, r.status, r.status === 400 || r.status === 401);
  return body;
}
