// MOCK TESTED: these tests use recorded-shape fake responses. They prove the
// contract and error handling, not that the live APIs answer.
import { describe, expect, it } from "vitest";
import {
  dedupeCandidates, firecrawlSite, isCompanySite, qualify, searchBrave, searchBraveNews, searchTed, siteFactsFrom, tedExpertQuery, type ResearchCandidate,
} from "../../supabase/functions/_shared/researchSources";

const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const NOW = new Date("2026-12-22T10:00:00Z");

describe("Brave adapter", () => {
  it("is not configured without a key and makes no request", async () => {
    let called = false;
    const r = await searchBrave({ q: "tømrer" }, undefined, async () => { called = true; return new Response(); });
    expect(r).toEqual({ ok: false, issue: "not_configured", requests: 0 });
    expect(called).toBe(false);
  });

  it("sends the key in the documented header and keeps one result per company site", async () => {
    let seen: { url: string; headers: Headers } | null = null;
    const fetcher = async (url: string, init?: RequestInit) => {
      seen = { url, headers: new Headers(init?.headers) };
      return json(200, {
        query: { original: "tømrer", more_results_available: true },
        web: { results: [
          { title: "Hansen Tømrer | Aarhus", url: "https://www.hansen-toemrer.dk/", description: "Tømrer i <strong>Aarhus</strong>" },
          { title: "Hansen Tømrer kontakt", url: "https://hansen-toemrer.dk/kontakt", description: "dup" },
          { title: "Krak", url: "https://www.krak.dk/tømrer", description: "directory" },
        ] },
      })();
    };
    const r = await searchBrave({ q: "tømrer aarhus" }, "k", fetcher, NOW);
    expect(seen!.headers.get("X-Subscription-Token")).toBe("k");
    expect(seen!.url).toContain("country=DK");
    expect(r.ok && r.candidates.map((c) => c.website)).toEqual(["https://hansen-toemrer.dk"]);
    expect(r.ok && r.candidates[0].signals[0].evidence.text).toBe("Tømrer i Aarhus");
    expect(r.ok && r.hasMore).toBe(true);
  });

  it("classifies documented error statuses", async () => {
    expect(await searchBrave({ q: "x" }, "k", json(422, {}))).toMatchObject({ ok: false, issue: "key_rejected" });
    expect(await searchBrave({ q: "x" }, "k", json(429, {}))).toMatchObject({ ok: false, issue: "rate_limited" });
    expect(await searchBrave({ q: "x" }, "k", json(500, {}))).toMatchObject({ ok: false, issue: "http_error" });
    expect(await searchBrave({ q: "x" }, "k", async () => new Response("not json"))).toMatchObject({ ok: false, issue: "invalid_response" });
    expect(await searchBrave({ q: "x" }, "k", async () => { throw new Error("abort"); })).toMatchObject({ ok: false, issue: "timeout" });
    expect(await searchBrave({ q: "x".repeat(601) }, "k", json(200, {}))).toMatchObject({ ok: false, issue: "invalid_request" });
  });

  it("treats a query without web hits as an empty answer", async () => {
    expect(await searchBrave({ q: "x" }, "k", json(200, { query: { original: "x" } }))).toEqual({ ok: true, candidates: [], requests: 1, hasMore: false });
  });
});

describe("TED adapter", () => {
  it("builds the expert query only from validated parts", () => {
    expect(tedExpertQuery({ buyerCountry: "dnk", cpvCodes: ["45000000", "bad) OR (1=1"], publishedSince: "20261101" }))
      .toBe("buyer-country=DNK AND publication-date>=20261101 AND classification-cpv IN (45000000) SORT BY publication-date DESC");
    expect(tedExpertQuery({ buyerCountry: "DNK OR x", publishedSince: "20261101" })).toBeNull();
    expect(tedExpertQuery({ publishedSince: "2026-11-01" })).toBeNull();
  });

  it("maps notices to buyers with a link to the notice as evidence", async () => {
    const r = await searchTed({ publishedSince: "20261101", limit: 1 }, json(200, {
      totalNoticeCount: 2,
      notices: [
        { "publication-number": "890146-2026", "notice-type": "can-standard", "buyer-name": { dan: ["HOFOR Vand København A/S"] }, "notice-title": { dan: ["Indkøb af entrepriseforsikring"] } },
        { "publication-number": "bad", "buyer-name": { dan: ["X"] } },
      ],
    }), NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]).toMatchObject({ name: "HOFOR Vand København A/S", sourceRef: "890146-2026", website: null });
    expect(r.candidates[0].signals[0]).toMatchObject({ kind: "tender_awarded", evidence: { url: "https://ted.europa.eu/da/notice/-/detail/890146-2026" } });
    expect(r.hasMore).toBe(true);
  });

  it("rejects a malformed answer", async () => {
    expect(await searchTed({ publishedSince: "20261101" }, json(200, { results: [] }))).toMatchObject({ ok: false, issue: "invalid_response" });
  });
});

