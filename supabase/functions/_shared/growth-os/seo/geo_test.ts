import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { geoReadiness } from "./geo.ts";

const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const long = "Vi renoverer badeværelser i Aarhus og omegn. ".repeat(30);
const facts = { name: "Tag & Bad ApS", phone: "+45 12 34 56 78", services: ["badeværelse"], areas: ["Aarhus"] };

Deno.test("geo: complete and consistent site scores high", () => {
  const html = `<html>${ld({ "@type": "LocalBusiness", name: "Tag & Bad ApS", telephone: "12345678" })}<h2>Hvad koster et nyt badeværelse?</h2><p>${long} Ring 12 34 56 78</p></html>`;
  const r = geoReadiness([{ url: "https://x.dk", html }], facts);
  assertEquals(r.findings.map((f) => f.check), []);
  assertEquals(r.score, 100);
});

Deno.test("geo: missing schema and wrong phone are high findings", () => {
  const r1 = geoReadiness([{ url: "https://x.dk", html: `<p>${long}</p>` }], facts);
  assert(r1.findings.some((f) => f.check === "organization_schema" && f.severity === "high"));
  const r2 = geoReadiness([{ url: "https://x.dk", html: `${ld({ "@type": "Organization", name: "Tag & Bad ApS", telephone: "87654321" })}<p>${long}</p>` }], facts);
  assert(r2.findings.some((f) => f.check === "phone_mismatch"));
});

Deno.test("geo: a confirmed service without a page is reported, nothing is invented", () => {
  const r = geoReadiness([{ url: "https://x.dk", html: `${ld({ "@type": "LocalBusiness", name: "Tag & Bad ApS" })}<p>${"Vi lægger tage. ".repeat(40)}</p>` }], facts);
  assert(r.findings.some((f) => f.check === "service_missing"));
  assertEquals(r.measured, "readiness");
});
