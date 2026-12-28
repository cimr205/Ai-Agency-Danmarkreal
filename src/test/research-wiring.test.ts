// Proves the mission runner calls every research source it is configured for
// (TED, Brave web, CVR register, Firecrawl, Brave News) and the lead
// qualifier, through the same code path the edge function and worker use.
// Fake HTTP and database: wiring, not the live APIs.
import { describe, expect, it } from "vitest";
import { runMissionResearch } from "../../supabase/functions/_shared/missionResearchRunner";

function fakeDb(memory: Array<{ memory_key: string; value: unknown }>) {
  const rpcs: string[] = [];
  const stored: Array<{ qualified: boolean; reasons: string[] }> = [];
  const chain = (rows: unknown) => { const b: Record<string, unknown> = {}; for (const k of ["select", "eq", "in", "limit", "order"]) b[k] = () => b;
    b.maybeSingle = async () => ({ data: Array.isArray(rows) ? rows[0] ?? null : rows }); b.then = (r: (x: unknown) => unknown) => r({ data: rows }); return b; };
  return {
    rpcs, stored,
    from: (t: string) => chain(t === "ai_company_memory" ? memory.map((m) => ({ ...m, valid_until: null })) : t === "companies" ? { name: "Fjord", industry: "Rådgivning" } : []),
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push(name);
      if (name === "reserve_mission_budget") return { data: true, error: null };
      if (name === "store_research_candidate") { stored.push({ qualified: args._qualified as boolean, reasons: args._reasons as string[] }); return { data: { outcome: args._qualified ? "lead_created" : "not_qualified", progress: stored.filter((s) => s.qualified).length, status: "active" }, error: null }; }
      return { data: null, error: null };
    },
  };
}

describe("mission research wiring", () => {
  it("uses TED, Brave web, CVR, Firecrawl, Brave News and the qualifier agent", async () => {
    const hosts: string[] = [];
    const fetcher = async (url: string) => {
      const u = new URL(url);
      hosts.push(`${u.host}${u.pathname}`);
      if (u.host === "api.ted.europa.eu") return new Response(JSON.stringify({ notices: [], totalNoticeCount: 0 }));
      if (u.pathname.endsWith("/web/search")) return new Response(JSON.stringify({ query: { more_results_available: false }, web: { results: [{ title: "Viborg Forsyning A/S", url: "https://viborgforsyning.example.dk/", description: "Forsyning i Viborg søger rådgivning" }] } }));
      if (u.pathname.endsWith("/news/search")) return new Response(JSON.stringify({ results: [{ title: "Viborg Forsyning investerer i sikkerhed", url: "https://www.example.dk/n/1", age: "2 dage" }] }));
      if (u.host === "api.firecrawl.dev") return new Response(JSON.stringify({ success: true, data: { markdown: "Viborg Forsyning A/S · CVR 12345678 · tlf 86 12 34 56" } }));
      if (u.host === "app.cvrbase.dk") return new Response(JSON.stringify([]));
      return new Response("{}", { status: 404 });
    };
    const db = fakeDb([
      { memory_key: "profile.target_industries", value: "forsyning" }, { memory_key: "profile.target_regions", value: "Viborg" },
      { memory_key: "research.cpv_codes", value: "79411000" }, { memory_key: "profile.exclusions", value: "under 10 ansatte" },
    ]);
    const env = { BRAVE_SEARCH_API_KEY: "b", FIRECRAWL_API_KEY: "f", CVRBASE_API_KEY: "c" } as Record<string, string>;
    let judged = 0;
    const r = await runMissionResearch(db, { id: "m1", company_id: "c1", goal_type: "qualified_leads", status: "active", target_value: 5, progress_value: 0, research_state: null }, {
      env: (k) => env[k], fetcher: fetcher as typeof fetch,
      lookup: { fetch: fetcher as typeof fetch, env: (k) => env[k], cache: { get: async () => null, set: async () => {} } },
      qualifier: { id: "q", judge: async (i) => { judged++; return { result: { verdict: "qualified", score: 80, reasons: [{ text: "forsyning i Viborg", evidence_ids: [i.candidate.evidence[0].id], fact_ids: ["fact:profile.target_industries"] }] } }; } },
    });
    expect(r.kind).not.toBe("blocked");
    expect(hosts).toEqual(expect.arrayContaining(["api.ted.europa.eu/v3/notices/search", "api.search.brave.com/res/v1/web/search", "api.firecrawl.dev/v2/scrape", "api.search.brave.com/res/v1/news/search"]));
    expect(hosts.some((h) => h.startsWith("app.cvrbase.dk"))).toBe(true);
    expect(judged).toBe(1);
    expect(db.stored[0].reasons).toEqual(expect.arrayContaining(["model_qualified"]));
  });
});
