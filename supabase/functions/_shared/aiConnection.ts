// deno-lint-ignore no-explicit-any
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { AI_BUDGET_MESSAGE } from "./aiBudget.ts";

// Every AI feature in the app resolves the same model via one shared,
// platform-level endpoint (LOCAL_LLM_BASE_URL / LOCAL_LLM_MODEL /
// LOCAL_LLM_API_KEY) — currently OpenRouter, previously a self-hosted
// Ollama instance. Either way it's an OpenAI-compatible chat/completions
// surface, so swapping providers is just an env var change, not a code
// change. This used to be a per-company "connect your own OpenAI/Groq key"
// system (openai_accounts table) — removed per explicit instruction.
// It's one shared platform-level credential, not a per-tenant one, so
// there is no "connect your AI provider" step: every company gets AI
// automatically once LOCAL_LLM_BASE_URL is configured. `companyId` is kept
// as a parameter for call-site compatibility and because a genuinely
// per-tenant endpoint (e.g. a company's own key) is a plausible future
// need — it's currently unused.
export interface CompanyAI {
  url: string;
  apiKey: string;
  model: string;
  /**
   * Ordered fallback list for OpenRouter: the primary model first, then free
   * alternatives. Sent as the request's `models` array so OpenRouter
   * automatically routes to the next model when one is rate-limited (429),
   * down, or removed — instead of the whole AI feature failing. Free models
   * have low rate limits, so this keeps AI working under load without paid
   * credits. Configured via LOCAL_LLM_FALLBACK_MODELS (comma-separated).
   */
  models: string[];
  provider: "local";
}

// OpenRouter rejects the whole request when `models` has more entries than this.
export const MAX_MODELS = 3;

// Deduplicating, order-preserving parse of the comma-separated fallback list,
// always led by the primary model so it's tried first.
function resolveModelList(primary: string): string[] {
  const extra = (Deno.env.get("LOCAL_LLM_FALLBACK_MODELS") ?? "")
    .split(",").map((m) => m.trim()).filter(Boolean);
  const seen = new Set<string>();
  return [primary, ...extra].filter((m) => (seen.has(m) ? false : (seen.add(m), true))).slice(0, MAX_MODELS);
}

function normalizeEndpoint(url: string) {
  const clean = url.replace(/\/$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return clean.endsWith("/v1") ? `${clean}/chat/completions` : `${clean}/v1/chat/completions`;
}

export async function getCompanyAI(
  // deno-lint-ignore no-explicit-any
  _supabase: SupabaseClient<any, any, any>,
  _companyId: string,
): Promise<CompanyAI | null> {
  const baseUrl = Deno.env.get("LOCAL_LLM_BASE_URL");
  const model = Deno.env.get("LOCAL_LLM_MODEL");
  if (!baseUrl || !model) return null;
  return {
    url: normalizeEndpoint(baseUrl),
    apiKey: Deno.env.get("LOCAL_LLM_API_KEY") ?? "ollama",
    model,
    models: resolveModelList(model),
    provider: "local",
  };
}

// Edge functions don't know the caller's UI language, so user-facing AI
// errors carry Danish and English (they were Danish-only).
export const AI_NOT_CONNECTED_MESSAGE =
  "AI-modellen er ikke tilgængelig lige nu. / The AI model is unavailable right now.";

/**
 * Explains a non-ok response from the configured LLM endpoint. Kept as a
 * function (not inlined at call sites) because every caller needs the
 * same "read the body once, degrade to a generic message if it isn't
 * JSON" handling, and because every OpenAI-compatible surface can still
 * return the same shape of { error: { message } } object OpenAI does for
 * a bad request (e.g. unknown model name).
 */
export async function describeOpenAIError(
  response: Response,
  _provider: "local" = "local",
): Promise<{ status: number; message: string }> {
  const status = response.status;
  if (response.headers.get("x-ai-budget") === "exhausted") return { status: 429, message: AI_BUDGET_MESSAGE };
  let body: { error?: { message?: string } } | null = null;
  try {
    body = await response.json();
  } catch {
    // ignore, body wasn't JSON
  }
  if (status === 404) {
    // The provider's 404 means "unknown model" (a platform config problem),
    // not "your record is missing" — passing 404 through made the UI say
    // "It could not be found. Check that it still exists." on every AI
    // feature. 503 = service unavailable is what the caller should see.
    return { status: 503, message: "AI-modellen er ikke tilgængelig lige nu (den konfigurerede model findes ikke hos udbyderen). / The AI model is unavailable right now." };
  }
  if (status === 429 || status === 401 || status === 402 || status === 403) {
    // The provider's quota, credit or key problem is the platform's to fix.
    // Its own wording ("Add 10 credits...") means nothing to a customer, and
    // passing 401/402/403 through reads as the customer's login or plan.
    // It is logged here so the cause can still be found.
    console.error("AI provider refused the request:", status, body?.error?.message ?? "(no message)");
    return {
      status: status === 429 ? 429 : 503,
      message: "AI er midlertidigt ikke tilgængelig. Prøv igen senere. / AI is temporarily unavailable. Try again later.",
    };
  }
  return {
    status,
    message: body?.error?.message
      ? `AI-fejl / AI error: ${body.error.message}`
      : `AI-udbyderen svarede ikke korrekt / The AI provider returned an error (HTTP ${status}).`,
  };
}
