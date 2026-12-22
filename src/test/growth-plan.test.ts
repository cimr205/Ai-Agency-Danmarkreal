import { describe, expect, it } from "vitest";
import { checkMissionDraft, nextStep, rankInitiatives, type PlanInput } from "@/lib/growthPlan";

const base: PlanInput = { confirmedFactKeys: [], pendingFactCount: 0, connections: {}, grantedActions: [], activeMissionGoalTypes: [] };

describe("growth plan", () => {
  it("asks to confirm pending facts before anything else", () => {
    expect(nextStep({ ...base, pendingFactCount: 4 })).toEqual({ kind: "confirm_facts", count: 4 });
  });

  it("sends a new business to the interview when nothing is confirmed", () => {
    expect(nextStep(base)).toEqual({ kind: "answer_interview" });
  });

  it("ranks lead research first when the facts are there but no channels are connected", () => {
    const input = { ...base, confirmedFactKeys: ["profile.services", "profile.target_industries", "profile.target_regions"] };
    const ranked = rankInitiatives(input);
    expect(ranked[0].id).toBe("lead_research");
    expect(ranked[0].ready).toBe(true);
    expect(nextStep(input)).toEqual({ kind: "start_mission", initiative: "lead_research" });
  });

  it("asks for the missing connection of the best initiative", () => {
    const input = { ...base, confirmedFactKeys: ["profile.services", "operations.response_sla", "operations.opening_hours"] };
    const step = nextStep(input);
    expect(step.kind).toBe("connect");
  });

  it("suggests granting a permission once the mission runs", () => {
    const input: PlanInput = {
      ...base,
      confirmedFactKeys: ["profile.services", "profile.target_industries", "profile.target_regions"],
      activeMissionGoalTypes: ["qualified_leads"],
    };
    expect(nextStep(input)).toEqual({ kind: "grant_permission", action: "crm.lead.create" });
    expect(nextStep({ ...input, grantedActions: ["crm.lead.create", "crm.lead.update"] }).kind).toBe("start_mission");
  });

  it("returns exactly the initiatives it knows, each with missing items listed", () => {
    const ranked = rankInitiatives(base);
    expect(ranked).toHaveLength(5);
    for (const r of ranked) expect(r.ready).toBe(r.missingFacts.length === 0 && r.missingConnections.length === 0);
  });

  it("checks a mission draft without inventing limits", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    expect(checkMissionDraft({ goalType: "qualified_leads", target: 500, deadline: new Date("2026-12-23T12:00:00Z"), budget: 0 }, now)).toEqual([]);
    expect(checkMissionDraft({ goalType: "qualified_leads", target: 0, deadline: new Date("2026-12-22T12:10:00Z"), budget: -1 }, now))
      .toEqual(["target_invalid", "deadline_too_close", "budget_negative"]);
    expect(checkMissionDraft({ goalType: "paid_revenue", target: 10000, deadline: new Date("2027-01-22T12:00:00Z"), budget: 0 }, now))
      .toEqual(["paid_goal_without_budget"]);
  });
});
