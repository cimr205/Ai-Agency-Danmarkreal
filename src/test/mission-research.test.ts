// MOCK TESTED: fake Brave/TED responses and an in-memory store. Proves the
// step logic (resume, budget stop, honest partial result), not the live APIs.
import { describe, expect, it } from "vitest";
import { type MissionRow, planQueries, planResearch, type ResearchState, runResearchStep, splitFact } from "../../supabase/functions/_shared/missionResearch";
import type { ResearchCandidate } from "../../supabase/functions/_shared/researchSources";

const facts = { industries: ["tømrer"], services: [], exclusions: ["konkurs"], regions: ["Aarhus", "Odense"], cpvCodes: [] };
const mission = (over: Partial<MissionRow> = {}): MissionRow => ({
  id: "m1", company_id: "c1", goal_type: "qualified_leads", status: "active", target_value: 500, progress_value: 0, research_state: null, ...over,
});

function braveFetcher(pages: Record<string, Array<{ title: string; url: string; description: string }>>, calls: string[]) {
  return async (url: string) => {
    const u = new URL(url);
    const key = `${u.searchParams.get("q")}#${u.searchParams.get("offset")}`;
    calls.push(key);
    const results = pages[key] ?? [];
    return new Response(JSON.stringify({ query: { more_results_available: key.endsWith("#0") && !!pages[key.replace("#0", "#1")] }, web: { results } }));
  };
}

function memoryStore() {
  const keys = new Set<string>();
  let progress = 0;
  const stored: Array<{ c: ResearchCandidate; qualified: boolean }> = [];
  return {
    stored,
    get progress() { return progress; },
    store: async (c: ResearchCandidate, _score: number, _reasons: string[], qualified: boolean) => {
      const key = c.website ?? c.name;
      if (keys.has(key)) return { outcome: "duplicate", progress };
      keys.add(key);
      stored.push({ c, qualified });
      if (!qualified) return { outcome: "not_qualified", progress };
      progress++;
      return { outcome: "lead_created", progress, status: "active" };
    },
  };
}

describe("planQueries and facts", () => {
  it("plans industry × region and nothing without facts", () => {
    expect(planQueries(facts)).toEqual(["tømrer Aarhus", "tømrer Odense"]);
    expect(planQueries({ ...facts, industries: [], services: [] })).toEqual([]);
  });
  it("flattens stored fact values", () => {
    expect(splitFact(["Tømrer, Murer", { name: "VVS" }])).toEqual(["Tømrer", "Murer", "VVS"]);
  });
});