const cand = (over: Partial<ResearchCandidate>): ResearchCandidate => ({
  source: "brave", sourceRef: "https://a.dk", name: "A", website: "https://a.dk", country: "DK",
  signals: [{ kind: "web_mention", evidence: { url: "https://a.dk", text: "", observedAt: NOW.toISOString() } }], ...over,
});

describe("qualification and dedupe", () => {
  const icp = { includeTerms: ["tømrer", "renovering"], excludeTerms: ["konkurs"], country: "DK" };

  it("qualifies only on matching evidence", () => {
    const ok = qualify(cand({ name: "Hansen Tømrer", signals: [{ kind: "web_mention", evidence: { url: "https://a.dk", text: "renovering af tage", observedAt: "" } }] }), icp);
    expect(ok.qualified).toBe(true);
    expect(ok.reasons).toEqual(expect.arrayContaining(["matches:tømrer", "matches:renovering"]));
    expect(qualify(cand({ name: "Bager Jensen" }), icp).qualified).toBe(false);
  });

  it("never qualifies without evidence or with an excluded term", () => {
    expect(qualify(cand({ name: "Tømrer", signals: [] }), icp).reasons).toEqual(["no_evidence"]);
    expect(qualify(cand({ name: "Tømrer under konkurs" }), icp).qualified).toBe(false);
  });

  it("merges the same company from two sources", () => {
    const merged = dedupeCandidates([
      cand({ name: "Hansen Tømrer ApS", website: null, sourceRef: "1" }),
      cand({ name: "Hansen Tømrer", website: null, sourceRef: "2", signals: [{ kind: "public_tender", evidence: { url: "https://ted.europa.eu/x", text: "", observedAt: "" } }] }),
      cand({ name: "Other", website: "https://www.other.dk" }),
      cand({ name: "Other Co", website: "https://other.dk/about" }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].signals).toHaveLength(2);
  });

  it("does not take directories or social networks for a company site", () => {
    expect(isCompanySite("https://www.facebook.com/hansen")).toBe(false);
    expect(isCompanySite("https://hansen.dk")).toBe(true);
  });
});

describe("news and own-site connectors", () => {
  const json = (b: unknown, status = 200) => async () => new Response(JSON.stringify(b), { status });
  it("keeps only news items that actually name the company", async () => {
    const r = await searchBraveNews("Tømrer Hansen", "k", json({ results: [
      { title: "Tømrer Hansen åbner i Skejby", url: "https://www.jp.dk/a/1", age: "2 dage", meta_url: { hostname: "jp.dk" }, description: "" },
      { title: "Boligmarkedet stiger", url: "https://www.dr.dk/b", description: "Intet om firmaet" },
      { title: "Tømrer Hansen", url: "http://insecure.example/x", description: "" },
    ] }));
    expect(r.ok && r.items.map((i) => i.url)).toEqual(["https://www.jp.dk/a/1"]);
  });
  it("maps provider failures to issues and needs a key", async () => {
    expect(await searchBraveNews("Firma", undefined)).toMatchObject({ ok: false, issue: "not_configured", requests: 0 });
    expect(await searchBraveNews("Firma", "k", json({}, 429))).toMatchObject({ ok: false, issue: "rate_limited" });
    expect(await firecrawlSite("https://firma.dk", "k", json({}, 402))).toMatchObject({ ok: false, issue: "no_credits" });
    expect(await firecrawlSite("https://firma.dk", undefined)).toMatchObject({ ok: false, issue: "not_configured" });
  });
  it("reads CVR, phone and own-domain e-mail from the company's site", async () => {
    const r = await firecrawlSite("https://www.firma.dk", "k", json({ data: { markdown: "Kontakt: info@firma.dk eller ring +45 86 12 34 56. CVR-nr.: 12 34 56 78. Partner: x@gmail.com" } }));
    expect(r.ok && r.facts).toMatchObject({ phones: ["86123456"], emails: ["info@firma.dk"], siteCvrs: ["12345678"] });
  });
  it("refuses directories and non-https URLs", async () => {
    expect(siteFactsFrom("", "https://firma.dk").phones).toEqual([]);
    expect(await firecrawlSite("http://firma.dk", "k")).toMatchObject({ ok: false, issue: "invalid_request" });
  });
});
