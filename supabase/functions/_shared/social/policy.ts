// Approval + AUTO-mode guard rails for publishing to one social account.
// The SQL function public.social_claim_post_for_publish() is the authority
// at publish time (it takes a per-account lock, so concurrent schedulers
// cannot both pass the daily limit). This TypeScript copy decides the
// schedule time up front, explains BLOCKED reasons to the user, and is the
// unit-tested description of the rules. A test keeps both in step.

import type { AutomationPolicy, BlockedReason, SocialAccount } from "./types.ts";

export interface PolicyInput {
  policy: AutomationPolicy;
  account: Pick<SocialAccount, "status" | "first_publish_approved_at">;
  /** Tenant-wide emergency stop (social_settings.emergency_stop). */
  emergencyStop: boolean;
  /** Proposed publish time. */
  at: Date;
  /** Times of this account's posts that are scheduled, being scheduled or published. */
  existing: Date[];
  /** UGCdrop credits AUTO used this month, and credits this post needs (0 when reusing an existing asset). */
  creditsUsedThisMonth: number;
  creditsNeeded: number;
}

export interface PolicyDecision {
  /** May be queued for publishing now (after approval when requiresApproval). */
  allowed: boolean;
  /** A human must approve this exact payload before it is published. */
  requiresApproval: boolean;
  /** Publish time after moving out of quiet hours. */
  at: Date;
  reasons: BlockedReason[];
}

const R = {
  emergency_stop: { code: "emergency_stop", da: "Nødstop er aktiveret for virksomheden. Intet publiceres, før det slås fra.", en: "Emergency stop is on for this company. Nothing is published until it is turned off." },
  account_paused: { code: "account_paused", da: "Automatik er sat på pause for denne konto.", en: "Automation is paused for this account." },
  account_not_connected: { code: "account_not_connected", da: "Kontoen er ikke forbundet via OpenPost (OAuth).", en: "The account is not connected through OpenPost (OAuth)." },
  account_needs_reauth: { code: "account_needs_reauth", da: "Kontoens OAuth-adgang er udløbet eller tilbagekaldt. Forbind kontoen igen.", en: "The account's OAuth access expired or was revoked. Reconnect the account." },
  first_publish_needs_approval: { code: "first_publish_needs_approval", da: "Første opslag på en konto kræver godkendelse af en person.", en: "The first post on an account must be approved by a person." },
  daily_limit: { code: "daily_limit", da: "Kontoens maks. antal opslag pr. døgn er nået.", en: "The account's maximum posts per day is reached." },
  min_gap: { code: "min_gap", da: "For kort tid siden sidste opslag på kontoen.", en: "Too soon after the account's previous post." },
  credit_cap: { code: "credit_cap", da: "UGCdrop-creditloftet for AUTO er nået eller ikke sat.", en: "The UGCdrop credit cap for AUTO is reached or not set." },
} satisfies Record<string, BlockedReason>;

export const REASONS = R;

/** Minutes since local midnight in `tz` (DST-aware via Intl). */
export function localMinutes(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export function localDate(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function hm(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return 0;
  return (Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2])));
}

export function inQuietHours(at: Date, p: Pick<AutomationPolicy, "quiet_hours_start" | "quiet_hours_end" | "timezone">): boolean {
  const start = hm(p.quiet_hours_start);
  const end = hm(p.quiet_hours_end);
  if (start === end) return false;
  const now = localMinutes(at, p.timezone);
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** First time ≥ `at` outside quiet hours (5-minute steps, at most 24 h ahead). */
export function nextAllowedTime(at: Date, p: Pick<AutomationPolicy, "quiet_hours_start" | "quiet_hours_end" | "timezone">): Date {
  let t = new Date(at.getTime());
  for (let i = 0; i < 24 * 12 && inQuietHours(t, p); i++) t = new Date(t.getTime() + 5 * 60_000);
  return t;
}

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  const { policy, account } = input;
  const reasons: BlockedReason[] = [];
  if (input.emergencyStop) reasons.push(R.emergency_stop);
  if (account.status === "needs_reauth") reasons.push(R.account_needs_reauth);
  else if (account.status !== "connected") reasons.push(R.account_not_connected);
  if (policy.paused) reasons.push(R.account_paused);

  const at = nextAllowedTime(input.at, policy);
  const day = localDate(at, policy.timezone);
  const sameDay = input.existing.filter((d) => localDate(d, policy.timezone) === day).length;
  if (sameDay >= Math.max(0, policy.max_posts_per_day)) reasons.push(R.daily_limit);
  const gapMs = policy.min_minutes_between_posts * 60_000;
  if (gapMs > 0 && input.existing.some((d) => Math.abs(d.getTime() - at.getTime()) < gapMs)) reasons.push(R.min_gap);

  const requiresApproval = policy.mode !== "auto" || !account.first_publish_approved_at;
  if (!requiresApproval && input.creditsNeeded > 0) {
    const cap = policy.monthly_credit_cap;
    if (cap === null || input.creditsUsedThisMonth + input.creditsNeeded > cap) reasons.push(R.credit_cap);
  }
  return { allowed: reasons.length === 0, requiresApproval, at, reasons };
}
