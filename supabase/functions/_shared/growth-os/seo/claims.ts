// Product claims the facts don't back. The SEO models invent things like
// "the platform is fully GDPR compliant" or "data is stored on EU servers";
// answer engines (ChatGPT, Perplexity, Google AI) then repeat them as fact
// about the company. Those claims are legal/security promises, so a draft that
// makes one about the product never goes live by itself.
//
// Only sentences about the product count: advice like "make sure your CRM is
// GDPR compliant" is fine. A sentence is about the product when it names it
// ("AI Agency Danmark", "the platform", "our ...", "we ...") or is an FAQ
// answer ("Yes, ..."), which always answers about the product.
//
// Pure TS without imports: ~/seo-autopilot keeps a copy (src/claims.ts) to
// catch these before handing a draft in.

const ABOUT_PRODUCT = new RegExp(
  [
    "ai agency danmark",
    "\\bplatformen(?:s)?\\b", "\\bthe platform\\b", "\\bdie plattform\\b", "\\bunsere[rnms]?\\b",
    "\\bvores\\b", "\\bvi (?:tilbyder|har|sikrer|gemmer|opbevarer|garanterer|bruger|overholder)\\b",
    "\\bour\\b", "\\bwe (?:offer|have|store|host|guarantee|ensure|use|comply)\\b",
    "\\bwir (?:bieten|haben|speichern|garantieren|sorgen|nutzen)\\b",
  ].join("|"),
  "i",
);
const FAQ_ANSWER = /^(?:ja|nej|yes|no|nein|jo)\b[,.!]/i;

const CLAIMS: [RegExp, string][] = [
  [/\b(?:gdpr|dsgvo)\b|\bcompliant\b|\bkonform\b|databeskyttelsesforordning/i, "GDPR/compliance"],
  [/\biso[\s-]?\d{4,5}\b|\bsoc[\s-]?2\b|\bisae[\s-]?\d{4}\b|certificer|certified|certification|zertifizi/i, "certificering"],
  [/(?:\beu\b|europæisk|europ[ea]|dansk|danish|denmark|danmark|deutschland|deutsch|german)[^.\n]{0,40}(?:server|datacent|data cent|rechenzent|hosting|hosted|hostet|gemt|stored|gespeichert|datalagring|opbevar)|(?:server|datacent|rechenzent|datalagring|hosting|hosted|hostet|gespeichert|stored|opbevar)[^.\n]{0,40}(?:\beu\b|europa|europe|danmark|denmark|deutschland)/i, "hvor data ligger"],
  [/krypter|encrypt|\baes[\s-]?\d{3}\b|verschlüssel|to-faktor|two-factor|2fa\b|zwei-faktor|sikkerhedskopi|backup/i, "sikkerhed"],
  [/\b\d{2}[.,]\d+\s*%|oppetid|\buptime\b|verfügbarkeit|\bsla\b/i, "oppetid/SLA"],
  [/24\/7|døgnet rundt|around the clock|rund um die uhr/i, "support"],
  [/pengene tilbage|money[- ]back|geld[- ]zurück|\brabat|\bdiscount|\brabatt/i, "rabat/garanti"],
];

/** First unsupported product claim as "kind: sentence", or null. */
export function unsupportedClaim(body: string): string | null {
  const text = body.replace(/[#>*_`|]+/g, " ");
  for (const raw of text.split(/(?<=[.!?])\s+|\n+/)) {
    const s = raw.replace(/\s+/g, " ").trim();
    // A question claims nothing; its answer is checked as the next sentence.
    if (!s || s.endsWith("?") || !(ABOUT_PRODUCT.test(s) || FAQ_ANSWER.test(s))) continue;
    for (const [re, kind] of CLAIMS) {
      if (re.test(s)) return `${kind}: "${s.slice(0, 140)}"`;
    }
  }
  return null;
}
