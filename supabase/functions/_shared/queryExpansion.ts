/**
 * AI search variants for Lead Generation. Pure module (no Deno or URL imports),
 * so vitest can run it.
 */

export const MAX_VARIANTS = 18;
const TIMEOUT_MS = 8_000;
const MAX_VARIANT_LENGTH = 100;

/**
 * What happened, in codes that are safe to log: never the search, the prompt,
 * the answer, the key or an error text from the provider.
 */
export type ExpansionReason =
  | "ok"
  | "partial_answer" // some variants could be used, but not the whole answer
  | "not_configured"
  | "timeout"
  | "network_error"
  | "rate_limited"
  | "key_or_credit_refused"
  | "model_not_found"
  | "http_error"
  | "invalid_response" // not the expected API format
  | "empty_answer"
  | "no_list" // text without any usable variants
  | "no_new_variants"; // only the user's own search

export interface Expansion {
  /** The user's own search always comes first. */
  variants: string[];
  reason: ExpansionReason;
}

export interface ExpansionAI {
  url: string;
  apiKey: string;
  model: string;
  models: string[];
}

const SYSTEM_PROMPT =
  `You are a B2B lead generation expert. Expand the search query into 15-20 highly specific sub-niches, synonyms, and related service types that real businesses would use in their names or descriptions. Include the original query. Focus on variations customers would actually search for. Return ONLY a JSON array.

Example: "plumbers" → ["plumbers","plumbing contractors","emergency plumber","drain cleaning services","pipe repair","water heater installation","bathroom plumbing","commercial plumbing","residential plumber","sewer repair","plumbing maintenance","gas plumber","boiler repair","leak detection","water pump services","plumbing and heating"]`;

/** The first JSON array in the text, or the complete strings of a cut-off one. */
function readList(answer: string): { items: unknown[]; complete: boolean } | null {
  for (let start = answer.indexOf("["); start >= 0; start = answer.indexOf("[", start + 1)) {
    // Only a list that starts with a string can hold variants, not "[15]".
    if (!/^\[\s*"/.test(answer.slice(start))) continue;
    let inString = false;
    let depth = 0;
    let end = -1;
    for (let i = start; i < answer.length && end < 0; i++) {
      const char = answer[i];
      if (inString) {
        if (char === "\\") i++;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === "[") depth++;
      else if (char === "]" && --depth === 0) end = i;
    }
    if (end >= 0) {
      try {
        const items = JSON.parse(answer.slice(start, end + 1));
        if (Array.isArray(items)) return { items, complete: true };
      } catch { /* read the strings instead */ }
    }
    const items: unknown[] = [];
    const body = answer.slice(start + 1, end >= 0 ? end : undefined);
    // A string only counts when something follows it, so one that was cut off
    // is never used.
    for (const match of body.matchAll(/("(?:[^"\\\n]|\\.)*")\s*(?=,|$)/g)) {
      try {
        items.push(JSON.parse(match[1]));
      } catch { /* not a valid string */ }
    }
    if (items.length > 0) return { items, complete: false };
  }
  return null;
}

/** Reads the variants from the model's answer. One bad item never costs the rest. */
export function parseVariants(query: string, answer: string, cutOff = false): Expansion {
  if (!answer.trim()) return { variants: [query], reason: "empty_answer" };
  const list = readList(answer);
  if (!list) return { variants: [query], reason: "no_list" };
  const usable = list.items
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item && item.length <= MAX_VARIANT_LENGTH);
  if (usable.length === 0) return { variants: [query], reason: "no_list" };

  const unique = new Map([[query.trim().toLowerCase(), query]]);
  for (const item of usable) if (!unique.has(item.toLowerCase())) unique.set(item.toLowerCase(), item);
  const variants = [...unique.values()].slice(0, MAX_VARIANTS);
  if (variants.length === 1) return { variants, reason: "no_new_variants" };
  const complete = list.complete && !cutOff && usable.length === list.items.length;
  return { variants, reason: complete ? "ok" : "partial_answer" };
}

function httpReason(status: number): ExpansionReason {
  if (status === 429) return "rate_limited";
  if (status === 401 || status === 402 || status === 403) return "key_or_credit_refused";
  return status === 404 ? "model_not_found" : "http_error";
}

/** Never throws: without a usable answer, only the user's own search is used. */
export async function expandQuery(
  query: string,
  ai: ExpansionAI | null,
  fetchFn: typeof fetch = fetch,
  timeoutMs = TIMEOUT_MS,
): Promise<Expansion> {
  const only = (reason: ExpansionReason): Expansion => ({ variants: [query], reason });
  if (!ai) return only("not_configured");

  // Covers the body too: a provider can also stall in the middle of it.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let body: string;
  try {
    const response = await fetchFn(ai.url, {
      method: "POST",
      signal: controller.signal,
      headers: { Authorization: `Bearer ${ai.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: ai.model, models: ai.models,
        reasoning: { effort: "none" },
        messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: query }],
        temperature: 0.4,
        max_tokens: 600,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return only(httpReason(response.status));
    }
    body = await response.text();
  } catch {
    return only(controller.signal.aborted ? "timeout" : "network_error");
  } finally {
    clearTimeout(timer);
  }

  try {
    const data = JSON.parse(body);
    const choice = data?.choices?.[0];
    const content = choice?.message?.content;
    // Some providers report an error with HTTP 200.
    if (!choice?.message || (content != null && typeof content !== "string")) return only("invalid_response");
    return parseVariants(query, content ?? "", choice.finish_reason === "length");
  } catch {
    return only("invalid_response");
  }
}
