import { describe, expect, it } from "vitest";
import { evidenceFromAttribution, validateOutreach, writeOutreach, type OutreachInput } from "../../supabase/functions/_shared/journey/outreachWriter";
import { decideQualification, qualifierInputFor, validateQualification } from "../../supabase/functions/_shared/leadQualifier";
import { qualify, type ResearchCandidate } from "../../supabase/functions/_shared/researchSources";

const input: OutreachInput = {
  company: { name: "Lagerly", industry: "Software" },
  knowledge: [{ id: "fact:trial", text: "trial: 14 dages gratis prøve uden kreditkort.", source: "owner" }],
  offer: { id: "o1", name: "Lagerly Pro", description: "Lagerstyring med app", targetCustomers: "Webshops" },
  lead: { company: "Grej & Gear ApS", contactName: "Anne Holm", evidence: [{ id: "ev:1", kind: "news", text: "Grej & Gear fordobler lageret efter vækst", url: "https://example.dk/n", observedAt: "2027-02-01" }] },
  playbook: { tone: "venlig" }, now: "2027-02-08T09:00:00Z",
};
const good = { subject: "Jeres større lager", body: "Jeg så, at Grej & Gear fordobler lageret efter vækst. Når lageret vokser, bliver pluk og optælling hurtigt tungt i regneark. Lagerly Pro samler lager og pluk i én app. Er det relevant at tage en kort snak om, hvordan I gør i dag?", cited_knowledge: [], cited_evidence: ["ev:1"], uncertainty: "low" };

describe("outreach writer", () => {
  it("accepts a grounded, personal draft and adds greeting and signature", async () => {
    expect(validateOutreach(good, input).ok).toBe(true);
    const r = await writeOutreach({ id: "m", write: async () => ({ draft: good }) }, input);
    expect(r.kind).toBe("model");
    if (r.kind === "model") { expect(r.body.startsWith("Hej Anne")).toBe(true); expect(r.body.endsWith("Lagerly")).toBe(true); }
  });
  it("rejects invented prices, unknown evidence, false familiarity and unsure fit", () => {
    const bad = (patch: object) => validateOutreach({ ...good, ...patch }, input);
    expect(bad({ body: `${good.body} Det koster kun 299 kr om måneden.` }).ok).toBe(false);
    expect(bad({ cited_evidence: ["ev:9"] }).ok).toBe(false);
    expect(bad({ body: `Tak for sidst. ${good.body}` }).ok).toBe(false);
    expect(bad({ uncertainty: "high" }).ok).toBe(false);
    expect(bad({ body: `${good.body} Vi har 14 dages gratis prøve.`, cited_knowledge: ["fact:trial"] }).ok).toBe(true);
  });
  it("falls back to the template without a model or on a bad draft", async () => {
    expect((await writeOutreach(null, input)).kind).toBe("fallback");
    const r = await writeOutreach({ id: "m", write: async () => ({ draft: { ...good, body: "Som aftalt..." } }) }, input);
    expect(r.kind).toBe("fallback");
  });
  it("reads lead evidence from research attribution", () => {
    const ev = evidenceFromAttribution({ evidence: [{ kind: "public_tender", evidence: { text: "Udbud", url: "https://ted.europa.eu/x", observedAt: "2027-01-01" } }] });
    expect(ev).toEqual([{ id: "ev:1", kind: "public_tender", text: "Udbud", url: "https://ted.europa.eu/x", observedAt: "2027-01-01" }]);
  });
});

const cand: ResearchCandidate = { source: "brave", sourceRef: "x", name: "Viborg Forsyning", website: "https://vf.example.dk", country: "DK",
  signals: [{ kind: "public_tender", evidence: { url: "https://ted.europa.eu/1", text: "Udbud: NIS2-rådgivning for forsyning", observedAt: "2027-01-01" } }] };
const icp = { includeTerms: ["forsyning"], excludeTerms: ["under 10 ansatte"], country: "DK" };
const base = { company: { name: "Fjord", industry: null }, facts: [{ id: "fact:seg", text: "Forsyningsselskaber" }], segments: ["forsyningsselskaber"], exclusions: ["under 10 ansatte"] };

describe("lead qualifier", () => {
  const qi = qualifierInputFor(cand, base);
  const rule = qualify(cand, icp);
  it("keeps a grounded model judgement", async () => {
    const r = await decideQualification({ id: "m", judge: async () => ({ result: { verdict: "qualified", score: 82, reasons: [{ text: "Aktivt udbud", evidence_ids: ["ev:1"], fact_ids: ["fact:seg"] }] } }) }, qi, rule);
    expect(r.audit.source).toBe("model");
    expect(r.result.qualified).toBe(true);
  });
  it("refuses qualification without grounded reasons or with unknown ids", () => {
    expect(validateQualification({ verdict: "qualified", score: 90, reasons: [{ text: "gut", evidence_ids: [], fact_ids: [] }] }, qi, rule).ok).toBe(false);
    expect(validateQualification({ verdict: "qualified", score: 90, reasons: [{ text: "x", evidence_ids: ["ev:7"], fact_ids: ["fact:seg"] }] }, qi, rule).ok).toBe(false);
  });
  it("an unsure model never yields a qualified lead, and rules overrule the model", () => {
    const u = validateQualification({ verdict: "unsure", score: 70, reasons: [], missing: ["antal ansatte"] }, qi, rule);
    expect(u.ok && u.value.qualified).toBe(false);
    const excluded = { ...rule, reasons: ["excluded:under 10 ansatte"], qualified: false };
    const o = validateQualification({ verdict: "qualified", score: 90, reasons: [{ text: "x", evidence_ids: ["ev:1"], fact_ids: ["fact:seg"] }] }, qi, excluded);
    expect(o.ok && o.value.qualified).toBe(false);
  });
  it("keeps the rule result without a model or on a model error", async () => {
    expect((await decideQualification(null, qi, rule)).result).toBe(rule);
    expect((await decideQualification({ id: "m", judge: async () => { throw new Error("down"); } }, qi, rule)).audit.reason).toMatch(/model_error/);
  });
});
