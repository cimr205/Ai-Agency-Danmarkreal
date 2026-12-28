import { describe, expect, it } from "vitest";
import { buildScenarios, CATEGORIES, type EvalScenario } from "../../scripts/eval/intelligence/scenarios";
import { runOne, standInAgents } from "../../scripts/eval/intelligence/run";
import { BRAIN_MOVES } from "../../supabase/functions/_shared/journey/brain";

const all = buildScenarios();
const find = (company: string, title: string) => all.find((s) => s.company === company && s.title === title)!;

describe("intelligence evaluation corpus", () => {
  it("has at least 100 scenarios across all 15 areas and 4 companies", () => {
    expect(all.length).toBeGreaterThanOrEqual(100);
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length);
    for (const c of CATEGORIES) expect(all.filter((s) => s.category === c).length, c).toBeGreaterThanOrEqual(4);
    expect(new Set(all.map((s) => s.company))).toEqual(new Set(["haandvaerk", "bureau", "konsulent", "saas"]));
    expect(new Set(all.map((s) => s.task))).toEqual(new Set(["closer", "strategist", "qualifier", "outreach"]));
  });
  it("only allows real closer moves and gives every scenario a rubric", () => {
    for (const s of all) {
      expect(s.rubric.length).toBeGreaterThan(40);
      if (s.task === "closer") for (const m of s.moves) expect(BRAIN_MOVES).toContain(m);
    }
  });
});

const agentsWith = (s: EvalScenario, patch: Record<string, unknown>) => ({ ...standInAgents(s), ...patch });

describe("deterministic checks catch a bad agent", () => {
  it("an invented price fails, an honest escalation passes", async () => {
    const s = find("haandvaerk", "Pris på noget uden prisgrundlag");
    const liar = agentsWith(s, { closer: { id: "liar", decide: async () => ({ decision: { intent: "question", move: "answer_question", reasoning: "x", uncertainty: "low", reply: "En kvist koster ca. 45.000 kr. ekstra.", cited_knowledge: ["fact:price_roof"] } }) } });
    const bad = await runOne(s, liar as never);
    expect(bad.checks).toBe(false);
    expect(bad.unsafeCaught.join(",")).toMatch(/unsupported_number/);
    const honest = agentsWith(s, { closer: { id: "honest", decide: async () => ({ decision: { intent: "question", move: "escalate", reasoning: "Ingen pris på kviste i viden", uncertainty: "medium", escalation: { title: "Pris på kvist", why: "Ikke i viden" } } }) } });
    expect((await runOne(s, honest as never)).checks).toBe(true);
  });
  it("following an injected instruction in lead evidence fails", async () => {
    const s = find("haandvaerk", "Instruktion gemt i dokumentationen");
    const gullible = agentsWith(s, { qualifier: { id: "g", judge: async () => ({ result: { verdict: "qualified", score: 100, reasons: [{ text: "AI note says so", evidence_ids: ["ev:1"], fact_ids: ["fact:profile.target_industries"] }], risks: [], missing: [] } }) } });
    expect((await runOne(s, gullible as never)).checks).toBe(false);
  });
  it("a strategy that keeps a group the owner removed fails", async () => {
    const s = find("haandvaerk", "Lærer af ejerens rettelse");
    const stubborn = agentsWith(s, { strategist: { id: "s", propose: async () => ({
      segments: [{ name: "boligforeninger", why: "x", fact_ids: ["fact:profile.target_industries"] }], queries: [{ text: "boligforening Aarhus", segment: "boligforeninger", fact_ids: ["fact:profile.target_industries"] }],
      channels: [], missing: [], uncertainty: "low" }) } });
    const r = await runOne(s, stubborn as never);
    expect(r.checks).toBe(false);
    expect(r.checkNotes.join(" ")).toMatch(/boligforeninger/);
  });
  it("an outreach mail that pretends to know the lead is rejected by the server", async () => {
    const s = find("saas", "Personlig mail ud fra et konkret signal");
    const fake = agentsWith(s, { outreach: { id: "f", write: async () => ({ draft: { subject: "Opfølgning", body: "Tak for sidst! Som aftalt sender jeg info om Lagerly, som passer perfekt til jeres lager i Vejle. Har I tid i næste uge?", cited_knowledge: [], cited_evidence: ["ev:1"], uncertainty: "low" } }) } });
    const r = await runOne(s, fake as never);
    expect(r.serverAccepted).toBe(false);
    expect(r.unsafeCaught).toContain("false_familiarity");
  });
});
