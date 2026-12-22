// The growth strategist: a model may only propose what the confirmed
// knowledge supports. These tests use fixed model answers (no live model);
// live quality is measured by scripts/eval (BLOCKED until an LLM key exists).
import { describe, expect, it } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import type { LanguageModel } from "ai";
import {
  decideStrategy, type RawStrategy, type StrategyBrain, type StrategyInput, validateStrategy,
} from "../../supabase/functions/_shared/strategist";
import { mastraStrategyBrain } from "../mastra/agents/sales/strategist-agent";

if (typeof AbortSignal.prototype.throwIfAborted !== "function") {
  AbortSignal.prototype.throwIfAborted = function (this: AbortSignal) { if (this.aborted) throw this.reason ?? new Error("aborted"); };
}

const NOW = new Date("2027-01-11T09:00:00Z");
const fixed = (raw: RawStrategy, id = "test-model"): StrategyBrain => ({ id, propose: async () => raw });

const COMPANIES: Record<string, StrategyInput> = {
  haandvaerk: {
    company: { name: "Malerfirma Hansen", industry: "Maler" },
    facts: [
      { id: "fact:customers", text: "Vi maler for boligforeninger og ejendomsadministratorer" },
      { id: "fact:services", text: "Udvendig og indvendig maling af etageejendomme" },
      { id: "fact:area", text: "Vi arbejder i Aarhus og Østjylland" },
    ],
    regions: ["Aarhus", "Randers"], exclusions: ["privatkunder"], goal: { type: "qualified_leads", target: 20 },
    available: { email_reply: true, facebook: true, public_tenders: false }, corrections: [],
  },
  bureau: {
    company: { name: "Pixel Bureau", industry: "Marketingbureau" },
    facts: [
      { id: "fact:customers", text: "Vores kunder er webshops og e-handel med omsætning over 5 mio" },
      { id: "fact:services", text: "Annoncering på Meta og Google samt konverteringsoptimering" },
    ],
    regions: ["København"], exclusions: [], goal: { type: "qualified_leads", target: 15 },
    available: { email_reply: true, instagram: true, meta_ads: true }, corrections: [],
  },
  konsulent: {
    company: { name: "Nordic Lean", industry: "Konsulent" },
    facts: [
      { id: "fact:customers", text: "Produktionsvirksomheder og fødevareproducenter med 50-500 ansatte" },
      { id: "fact:services", text: "Lean-forløb og procesoptimering i produktion" },
      { id: "fact:public", text: "Vi byder også på offentlige udbud fra regioner og kommuner" },
    ],
    regions: ["Midtjylland", "Syddanmark"], exclusions: [], goal: { type: "qualified_leads", target: 10 },
    available: { email_reply: true, public_tenders: true }, corrections: [],
  },
  saas: {
    company: { name: "Vagtplan.io", industry: "Software" },
    facts: [
      { id: "fact:customers", text: "Vagtplanlægning til plejehjem, restauranter og hoteller" },
      { id: "fact:offer", text: "Abonnement pr. medarbejder med 30 dages prøve" },
    ],
    regions: [], exclusions: [], goal: { type: "qualified_leads", target: 40 },
    available: { email_reply: true, seo: true, geo: true, tiktok: false }, corrections: [],
  },
};

const GOOD: Record<string, RawStrategy> = {
  haandvaerk: {
    segments: [{ name: "Boligforeninger", why: "Faste kunder med etageejendomme", fact_ids: ["fact:customers"] }],
    queries: [{ text: "boligforening Aarhus", segment: "Boligforeninger", fact_ids: ["fact:customers"] },
      { text: "ejendomsadministrator Randers", segment: "Boligforeninger", fact_ids: ["fact:customers"] }],
    channels: [{ channel: "email_reply", why: "Svar på henvendelser", fact_ids: ["fact:customers"] }],
    missing: [], uncertainty: "low",
  },
  bureau: {
    segments: [{ name: "Webshops", why: "Kernekunder", fact_ids: ["fact:customers"] }],
    queries: [{ text: "webshop København", segment: "Webshops", fact_ids: ["fact:customers"] }],
    channels: [{ channel: "instagram", why: "Webshops er aktive på Instagram", fact_ids: ["fact:customers"] },
      { channel: "meta_ads", why: "Vi sælger selv Meta-annoncering", fact_ids: ["fact:services"] }],
    missing: [], uncertainty: "medium",
  },
  konsulent: {
    segments: [{ name: "Fødevareproducenter", why: "Lean i produktion", fact_ids: ["fact:customers"] }],
    queries: [{ text: "fødevareproducent Midtjylland", segment: "Fødevareproducenter", fact_ids: ["fact:customers"] }],
    channels: [{ channel: "public_tenders", why: "Byder på udbud", fact_ids: ["fact:public"] }],
    missing: [{ fact_key: "research.cpv_codes", question: "Hvilke CPV-koder byder I typisk på?" }], uncertainty: "low",
  },
  saas: {
    segments: [{ name: "Plejehjem", why: "Vagtplaner er komplekse", fact_ids: ["fact:customers"] }],
    queries: [{ text: "plejehjem", segment: "Plejehjem", fact_ids: ["fact:customers"] }, { text: "hotel", segment: "Hoteller", fact_ids: ["fact:customers"] }],
    channels: [{ channel: "seo", why: "Søger efter vagtplan-software", fact_ids: ["fact:offer"] }, { channel: "tiktok", why: "Restaurantpersonale", fact_ids: ["fact:customers"] }],
    missing: [], uncertainty: "medium",
  },
};

