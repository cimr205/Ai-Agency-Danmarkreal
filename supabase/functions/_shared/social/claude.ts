// Claude-only caption generation. This flow is bound to Anthropic: there is
// deliberately no fallback to the platform's free router (ai-router) or to
// Ollama. Missing credentials → BLOCKED with an explanation, never a silent
// switch to another model.

import {
  buildCaptionUserMessage,
  type CaptionPromptInput,
  SOCIAL_CAPTION_PROMPT_VERSION,
  SOCIAL_CAPTION_SYSTEM,
} from "./prompts/socialCaption.v1.ts";
import type { BlockedReason } from "./types.ts";

export interface ClaudeConfig { apiKey: string; model: string; timeoutMs: number }

export const CLAUDE_NOT_CONFIGURED: BlockedReason = {
  code: "claude_not_configured",
  da: "Claude er ikke konfigureret: sæt ANTHROPIC_API_KEY (og evt. SOCIAL_CLAUDE_MODEL) som Supabase-secret. Flowet bruger kun Claude og skifter ikke til en anden model.",
  en: "Claude is not configured: set ANTHROPIC_API_KEY (and optionally SOCIAL_CLAUDE_MODEL) as a Supabase secret. This flow only uses Claude and never switches to another model.",
};

export function claudeConfigFromEnv(get: (k: string) => string | undefined): ClaudeConfig | null {
  const apiKey = (get("ANTHROPIC_API_KEY") ?? "").trim();
  const model = (get("SOCIAL_CLAUDE_MODEL") ?? "claude-sonnet-5-5").trim();
  if (!apiKey || !model.startsWith("claude-")) return null;
  return { apiKey, model, timeoutMs: Number(get("SOCIAL_CLAUDE_TIMEOUT_MS")) || 45_000 };
}

export interface CaptionResult {
  caption: string;
  cta: string;
  hashtags: string[];
  suggestedPublishAt: string | null;
  claims: Array<{ text: string; source_id: string | null; verified: boolean }>;
  unverifiedClaims: string[];
  promptVersion: string;
  model: string;
  requestId: string | null;
  /** Tokens of this call, for the AI usage ledger. */
  usage?: { inputTokens: number; outputTokens: number };
}

export class ClaudeError extends Error {
  readonly retryable: boolean;
  readonly status: number;
  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = "ClaudeError";
    this.status = status;
    this.retryable = retryable;
  }
}

const LIMITS = { instagram: { chars: 2200, tags: 10 }, tiktok: { chars: 2200, tags: 5 } } as const;

/** Parses and validates Claude's JSON; claims are checked against the source ids we actually sent. */
export function parseCaption(raw: string, input: CaptionPromptInput): Omit<CaptionResult, "promptVersion" | "model" | "requestId" | "usage"> {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ClaudeError("Claude returned no JSON object", 200, true);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new ClaudeError("Claude returned invalid JSON", 200, true);
  }
  const lim = LIMITS[input.platform];
  const caption = typeof obj.caption === "string" ? obj.caption.trim() : "";
  if (!caption) throw new ClaudeError("Claude returned an empty caption", 200, true);
  const hashtags = (Array.isArray(obj.hashtags) ? obj.hashtags : [])
    .filter((h): h is string => typeof h === "string")
    .map((h) => "#" + h.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, ""))
    .filter((h) => h.length > 1)
    .filter((h, i, a) => a.indexOf(h) === i)
    .slice(0, lim.tags);
  const cta = typeof obj.cta === "string" ? obj.cta.trim().slice(0, 200) : "";
  const known = new Set(input.sources.map((s) => s.id));
  const claims = (Array.isArray(obj.claims) ? obj.claims : [])
    .filter((c): c is { text: string; source_id?: unknown } => !!c && typeof (c as { text?: unknown }).text === "string")
    .map((c) => {
      const sid = typeof c.source_id === "string" && known.has(c.source_id) ? c.source_id : null;
      return { text: c.text.slice(0, 300), source_id: sid, verified: sid !== null };
    });
  const at = typeof obj.suggested_publish_at === "string" && !Number.isNaN(Date.parse(obj.suggested_publish_at)) ? obj.suggested_publish_at : null;
  const full = [caption, cta, hashtags.join(" ")].filter(Boolean).join("\n\n");
  const trimmed = full.length > lim.chars ? caption.slice(0, Math.max(0, lim.chars - (full.length - caption.length) - 1)).trimEnd() + "…" : caption;
  return {
    caption: trimmed,
    cta,
    hashtags,
    suggestedPublishAt: at,
    claims,
    unverifiedClaims: claims.filter((c) => !c.verified).map((c) => c.text),
  };
}

export async function generateCaption(
  cfg: ClaudeConfig,
  input: CaptionPromptInput,
  deps: { fetch: typeof fetch },
): Promise<CaptionResult> {
  let res: Response;
  try {
    res = await deps.fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 1200,
        system: SOCIAL_CAPTION_SYSTEM,
        messages: [{ role: "user", content: buildCaptionUserMessage(input) }],
      }),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  } catch (e) {
    throw new ClaudeError(`Claude unreachable (${e instanceof Error ? e.name : "Error"})`, 0, true);
  }
  const requestId = res.headers.get("request-id");
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try { msg = JSON.parse(text)?.error?.message ?? msg; } catch { /* keep raw */ }
    // 401/403: bad or revoked key → not retryable, surfaces as BLOCKED.
    throw new ClaudeError(`Claude ${res.status}: ${msg}`, res.status, res.status === 429 || res.status === 529 || res.status >= 500);
  }
  const body = JSON.parse(text) as { content?: Array<{ type: string; text?: string }>; model?: string; usage?: { input_tokens?: number; output_tokens?: number } };
  const out = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  return { ...parseCaption(out, input), promptVersion: SOCIAL_CAPTION_PROMPT_VERSION, model: body.model ?? cfg.model, requestId,
    usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 } };
}
