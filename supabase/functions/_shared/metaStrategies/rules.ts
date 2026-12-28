// The automated strategies, as plain rules over a company's own synced numbers.
// They only ever decide what to propose; the ceilings live in the database.

export type Strategy = "scale_winner" | "protect_efficiency" | "stop_loss";

export interface DayRow { insight_date: string; spend: number; actions: unknown }

export interface Input {
  strategies: Strategy[];
  resultAction: string;
  targetCpa: number;
  trackingConfirmed: boolean;
  dailyBudget: number;
  maxStep: number;
  /** Days ("YYYY-MM-DD") of leads the CRM itself attributed to the campaign. */
  leadDays: string[];
  /** Days on which any campaign of the company recorded this kind of result. */
  eventDays: string[];
  rows: DayRow[];
  /** "YYYY-MM-DD" */
  today: string;
}

export interface Proposal {
  strategy: Strategy;
  kind: "budget" | "pause";
  newBudget: number | null;
  windowEnd: string;
  metrics: { spend: number; results: number; cpa: number | null; days: number; from: string; to: string };
}

/** Meta keeps attributing results for days: the newest ones are not judged. */
const MATURITY_DAYS = 3;
const WINDOW_DAYS = 14;
const STEP = 0.1;
export const MIN_RESULTS = 10;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Results of exactly one event type, so overlapping categories are never added. */
export function countResults(actions: unknown, type: string): number {
  if (!Array.isArray(actions)) return 0;
  const hit = actions.find((a) => a && typeof a === "object" && (a as { action_type?: unknown }).action_type === type);
  const value = Number((hit as { value?: unknown } | undefined)?.value);
  return Number.isFinite(value) ? value : 0;
}

export function measure(rows: DayRow[], resultAction: string, today: string) {
  const to = addDays(today, -MATURITY_DAYS - 1);
  const from = addDays(to, -WINDOW_DAYS + 1);
  const inside = rows.filter((r) => r.insight_date >= from && r.insight_date <= to);
  const spend = Math.round(inside.reduce((n, r) => n + (Number(r.spend) || 0), 0) * 100) / 100;
  const results = inside.reduce((n, r) => n + countResults(r.actions, resultAction), 0);
  const days = new Set(inside.filter((r) => Number(r.spend) > 0).map((r) => r.insight_date)).size;
  return { spend, results, cpa: results > 0 ? Math.round((spend / results) * 100) / 100 : null, days, from, to };
}

/** At most one proposal; stopping or lowering always goes before raising. */
export function evaluate(input: Input): Proposal | null {
  const metrics = measure(input.rows, input.resultAction, input.today);
  const { spend, results, cpa, from } = metrics;
  const has = (s: Strategy) => input.strategies.includes(s);
  const out = (strategy: Strategy, kind: "budget" | "pause", newBudget: number | null): Proposal =>
    ({ strategy, kind, newBudget, windowEnd: metrics.to, metrics });
  if (!(input.dailyBudget > 0) || !(input.targetCpa > 0)) return null;

  // Without tracking the customer has confirmed, "no results" means nothing.
  // Tracking that recorded nothing anywhere lately may simply be broken.
  if (has("stop_loss") && input.trackingConfirmed && input.eventDays.some((d) => d >= from) &&
      spend >= 3 * input.targetCpa && results === 0 && !input.leadDays.some((d) => d >= from)) {
    return out("stop_loss", "pause", null);
  }
  if (results < MIN_RESULTS || cpa === null) return null;
  const step = Math.min(input.dailyBudget * STEP, input.maxStep);
  const round = (n: number) => Math.round(n * 100) / 100;
  if (has("protect_efficiency") && cpa > input.targetCpa * 1.25) {
    return out("protect_efficiency", "budget", round(input.dailyBudget - step));
  }
  // Raise only when the campaign actually uses what it already has.
  if (has("scale_winner") && cpa <= input.targetCpa * 0.8 && spend / WINDOW_DAYS >= input.dailyBudget * 0.8) {
    return out("scale_winner", "budget", round(input.dailyBudget + step));
  }
  return null;
}
