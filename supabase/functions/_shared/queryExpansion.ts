/**
 * AI search variants for Lead Generation. Pure module (no Deno or URL imports),
 * so vitest can run it.
 */

export const MAX_VARIANTS = 18;
/**
 * Below this many variants a search is asked once more, and a page that never
 * mentions the search is only scored down, not dropped (synonyms can be missing).
 */
export const ENOUGH_VARIANTS = 5;
const TIMEOUT_MS = 8_000;
const MAX_VARIANT_LENGTH = 100;
/** Far more than max_tokens allows. Keeps reading a strange answer fast. */
const MAX_ANSWER_LENGTH = 8_000;
// Search variants are a flat list. Reject pathological nesting before rescanning it.
const MAX_NESTING_DEPTH = 64;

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
  | "cut_off_empty" // the token limit was reached before any text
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

/**
 * The first array in the text that holds a string. A broken or cut-off array
 * gives its complete top-level strings, never half of one or text from inside
 * an object.
 */
function readList(answer: string): { items: unknown[]; complete: boolean } | null {
  for (let start = answer.indexOf("["); start >= 0; start = answer.indexOf("[", start + 1)) {
    // Skips prose such as "[see below]".
    if (!/^\[\s*(?:["{[]|-?\d|null\b|true\b|false\b)/.test(answer.slice(start, start + 200))) continue;

    const strings: string[] = [];
    let depth = 0;
    let end = -1;
    let previous = ""; // last character before this one that is not a space
    for (let i = start; i < answer.length && end < 0; i++) {
      const char = answer[i];
      if (/\s/.test(char)) continue;
      if (char === '"') {
        const from = i++;
        while (i < answer.length && answer[i] !== '"') i += answer[i] === "\\" ? 2 : 1;
        if (i >= answer.length) break; // cut off inside this string
        const next = answer.slice(i + 1).trimStart()[0];
        if (depth === 1 && /[[,]/.test(previous) && (next === undefined || next === "," || next === "]")) {
          strings.push(answer.slice(from, i + 1));
        }
      } else if (char === "[" || char === "{") {
        depth++;
        if (depth > MAX_NESTING_DEPTH) return null;
      }
      else if ((char === "]" || char === "}") && --depth === 0) end = i;
      previous = char;
    }

    if (end >= 0) {
      try {
        const items: unknown = JSON.parse(answer.slice(start, end + 1));
        if (Array.isArray(items)) {
          if (items.some((item) => typeof item === "string" && item.trim())) return { items, complete: true };
          continue;
        }
      } catch { /* use the complete strings instead */ }
    }
    const items = strings.flatMap((text): unknown[] => {
      try {
        return [JSON.parse(text)];
      } catch {
        return [];
      }
    });
    if (items.length > 0) return { items, complete: false };
  }
  return null;
}

/** Reads the variants from the model's answer. One bad item never costs the rest. */
export function parseVariants(query: string, answer: string, cutOff = false): Expansion {
  if (!answer.trim()) return { variants: [query], reason: cutOff ? "cut_off_empty" : "empty_answer" };
  const list = readList(answer.slice(0, MAX_ANSWER_LENGTH));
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
  const complete = list.complete && !cutOff && answer.length <= MAX_ANSWER_LENGTH && usable.length === list.items.length;
  return { variants, reason: complete ? "ok" : "partial_answer" };
}

function httpReason(status: number): ExpansionReason {
  if (status === 429) return "rate_limited";
  if (status === 401 || status === 402 || status === 403) return "key_or_credit_refused";
  return status === 404 ? "model_not_found" : "http_error";
}

// The provider or the key is wrong: asking again gives the same answer.
const FINAL: ReadonlySet<ExpansionReason> = new Set(["not_configured", "key_or_credit_refused", "model_not_found"]);

/**
 * Asks once more when the answer gave too few variants: in one week 2 of 8
 * searches ran on the user's own words alone.
 * The answer with the most variants is used.
 */
export async function expandQueryWithRetry(
  query: string,
  ai: ExpansionAI | null,
  fetchFn: typeof fetch = fetch,
  timeoutMs = TIMEOUT_MS,
): Promise<Expansion & { attempts: number }> {
  const first = await expandQuery(query, ai, fetchFn, timeoutMs);
  if (first.variants.length >= ENOUGH_VARIANTS || FINAL.has(first.reason)) return { ...first, attempts: 1 };
  const second = await expandQuery(query, ai, fetchFn, timeoutMs);
  return { ...(second.variants.length > first.variants.length ? second : first), attempts: 2 };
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
        max_tokens: 1200, // 600 cut Danish answers off after 7-15 variants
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
