// The first growth plan after onboarding. Deterministic: it ranks the
// initiatives the business can actually start, based on confirmed facts,
// connected channels and the permissions the owner has granted. It never
// invents numbers; the suggested mission targets are starting points the
// owner edits before starting.

export type Connection = "gmail" | "meta" | "social" | "calendar" | "payments" | "website";
export type GoalType = "qualified_leads" | "meetings" | "paid_revenue" | "replies" | "custom";

export interface PlanInput {
  confirmedFactKeys: string[];
  pendingFactCount: number;
  connections: Partial<Record<Connection, boolean>>;
  grantedActions: string[];
  activeMissionGoalTypes: GoalType[];
}

export interface Initiative {
  id: "inbound_response" | "lead_research" | "meeting_booking" | "organic_content" | "search_visibility";
  goalType: GoalType;
  /** Facts that must be confirmed first. */
  needsFacts: string[];
  needsConnections: Connection[];
  /** Registered actions that make it run without a click per step. */
  helpfulPermissions: string[];
  defaultTarget: number;
  defaultDays: number;
}

export const INITIATIVES: Initiative[] = [
  { id: "inbound_response", goalType: "replies", needsFacts: ["profile.services", "operations.response_sla"], needsConnections: ["gmail"],
    helpfulPermissions: ["email.send", "crm.lead.create"], defaultTarget: 20, defaultDays: 30 },
  { id: "lead_research", goalType: "qualified_leads", needsFacts: ["profile.services", "profile.target_industries", "profile.target_regions"], needsConnections: [],
    helpfulPermissions: ["crm.lead.create", "crm.lead.update"], defaultTarget: 50, defaultDays: 7 },
  { id: "meeting_booking", goalType: "meetings", needsFacts: ["operations.opening_hours", "profile.services"], needsConnections: ["calendar", "gmail"],
    helpfulPermissions: ["calendar.event.create", "email.send"], defaultTarget: 10, defaultDays: 30 },
  { id: "organic_content", goalType: "custom", needsFacts: ["profile.tone", "profile.services"], needsConnections: ["social"],
    helpfulPermissions: [], defaultTarget: 8, defaultDays: 30 },
  { id: "search_visibility", goalType: "custom", needsFacts: ["profile.services", "profile.target_regions"], needsConnections: ["website"],
    helpfulPermissions: [], defaultTarget: 4, defaultDays: 30 },
];

export interface RankedInitiative extends Initiative {
  missingFacts: string[];
  missingConnections: Connection[];
  missingPermissions: string[];
  ready: boolean;
  score: number;
}

export function rankInitiatives(input: PlanInput): RankedInitiative[] {
  const facts = new Set(input.confirmedFactKeys);
  const granted = new Set(input.grantedActions);
  return INITIATIVES.map((i, index) => {
    const missingFacts = i.needsFacts.filter((f) => !facts.has(f));
    const missingConnections = i.needsConnections.filter((c) => !input.connections[c]);
    const missingPermissions = i.helpfulPermissions.filter((p) => !granted.has(p));
    const ready = missingFacts.length === 0 && missingConnections.length === 0;
    const alreadyRunning = input.activeMissionGoalTypes.includes(i.goalType) && i.goalType !== "custom";
    // Ready first, then fewest blockers, then catalog order. Running goals sink.
    const score = (ready ? 100 : 0) - missingFacts.length * 10 - missingConnections.length * 15
      - missingPermissions.length * 2 - (alreadyRunning ? 50 : 0) - index;
    return { ...i, missingFacts, missingConnections, missingPermissions, ready, score };
  }).sort((a, b) => b.score - a.score);
}

export type NextStep =
  | { kind: "confirm_facts"; count: number }
  | { kind: "answer_interview" }
  | { kind: "connect"; connection: Connection }
  | { kind: "start_mission"; initiative: Initiative["id"] }
  | { kind: "grant_permission"; action: string };

export function nextStep(input: PlanInput, ranked = rankInitiatives(input)): NextStep {
  if (input.pendingFactCount > 0) return { kind: "confirm_facts", count: input.pendingFactCount };
  const top = ranked[0];
  if (top.missingFacts.length) return { kind: "answer_interview" };
  if (top.missingConnections.length) return { kind: "connect", connection: top.missingConnections[0] };
  if (!input.activeMissionGoalTypes.includes(top.goalType)) return { kind: "start_mission", initiative: top.id };
  if (top.missingPermissions.length) return { kind: "grant_permission", action: top.missingPermissions[0] };
  return { kind: "start_mission", initiative: (ranked[1] ?? top).id };
}

export interface MissionDraft {
  goalType: GoalType;
  target: number;
  deadline: Date;
  budget: number;
}

export type FeasibilityIssue = "deadline_too_close" | "deadline_too_far" | "target_invalid" | "budget_negative" | "paid_goal_without_budget";

export function checkMissionDraft(d: MissionDraft, now = new Date()): FeasibilityIssue[] {
  const issues: FeasibilityIssue[] = [];
  const hours = (d.deadline.getTime() - now.getTime()) / 3_600_000;
  if (!Number.isFinite(d.target) || d.target <= 0) issues.push("target_invalid");
  if (!Number.isFinite(hours) || hours < 1) issues.push("deadline_too_close");
  if (hours > 24 * 366) issues.push("deadline_too_far");
  if (!Number.isFinite(d.budget) || d.budget < 0) issues.push("budget_negative");
  if (d.goalType === "paid_revenue" && d.budget === 0) issues.push("paid_goal_without_budget");
  return issues;
}
