// Approval + AUTO-mode guard rails, and the TS ↔ SQL claim rules staying in step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluatePolicy, inQuietHours, nextAllowedTime, REASONS } from "./policy.ts";
import { DEFAULT_POLICY } from "./types.ts";
import type { AutomationPolicy } from "./types.ts";

const base = (p: Partial<AutomationPolicy> = {}) => ({ ...DEFAULT_POLICY, ...p });
const connected = { status: "connected" as const, first_publish_approved_at: "2026-12-01T10:00:00Z" };
const at = new Date("2026-12-12T11:00:00Z"); // 12:00 Copenhagen

const run = (over: Partial<Parameters<typeof evaluatePolicy>[0]> = {}) =>
  evaluatePolicy({ policy: base({ mode: "auto", max_posts_per_day: 3, min_minutes_between_posts: 60 }), account: connected, emergencyStop: false, at, existing: [], creditsUsedThisMonth: 0, creditsNeeded: 0, ...over });

test("manual mode always requires approval", () => {
  const d = run({ policy: base({ mode: "manual" }) });
  assert.equal(d.requiresApproval, true);
  assert.equal(d.allowed, true);
});

test("AUTO still requires approval until the account's first publish was approved", () => {
  assert.equal(run({ account: { status: "connected", first_publish_approved_at: null } }).requiresApproval, true);
  assert.equal(run().requiresApproval, false);
});

test("emergency stop, pause and connection state block", () => {
  assert.deepEqual(run({ emergencyStop: true }).reasons.map((r) => r.code), ["emergency_stop"]);
  assert.deepEqual(run({ policy: base({ mode: "auto", paused: true, max_posts_per_day: 3 }) }).reasons.map((r) => r.code), ["account_paused"]);
  assert.deepEqual(run({ account: { status: "needs_reauth", first_publish_approved_at: null } }).reasons.map((r) => r.code), ["account_needs_reauth"]);
  assert.deepEqual(run({ account: { status: "disconnected", first_publish_approved_at: null } }).reasons.map((r) => r.code), ["account_not_connected"]);
});

test("quiet hours (overnight, Copenhagen time, DST-aware) push the time to the end of the window", () => {
  const p = base({ quiet_hours_start: "22:00", quiet_hours_end: "08:00" });
  assert.equal(inQuietHours(new Date("2026-12-12T22:30:00Z"), p), true); // 23:30 local
  assert.equal(inQuietHours(new Date("2026-12-12T11:00:00Z"), p), false);
  assert.equal(nextAllowedTime(new Date("2026-12-12T22:30:00Z"), p).toISOString(), "2026-12-13T07:00:00.000Z"); // 08:00 CET
  assert.equal(nextAllowedTime(new Date("2026-07-01T23:00:00Z"), p).toISOString(), "2026-07-02T06:00:00.000Z"); // 08:00 CEST
  assert.equal(inQuietHours(at, base({ quiet_hours_start: "10:00", quiet_hours_end: "10:00" })), false);
});

test("max posts per local day and minimum gap", () => {
  const sameDay = [new Date("2026-12-12T07:00:00Z"), new Date("2026-12-12T08:30:00Z"), new Date("2026-12-12T09:30:00Z")];
  assert.ok(run({ existing: sameDay }).reasons.some((r) => r.code === "daily_limit"));
  assert.ok(run({ existing: [new Date("2026-12-12T10:30:00Z")] }).reasons.some((r) => r.code === "min_gap"));
  assert.equal(run({ existing: [new Date("2026-12-11T11:00:00Z")] }).allowed, true);
});

test("credit cap: AUTO renders need an explicit cap and stay under it", () => {
  assert.ok(run({ creditsNeeded: 2 }).reasons.some((r) => r.code === "credit_cap"), "no cap set → blocked");
  assert.equal(run({ creditsNeeded: 2, creditsUsedThisMonth: 5, policy: base({ mode: "auto", monthly_credit_cap: 10, max_posts_per_day: 3 }) }).allowed, true);
  assert.ok(run({ creditsNeeded: 2, creditsUsedThisMonth: 9, policy: base({ mode: "auto", monthly_credit_cap: 10, max_posts_per_day: 3 }) }).reasons.some((r) => r.code === "credit_cap"));
});

test("SQL claim function enforces the same rule codes as the TypeScript policy", () => {
  const sql = readFileSync(new URL("../../../migrations/20261212120000_social_publishing_openpost.sql", import.meta.url), "utf8");
  for (const code of ["emergency_stop", "account_paused", "account_not_connected", "account_needs_reauth", "first_publish_needs_approval", "daily_limit", "min_gap"]) {
    assert.ok(sql.includes(`'${code}'`), `SQL claim is missing ${code}`);
    assert.ok(code in REASONS, `TS REASONS missing ${code}`);
  }
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /revoke all on function public\.social_claim_post_for_publish\(uuid, uuid\) from public, anon, authenticated/);
});

test("every reason has Danish and English text", () => {
  for (const r of Object.values(REASONS)) {
    assert.ok(r.da.length > 10 && r.en.length > 10, r.code);
  }
});
