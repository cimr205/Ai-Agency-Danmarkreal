/**
 * Safe values for PostgREST filters built from free text (search boxes,
 * AI tool arguments). Keep in sync with supabase/functions/_shared/postgrestFilter.ts — the
 * test src/test/postgrest-filter.test.ts runs both copies.
 *
 * A raw `${term}` inside `.or("name.ilike.%term%,...")` is parsed as filter
 * syntax: "Hansen, Jens" splits the OR list and fails, and ")" or "," can
 * close or extend the logic tree. Inside a PostgREST double-quoted value
 * only `"` and `\` need escaping. LIKE wildcards (% and _) are escaped with
 * Postgres' default LIKE escape character (backslash) so "100%" or "a_b"
 * match literally. PostgREST maps `*` to `%` in LIKE values; that cannot be
 * escaped and is accepted as a wildcard.
 */

export const MAX_SEARCH_TERM_LENGTH = 200;

/** Normalised search text, or null when there is nothing to search for. */
export function searchTerm(input: unknown): string | null {
  // Cut by code point so a long term never ends in half an emoji.
  const term = Array.from(String(input ?? "").trim()).slice(0, MAX_SEARCH_TERM_LENGTH).join("").trim();
  return term.length > 0 ? term : null;
}

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (ch) => `\\${ch}`);

/** Value for `.ilike(column, value)`: equals `term` ignoring case, wildcards literal. */
export function ilikeExact(term: string): string {
  return escapeLike(term);
}

/** Value for `.ilike(column, value)`: contains `term`, wildcards literal. */
export function ilikeContains(term: string): string {
  return `%${escapeLike(term)}%`;
}

/** Quoted value for use inside an `.or()` logic tree. */
export function quotedIlikeContains(term: string): string {
  return `"${ilikeContains(term).replace(/[\\"]/g, (ch) => `\\${ch}`)}"`;
}

/** `col1.ilike."%term%",col2.ilike."%term%"` for `.or(...)`. */
export function orIlike(columns: readonly string[], term: string): string {
  const value = quotedIlikeContains(term);
  return columns.map((column) => `${column}.ilike.${value}`).join(",");
}

/** Quoted exact value for `col.eq.<value>` inside an `.or()` logic tree. */
export function quotedValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`;
}