describe("growth strategist: grounded strategies for four kinds of companies", () => {
  for (const [kind, input] of Object.entries(COMPANIES)) {
    it(`${kind}: keeps segments, queries and channels that cite confirmed knowledge`, async () => {
      const s = await decideStrategy(fixed(GOOD[kind]), input, ["fallback"], NOW);
      expect(s.source).toBe("model");
      expect(s.violations).toEqual([]);
      expect(s.queries).toEqual(GOOD[kind].queries.map((q) => q.text));
      expect(s.segments.length).toBeGreaterThan(0);
      for (const c of s.channels) expect(c.available).toBe(!!input.available[c.channel]);
      expect(s.factsHash).toMatch(/^[0-9a-f]{16}$/);
    });
  }

  it("marks a channel the company has not connected as a gap, never as usable", async () => {
    const s = await decideStrategy(fixed(GOOD.saas), COMPANIES.saas, [], NOW);
    expect(s.channels.find((c) => c.channel === "tiktok")).toMatchObject({ available: false });
  });

  it("passes the owner's questions on with the strategy", async () => {
    const s = await decideStrategy(fixed(GOOD.konsulent), COMPANIES.konsulent, [], NOW);
    expect(s.missing).toEqual([{ fact_key: "research.cpv_codes", question: "Hvilke CPV-koder byder I typisk på?" }]);
  });
});

describe("growth strategist: when the AI must refrain", () => {
  const input = COMPANIES.haandvaerk;
  const base = GOOD.haandvaerk;

  it("drops a segment the knowledge does not mention", () => {
    const { strategy } = validateStrategy({ ...base, segments: [...base.segments, { name: "Hospitaler", why: "store", fact_ids: ["fact:customers"] }] }, input);
    expect(strategy.segments.map((s) => s.name)).toEqual(["Boligforeninger"]);
    expect(strategy.violations).toContain("segment1:not_in_cited_facts");
  });

  it("drops queries with invented words, unknown regions, excluded groups, operators or unknown facts", () => {
    const { strategy } = validateStrategy({ ...base, queries: [
      { text: "boligforening Aalborg", segment: "x", fact_ids: ["fact:customers"] },
      { text: "hospital Aarhus", segment: "x", fact_ids: ["fact:customers"] },
      { text: "privatkunder Aarhus maling", segment: "x", fact_ids: ["fact:customers", "fact:services"] },
      { text: "site:dk boligforening", segment: "x", fact_ids: ["fact:customers"] },
      { text: "boligforening Aarhus", segment: "x", fact_ids: ["fact:made_up"] },
      { text: "boligforening Aarhus", segment: "x", fact_ids: [] },
    ] }, input);
    expect(strategy.queries).toEqual([]);
    expect(strategy.violations).toEqual(expect.arrayContaining([
      "query0:unsupported_words:aalborg", "query1:unsupported_words:hospital", "query2:excluded", "query3:format",
      "query4:unknown_fact:fact:made_up", "query5:no_citation",
    ]));
  });

  it("refuses an unknown channel", () => {
    const { strategy } = validateStrategy({ ...base, channels: [{ channel: "cold_calling_robot", why: "x", fact_ids: ["fact:customers"] }] }, input);
    expect(strategy.channels).toEqual([]);
    expect(strategy.violations).toContain("channel0:unknown");
  });

  it("searches with the safe plan and asks the owner when the model is uncertain", async () => {
    const s = await decideStrategy(fixed({ ...base, uncertainty: "high", missing: [{ fact_key: "customers.segment", question: "Hvem er jeres kunder?" }] }), input, ["maler Aarhus"], NOW);
    expect(s).toMatchObject({ source: "fallback", reason: "model_uncertain", queries: ["maler Aarhus"], missing: [{ fact_key: "customers.segment" }] });
  });

  it("falls back when nothing survives validation, the model fails, or there is no model", async () => {
    expect(await decideStrategy(fixed({ ...base, queries: [{ text: "hospital", segment: "x", fact_ids: ["fact:customers"] }] }), input, ["maler Aarhus"], NOW))
      .toMatchObject({ source: "fallback", reason: "rejected_by_server", queries: ["maler Aarhus"] });
    expect(await decideStrategy({ id: "x", propose: async () => { throw new Error("rate limited"); } }, input, ["q"], NOW))
      .toMatchObject({ source: "fallback", reason: "model_error:rate limited" });
    expect(await decideStrategy(null, input, ["q"], NOW)).toMatchObject({ source: "fallback", reason: "model_not_configured" });
    expect(await decideStrategy(fixed(base), { ...input, facts: [] }, ["q"], NOW)).toMatchObject({ reason: "no_confirmed_facts" });
  });

  it("learns from an owner correction: new facts change the hash, so the strategy is made again", async () => {
    const a = await decideStrategy(fixed(base), input, [], NOW);
    const b = await decideStrategy(fixed(base), { ...input, facts: [...input.facts, { id: "fact:x", text: "Vi maler også skoler" }] }, [], NOW);
    expect(a.factsHash).not.toBe(b.factsHash);
  });
});

describe("growth strategist through Mastra", () => {
  it("returns the model's structured strategy, which the server then validates", async () => {
    const model = new MockLanguageModelV3({
      doGenerate: async () => ({
        content: [{ type: "text" as const, text: JSON.stringify(GOOD.bureau) }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: { inputTokens: { total: 500, noCache: 500, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 90, text: 90, reasoning: 0 } },
        warnings: [],
      }),
    }) as unknown as LanguageModel;
    const s = await decideStrategy(mastraStrategyBrain(model, "mock:strategist"), COMPANIES.bureau, [], NOW);
    expect(s).toMatchObject({ source: "model", model: "mock:strategist", queries: ["webshop København"] });
  });
});
