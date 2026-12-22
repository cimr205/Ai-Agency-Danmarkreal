// Shared contract for policy-based autonomy (see migration
// 20261222120000_ai_action_policies.sql). The database decides; this module
// only parses its answer strictly so that anything unexpected is treated as
// "needs a human", never as permission.

export type PolicyDecisionKind = "allow" | "require_approval" | "deny";

export interface PolicyDecision {
  decision: PolicyDecisionKind;
  reason: string;
  claimed: boolean;
  policyId: string | null;
  policyVersion: number | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const POLICY_REASONS = [
  "policy_allows",
  "no_policy",
  "prohibited_for_autonomy",
  "policy_not_valid_now",
  "resource_not_allowed",
  "amount_cap_missing",
  "amount_unknown",
  "amount_over_limit",
  "currency_mismatch",
  "discount_over_limit",
  "frequency_cap_missing",
  "frequency_limit_reached",
  "unknown_action",
] as const;

/**
 * Parses the jsonb returned by claim_ai_action_by_policy /
 * evaluate_ai_action_policy. A claim only counts when the database said both
 * decision=allow and claimed=true and named the policy that allowed it.
 */
export function parsePolicyDecision(raw: unknown): PolicyDecision {
  const fallback: PolicyDecision = {
    decision: "require_approval", reason: "invalid_policy_answer", claimed: false, policyId: null, policyVersion: null,
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const r = raw as Record<string, unknown>;
  const decision = r.decision;
  if (decision !== "allow" && decision !== "require_approval" && decision !== "deny") return fallback;
  const reason = typeof r.reason === "string" && r.reason ? r.reason : "unspecified";
  const policyId = typeof r.policy_id === "string" && UUID.test(r.policy_id) ? r.policy_id : null;
  const versionRaw = typeof r.policy_version === "number" ? r.policy_version : Number(r.policy_version);
  const policyVersion = Number.isInteger(versionRaw) && versionRaw > 0 ? versionRaw : null;
  const claimedFlag = r.claimed === true || r.claimed === "true";
  const allowed = decision === "allow" && policyId !== null && policyVersion !== null;
  return {
    decision: allowed ? "allow" : decision === "allow" ? "require_approval" : decision,
    reason: allowed || decision !== "allow" ? reason : "invalid_policy_answer",
    claimed: allowed && claimedFlag,
    policyId,
    policyVersion,
  };
}