describe("runResearchStep", () => {
  it("asks for facts instead of guessing a target group", async () => {
    const r = await runResearchStep(mission(), { ...facts, industries: [], services: [] }, {
      reserveBudget: async () => true, store: async () => ({ outcome: "x" }), saveState: async () => {},
    });
    expect(r.kind).toBe("needs_facts");
  });

  it("creates only qualified leads and reports the honest partial count when sources run out", async () => {
    const calls: string[] = [];
    const s = memoryStore();
    let saved: ResearchState = {};
    const r = await runResearchStep(mission(), facts, {
      braveKey: "k",
      fetcher: braveFetcher({
        "tømrer Aarhus#0": [
          { title: "Hansen Tømrer", url: "https://hansen.dk", description: "tømrer i Aarhus" },
          { title: "Bager Jensen", url: "https://bager.dk", description: "brød" },
        ],
        "tømrer Odense#0": [
          { title: "Odense Tømrer", url: "https://otoemrer.dk", description: "tømrer" },
          { title: "Hansen Tømrer", url: "https://hansen.dk/om", description: "tømrer" },
        ],
      }, calls),
      reserveBudget: async () => true,
      store: s.store,
      saveState: async (st) => { saved = structuredClone(st); },
    });
    expect(r.kind).toBe("progressed");
    expect(s.progress).toBe(2);
    expect(saved.stats).toMatchObject({ created: 2, notQualified: 1, duplicates: 1 });
    expect(saved.done).toBe(true);
    expect(calls).toEqual(["tømrer Aarhus#0", "tømrer Odense#0"]);
  });

  it("resumes from the saved cursor after a restart", async () => {
    const calls: string[] = [];
    await runResearchStep(mission({ research_state: { queries: ["tømrer Aarhus", "tømrer Odense"], queryIndex: 1, offset: 0, stats: { seen: 0, created: 0, alreadyInCrm: 0, notQualified: 0, duplicates: 0, requests: 0 } } }), facts, {
      braveKey: "k", fetcher: braveFetcher({}, calls), reserveBudget: async () => true, store: memoryStore().store, saveState: async () => {},
    });
    expect(calls).toEqual(["tømrer Odense#0"]);
  });

  it("stops before a paid request when the budget says no", async () => {
    const calls: string[] = [];
    const r = await runResearchStep(mission(), facts, {
      braveKey: "k", fetcher: braveFetcher({}, calls), reserveBudget: async () => false, store: memoryStore().store, saveState: async () => {},
    });
    expect(r).toMatchObject({ kind: "blocked", reason: "budget_exhausted" });
    expect(calls).toEqual([]);
  });

  it("stops at the target instead of collecting more", async () => {
    const calls: string[] = [];
    const s = memoryStore();
    await runResearchStep(mission({ target_value: 1 }), facts, {
      braveKey: "k",
      fetcher: braveFetcher({ "tømrer Aarhus#0": [
        { title: "A Tømrer", url: "https://a.dk", description: "tømrer" },
        { title: "B Tømrer", url: "https://b.dk", description: "tømrer" },
      ] }, calls),
      reserveBudget: async () => true, store: s.store, saveState: async () => {},
    });
    expect(s.progress).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("stops and names the missing key when no discovery source can run, without a request", async () => {
    let saved: ResearchState = {};
    const r = await runResearchStep(mission(), facts, {
      reserveBudget: async () => true, store: memoryStore().store, saveState: async (st) => { saved = st; },
    });
    expect(r).toMatchObject({ kind: "blocked", reason: "no_discovery_source:BRAVE_SEARCH_API_KEY" });
    expect(saved.plan?.methods.find((m) => m.method === "brave_web")).toMatchObject({ available: false, missing: "BRAVE_SEARCH_API_KEY" });
  });
});

describe("research plan and enrichment", () => {
  it("chooses TED first for companies that sell to public buyers, web search for private ones", () => {
    const pub = planResearch({ industries: ["kommuner"], services: ["vejvedligehold"], exclusions: [], regions: [], cpvCodes: ["45233141"] }, { brave: true, cvr: true, firecrawl: true });
    expect(pub.order.slice(0, 2)).toEqual(["ted", "brave_web"]);
    const priv = planResearch(facts, { brave: true, cvr: true, firecrawl: false });
    expect(priv.order).toEqual(["brave_web", "cvr", "brave_news"]);
    expect(priv.methods.find((m) => m.method === "firecrawl")).toMatchObject({ available: false, missing: "FIRECRAWL_API_KEY" });
    const noCpv = planResearch({ ...facts, industries: ["kommune"] }, { brave: false, cvr: true, firecrawl: false });
    expect(noCpv.methods.find((m) => m.method === "ted")).toMatchObject({ available: false, missing: "research.cpv_codes" });
    for (const m of pub.methods) expect(m.why.length).toBeGreaterThan(20);
  });

  it("verifies matching candidates in CVR, rejects inactive or protected ones, enriches and adds dated news as evidence", async () => {
    const calls: string[] = [];
    const fetcher = braveFetcher({ "tømrer Aarhus#0": [
      { title: "Tømrer Hansen | Aarhus", url: "https://tomrerhansen.dk/", description: "Tømrer i Aarhus" },
      { title: "Lukket Tømrer", url: "https://lukkettomrer.dk/", description: "Tømrer Aarhus" },
      { title: "Beskyttet Tømrer", url: "https://beskyttet.dk/", description: "Tømrer Aarhus" },
    ] }, calls);
    const mem = memoryStore();
    const reserved: string[] = [];
    let saved: ResearchState = {};
    await runResearchStep(mission(), { ...facts, regions: ["Aarhus"] }, {
      braveKey: "k", fetcher, store: mem.store, saveState: async (st) => { saved = st; },
      reserveBudget: async (_a, key) => { reserved.push(key); return true; },
      readSite: async (url) => ({ url, phones: ["86123456"], emails: [], siteCvrs: url.includes("hansen") ? ["12345678"] : [] }),
      verifyCvr: async (c) => c.name.startsWith("Lukket") ? { verdict: "rejected", reason: "inactive" }
        : c.name.startsWith("Beskyttet") ? { verdict: "rejected", reason: "advertising_protected" } : { verdict: "verified", cvr: "12345678" },
      newsFor: async (name) => name.startsWith("Tømrer Hansen") ? [{ title: "Tømrer Hansen åbner afdeling i Skejby", url: "https://www.jp.dk/a/1", age: "3 dage", source: "jp.dk", description: "" }] : [],
    });
    const byName = Object.fromEntries(mem.stored.map((x) => [x.c.name, x]));
    expect(byName["Tømrer Hansen"].qualified).toBe(true);
    expect(byName["Tømrer Hansen"].c.signals.map((s) => s.kind)).toEqual(expect.arrayContaining(["web_mention", "site_contact", "register_verified", "news"]));
    expect(byName["Lukket Tømrer"].qualified).toBe(false);
    expect(byName["Beskyttet Tømrer"].qualified).toBe(false);
    expect(saved.enrichment).toMatchObject({ cvrVerified: 1, cvrRejected: 2, news: 1 });
    expect(reserved.filter((k) => k.startsWith("firecrawl:"))).toHaveLength(3);
  });

  it("keeps a candidate unconfirmed, not verified, when the register cannot answer", async () => {
    const fetcher = braveFetcher({ "tømrer Aarhus#0": [{ title: "Tømrer Jensen", url: "https://tomrerjensen.dk/", description: "Tømrer Aarhus" }] }, []);
    const mem = memoryStore();
    await runResearchStep(mission(), { ...facts, regions: ["Aarhus"] }, {
      braveKey: "k", fetcher, store: mem.store, saveState: async () => {}, reserveBudget: async () => true, verifyCvr: async () => null,
    });
    expect(mem.stored[0].c.signals.some((s) => s.kind === "register_verified")).toBe(false);
  });

  it("does not pay for enrichment when the budget says no", async () => {
    const fetcher = braveFetcher({ "tømrer Aarhus#0": [{ title: "Tømrer Jensen", url: "https://tomrerjensen.dk/", description: "Tømrer Aarhus" }] }, []);
    let read = 0;
    let saved: ResearchState = {};
    await runResearchStep(mission(), { ...facts, regions: ["Aarhus"] }, {
      braveKey: "k", fetcher, store: memoryStore().store, saveState: async (st) => { saved = st; },
      reserveBudget: async (_a, key) => key.startsWith("brave:"), readSite: async (url) => { read++; return { url, phones: [], emails: [], siteCvrs: [] }; },
      newsFor: async () => { read++; return []; },
    });
    expect(read).toBe(0);
    expect(saved.enrichment?.skipped).toMatchObject({ budget_firecrawl: 1, budget_news: 1 });
  });
});
