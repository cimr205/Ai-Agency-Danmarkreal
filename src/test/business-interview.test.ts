import { describe, expect, it } from "vitest";
import { INTERVIEW_TOPICS, factText, interviewProgress, nextQuestions, topicState, type StoredFact } from "@/lib/businessInterview";

const fact = (key: string, over: Partial<StoredFact> = {}): StoredFact => ({
  id: key, memory_key: key, approval_status: "confirmed", pending_value: null, valid_until: null, ...over,
});

describe("business interview", () => {
  it("has unique keys and ids", () => {
    expect(new Set(INTERVIEW_TOPICS.map((t) => t.key)).size).toBe(INTERVIEW_TOPICS.length);
    expect(new Set(INTERVIEW_TOPICS.map((t) => t.id)).size).toBe(INTERVIEW_TOPICS.length);
  });

  it("starts with the goal when nothing is known", () => {
    expect(nextQuestions([])[0].id).toBe("goal");
  });

  it("does not ask again for an answered (pending) or confirmed topic", () => {
    const asked = nextQuestions([fact("goal.primary", { approval_status: "pending" }), fact("profile.services")], new Date(), 50)
      .map((t) => t.key);
    expect(asked).not.toContain("goal.primary");
    expect(asked).not.toContain("profile.services");
  });

  it("asks again when evidence contradicts a confirmed fact, when it expired, or was rejected", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    expect(topicState(INTERVIEW_TOPICS[0], [fact("goal.primary", { pending_value: { text: "nyt" } })], now)).toBe("conflict");
    expect(topicState(INTERVIEW_TOPICS[0], [fact("goal.primary", { valid_until: "2026-12-01T00:00:00Z" })], now)).toBe("expired");
    expect(topicState(INTERVIEW_TOPICS[0], [fact("goal.primary", { approval_status: "rejected" })], now)).toBe("rejected");
    expect(nextQuestions([fact("goal.primary", { pending_value: "x" })], now)[0].key).toBe("goal.primary");
  });

  it("counts progress", () => {
    const p = interviewProgress([fact("goal.primary"), fact("profile.services", { approval_status: "pending" })]);
    expect(p).toEqual({ total: INTERVIEW_TOPICS.length, confirmed: 1, pending: 1, open: INTERVIEW_TOPICS.length - 2 });
  });

  it("shows stored values as plain text", () => {
    expect(factText({ text: "Badeværelser" })).toBe("Badeværelser");
    expect(factText([{ name: "VVS" }, { name: "Kloak" }])).toBe("VVS, Kloak");
    expect(factText(["Aarhus", "Randers"])).toBe("Aarhus, Randers");
    expect(factText({ min_employees: 5, max_employees: null })).toBe("min_employees: 5");
  });
});
