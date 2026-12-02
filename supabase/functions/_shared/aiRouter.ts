// Free-only AI router: one OpenAI-compatible endpoint in front of several
// free providers. Every AI feature already points at LOCAL_LLM_BASE_URL, so
// pointing that at the ai-router function moves all of them onto this chain
// without touching any caller.
//
// Order: OpenRouter (the request's own free `models` list) first, then each
// configured Groq model in turn. A provider is skipped on quota/credit/outage
// answers (402, 408, 429, 5xx, network errors, timeouts) and remembered as
// exhausted for a while, so later requests don't pay its latency again.
// Client errors (400 etc.) are returned as-is: the next provider would reject
// the same request.
//
// Free-only: OpenRouter is only given model ids ending in ":free" (paid ids
// are dropped), so the platform never spends credit. Groq's free tier returns
// 429 at its limit; it has no billing to fall into.

export interface Upstream {
  name: string;
  url: string;
  apiKey: string;
  /** Models to try on this provider, in order. */
  models: string[];
  /** true: send all models at once as OpenRouter's `models` array. */
  multiModel: boolean;
}

export interface RouterConfig {
  /** Bearer token callers must present (the existing LOCAL_LLM_API_KEY). */
  callerKey: string;
  upstreams: Upstream[];
  timeoutMs: number;
}

export interface RouterDeps {
  fetch: typeof fetch;
  now: () => number;
  log: (msg: string) => void;
}

import { constantTimeEqual } from "./providerSignatures.ts";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

// OpenRouter-only request fields other providers reject or misread.
const OPENROUTER_ONLY_FIELDS = ["models", "reasoning", "provider", "transforms", "route", "plugins", "usage"];

export const isFreeModel = (id: string) => id.endsWith(":free") || id === "openrouter/free";

const list = (raw: string | undefined) =>
  (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function routerConfigFromEnv(get: (k: string) => string | undefined): RouterConfig | null {
  const callerKey = get("LOCAL_LLM_API_KEY");
  if (!callerKey) return null;
  const upstreams: Upstream[] = [];
  const orKey = get("OPENROUTER_API_KEY") ?? callerKey;
  const orModels = [get("LOCAL_LLM_MODEL") ?? "", ...list(get("LOCAL_LLM_FALLBACK_MODELS"))].filter(isFreeModel);
  if (orModels.length) {
    upstreams.push({ name: "openrouter", url: OPENROUTER_URL, apiKey: orKey, models: [...new Set(orModels)], multiModel: true });
  }
  const groqKey = get("GROQ_API_KEY");
  const groqModels = list(get("GROQ_MODELS") ?? "openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b");
  if (groqKey && groqModels.length) {
    // Groq limits are per model, so each model is its own step in the chain.
    upstreams.push({ name: "groq", url: GROQ_URL, apiKey: groqKey, models: groqModels, multiModel: false });
  }
  if (!upstreams.length) return null;
  return { callerKey, upstreams, timeoutMs: Number(get("AI_ROUTER_TIMEOUT_MS")) || 60_000 };
}

/** Status codes that mean "this provider/model can't serve now, try the next". */
export const shouldFallBack = (status: number) =>
  status === 402 || status === 404 || status === 408 || status === 429 || status >= 500;

// Groq's 400 codes for a model failing to produce valid structured output.
const MODEL_OUTPUT_FAILURE = /json_validate_failed|tool_use_failed|output_parse_failed/;

// step key ("groq|model") -> epoch ms until which it's considered exhausted.
const exhausted = new Map<string, number>();
export const resetRouterState = () => exhausted.clear();

function cooldownMs(res: Response | null): number {
  const retry = Number(res?.headers.get("retry-after"));
  if (Number.isFinite(retry) && retry > 0) return Math.min(retry * 1000, 6 * 3600_000);
  // OpenRouter sends X-RateLimit-Reset as epoch ms.
  const reset = Number(res?.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > Date.now()) return Math.min(reset - Date.now(), 24 * 3600_000);
  return 60_000;
}

export { constantTimeEqual };

interface Step { upstream: Upstream; models: string[]; key: string }

function steps(cfg: RouterConfig): Step[] {
  return cfg.upstreams.flatMap((u) =>
    u.multiModel
      ? [{ upstream: u, models: u.models, key: u.name }]
      : u.models.map((m) => ({ upstream: u, models: [m], key: `${u.name}|${m}` }))
  );
}

function bodyFor(step: Step, request: Record<string, unknown>): Record<string, unknown> {
  if (step.upstream.multiModel) {
    // Free-only: keep the caller's free models in their order, fill from config.
    const asked = [request.model, ...(Array.isArray(request.models) ? request.models : [])]
      .filter((m): m is string => typeof m === "string" && isFreeModel(m));
    const models = [...new Set([...asked, ...step.models])].slice(0, 3);
    return { ...request, model: models[0], models };
  }
  const out: Record<string, unknown> = { ...request, model: step.models[0] };
  for (const f of OPENROUTER_ONLY_FIELDS) delete out[f];
  return out;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Proxies one chat/completions request through the free chain. */
export async function routeChat(
  request: Record<string, unknown>,
  cfg: RouterConfig,
  deps: RouterDeps,
): Promise<Response> {
  let last: { status: number; text: string } | null = null;
  const chain = steps(cfg);
  // If every step is cooling down, still try them all rather than fail blind.
  const live = chain.filter((s) => (exhausted.get(s.key) ?? 0) <= deps.now());
  for (const step of live.length ? live : chain) {
    let res: Response | null = null;
    try {
      res = await deps.fetch(step.upstream.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${step.upstream.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(bodyFor(step, request)),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (e) {
      deps.log(`ai-router: ${step.key} unreachable (${e instanceof Error ? e.name : "error"})`);
      exhausted.set(step.key, deps.now() + 60_000);
      last = { status: 503, text: "" };
      continue;
    }
    if (res.ok) {
      const headers = new Headers({ "Content-Type": res.headers.get("content-type") ?? "application/json", "X-AI-Provider": step.key });
      return new Response(res.body, { status: res.status, headers });
    }
    const text = await res.text().catch(() => "");
    // The model itself produced invalid JSON / a broken tool call: the request
    // is fine, so another model may well succeed. Not a quota, so no cooldown.
    if (res.status === 400 && MODEL_OUTPUT_FAILURE.test(text)) {
      deps.log(`ai-router: ${step.key} produced invalid output, trying next`);
      last = { status: res.status, text };
      continue;
    }
    // OpenRouter 400s are usually about its own model list (a retired id in
    // `models`), so Groq, which gets a cleaned body, is still worth a try.
    const badOnlyHere = res.status === 400 && step.upstream.multiModel;
    if (!shouldFallBack(res.status) && !badOnlyHere) {
      return new Response(text, { status: res.status, headers: { "Content-Type": res.headers.get("content-type") ?? "application/json" } });
    }
    deps.log(`ai-router: ${step.key} answered ${res.status}, trying next`);
    exhausted.set(step.key, deps.now() + cooldownMs(res));
    last = { status: res.status, text };
  }
  // Everything is used up. 429 keeps the callers' "try again later" path.
  deps.log(`ai-router: all free providers unavailable (last ${last?.status ?? "none"})`);
  return json(429, { error: { message: "All free AI providers are at their limit", code: 429 } });
}

/** Model list for health checks: what the chain can serve. */
export function listModels(cfg: RouterConfig): Response {
  const data = cfg.upstreams.flatMap((u) => u.models.map((id) => ({ id, object: "model", owned_by: u.name })));
  return json(200, { object: "list", data });
}
