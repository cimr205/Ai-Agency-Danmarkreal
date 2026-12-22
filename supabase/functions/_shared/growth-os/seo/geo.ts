// GEO readiness: is the business easy to understand and quote correctly for
// generative search? Pure checks on fetched public HTML plus the business's
// confirmed facts. It measures readiness only; it never claims a mention,
// citation, ranking or indexing, which must be observed separately.
export type GeoSeverity = "high" | "medium" | "low";
export interface GeoFinding { severity: GeoSeverity; check: string; detail: string; fix: string }
export interface ConfirmedFacts { name?: string; phone?: string; email?: string; address?: string; services?: string[]; areas?: string[] }
export interface GeoPage { url: string; html: string }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const digits = (s: string) => s.replace(/\D/g, "");

function jsonLd(html: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const v = JSON.parse(m[1]);
      const items = Array.isArray(v) ? v : Array.isArray(v?.["@graph"]) ? v["@graph"] : [v];
      for (const i of items) if (i && typeof i === "object") out.push(i);
    } catch { /* invalid JSON-LD is reported below */ }
  }
  return out;
}

function text(html: string): string {
  return norm(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " "));
}

export function geoReadiness(pages: GeoPage[], facts: ConfirmedFacts) {
  const findings: GeoFinding[] = [];
  const all = pages.map((p) => ({ ...p, ld: jsonLd(p.html), text: text(p.html) }));
  const types = new Set(all.flatMap((p) => p.ld.map((i) => String(i["@type"] ?? ""))));
  const org = all.flatMap((p) => p.ld).find((i) => /Organization|LocalBusiness|HomeAndConstructionBusiness|ProfessionalService/.test(String(i["@type"] ?? "")));

  if (!org) {
    findings.push({ severity: "high", check: "organization_schema", detail: "No Organization/LocalBusiness structured data found.",
      fix: "Add Organization or LocalBusiness JSON-LD with the confirmed name, address, phone and service area." });
  } else {
    if (facts.name && org.name && norm(String(org.name)) !== norm(facts.name)) {
      findings.push({ severity: "high", check: "name_mismatch", detail: `Structured data name "${org.name}" differs from the confirmed name.`, fix: "Use the confirmed company name everywhere." });
    }
    const tel = String(org.telephone ?? "");
    if (facts.phone && tel && digits(tel).slice(-8) !== digits(facts.phone).slice(-8)) {
      findings.push({ severity: "high", check: "phone_mismatch", detail: "Structured data phone differs from the confirmed phone.", fix: "Correct the phone number in JSON-LD." });
    }
  }
  if (all.some((p) => /application\/ld\+json/i.test(p.html)) && all.every((p) => p.ld.length === 0)) {
    findings.push({ severity: "medium", check: "invalid_schema", detail: "JSON-LD is present but cannot be parsed.", fix: "Fix the JSON syntax of the structured data." });
  }
  // The same contact data everywhere it appears (consistency is what lets a model quote it).
  if (facts.phone) {
    const shown = all.filter((p) => digits(p.text).includes(digits(facts.phone!).slice(-8))).length;
    if (shown === 0) findings.push({ severity: "medium", check: "phone_not_visible", detail: "The confirmed phone number is not visible on the audited pages.", fix: "Show the phone number in the footer or on the contact page." });
  }
  for (const service of facts.services ?? []) {
    if (!all.some((p) => p.text.includes(norm(service)))) {
      findings.push({ severity: "medium", check: "service_missing", detail: `No page explains the confirmed service "${service}".`, fix: `Write a factual page about ${service}: scope, area, process, price basis and a clear CTA.` });
    }
  }
  for (const area of facts.areas ?? []) {
    if (!all.some((p) => p.text.includes(norm(area)))) {
      findings.push({ severity: "low", check: "area_missing", detail: `The service area "${area}" is not mentioned.`, fix: `Mention ${area} where it is true, for example on the service pages.` });
    }
  }
  if (!types.has("FAQPage") && !all.some((p) => /<h[23][^>]*>[^<]{8,}\?<\/h[23]>/i.test(p.html))) {
    findings.push({ severity: "low", check: "no_questions", detail: "No page answers customer questions in question-and-answer form.", fix: "Answer real customer questions (from inbound and sales calls) on the relevant pages." });
  }
  const thin = all.filter((p) => p.text.split(" ").length < 150).map((p) => p.url);
  if (thin.length) findings.push({ severity: "low", check: "thin_pages", detail: `${thin.length} page(s) have under 150 words.`, fix: "Add concrete, checked facts; do not pad with generic text." });

  const weights = { high: 25, medium: 10, low: 4 };
  const score = Math.max(0, 100 - findings.reduce((s, f) => s + weights[f.severity], 0));
  return { score, findings, measured: "readiness", note: "Readiness only. Mentions and citations in AI answers are observed separately and are not guaranteed." };
}
