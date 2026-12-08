/**
 * The "Min. score" slider on Lead Generation.
 *
 * With no threshold the server picks one itself: 7, or 15 when the search
 * term is far from the company's trade (minimumScore in
 * supabase/functions/_shared/leadDiscovery.ts). A chosen value replaces that
 * default, so a choice below it would let MORE weak leads through than
 * "no filter". The slider therefore starts at "Automatic" and the first real
 * choice is the server's highest default, so moving it up never loosens it.
 */
export const SCORE_AUTO = 10;
export const SCORE_FIRST_CHOICE = 15;
export const SCORE_MAX = 100;
export const SCORE_STEP = 5;

/** What to send as score_threshold; undefined lets the server decide. */
export function scoreThresholdForServer(value: number): number | undefined {
  return value > SCORE_AUTO ? Math.max(value, SCORE_FIRST_CHOICE) : undefined;
}
