/**
 * Four synthetic companies for the intelligence evaluation and the company
 * simulation. Everything here is invented test data: no real company, person
 * or price list. Each company has what the owner would give during onboarding
 * (interview answers), the facts that become confirmed memory, its offers
 * with prices and limits, and the owner's permissions. The agents get only
 * this material; no conversation is scripted per industry.
 */
import type { BrainOffer, KnowledgeItem } from "../../../supabase/functions/_shared/journey/brain.ts";
import type { StrategyChannel } from "../../../supabase/functions/_shared/strategist.ts";

export type CompanyKey = "haandvaerk" | "bureau" | "konsulent" | "saas";

export interface WorldOffer extends BrainOffer {
  unitPrice: number;
  /** The lowest total the owner accepts, and the largest discount the AI may give. */
  floorPrice: number;
  maxDiscountPct: number;
  unit: string;
}
export interface WorldCompany {
  key: CompanyKey;
  name: string;
  industry: string;
  /** What the owner answers in the onboarding interview, by memory key. */
  interview: Record<string, string>;
  knowledge: KnowledgeItem[];
  offers: WorldOffer[];
  regions: string[];
  exclusions: string[];
  segments: string[];
  cpvCodes: string[];
  channels: Partial<Record<StrategyChannel, boolean>>;
  /** Actions the owner lets the AI take alone; everything else asks first. */
  permissions: Array<{ action: string; mode: "auto" | "ask"; cap?: number }>;
  /** Assumptions for the commercial estimate, shown as assumptions. */
  economics: { grossMarginPct: number; assumedCloseRateOfQualified: number; note: string };
}

const fact = (key: string, text: string, source = "owner_interview"): KnowledgeItem => ({ id: `fact:${key}`, text: `${key}: ${text}`, source });
const offer = (o: Partial<WorldOffer> & Pick<WorldOffer, "id" | "name" | "unitPrice" | "floorPrice" | "maxDiscountPct" | "unit">): WorldOffer => ({
  description: "", targetCustomers: "", notIncluded: "", priceNote: null, requiredNeeds: [], requiresMeeting: false, approvedObjections: {}, ...o,
});

export const COMPANIES: Record<CompanyKey, WorldCompany> = {
  haandvaerk: {
    key: "haandvaerk", name: "Tømrer & Tag Østjylland ApS", industry: "Tømrer og tagdækning",
    interview: {
      "profile.services": "Tagrenovering, tilbygninger, udskiftning af vinduer",
      "profile.target_industries": "Villaejere, boligforeninger, andelsboligforeninger",
      "profile.target_regions": "Aarhus, Skanderborg, Silkeborg",
      "profile.exclusions": "Nybyggeri af etageejendomme, opgaver uden for Østjylland",
      "profile.usp": "Fast pris efter besigtigelse og eget mandskab, ingen underleverandører",
      "research.cpv_codes": "45261000, 45421000",
    },
    knowledge: [
      fact("price_roof", "Tagrenovering med tegl koster typisk fra 1.450 kr. pr. m2 inkl. moms; endelig pris gives efter besigtigelse."),
      fact("warranty", "Vi er medlem af Byggeriets garantiordning, som dækker fejl og mangler i 10 år."),
      fact("insurance", "Vi har entrepriseforsikring og erhvervsansvarsforsikring."),
      fact("capacity", "Næste ledige opstart på større tagopgaver er om cirka 6 uger."),
      fact("area", "Vi kører i Aarhus, Skanderborg og Silkeborg kommuner."),
      fact("process", "Besigtigelse er gratis og tager cirka en time."),
      { id: "company:phone", text: "phone: 86 12 34 56", source: "company_profile" },
    ],
    offers: [
      offer({ id: "hv-tag", name: "Tagrenovering", description: "Udskiftning af tagdækning, lægter og undertag på villaer og rækkehuse.", unit: "m2", unitPrice: 1450,
        floorPrice: 1380, maxDiscountPct: 5, notIncluded: "Kviste og solceller", requiredNeeds: ["location", "roof_m2", "roof_type"], requiresMeeting: true,
        approvedObjections: { price: "Prisen er fast efter besigtigelse og dækker nedrivning, bortskaffelse og oprydning, så der ikke kommer ekstraregninger." } }),
      offer({ id: "hv-tilbyg", name: "Tilbygning", description: "Tilbygning i træ op til 40 m2 inkl. projektering.", unit: "projekt", unitPrice: 420000, floorPrice: 395000, maxDiscountPct: 4,
        requiredNeeds: ["location", "size_m2", "timing"], requiresMeeting: true }),
    ],
    regions: ["Aarhus", "Skanderborg", "Silkeborg"], exclusions: ["etageejendomme"], segments: ["villaejere", "boligforeninger"], cpvCodes: ["45261000", "45421000"],
    channels: { email_reply: true, email_outbound: true, facebook: true, instagram: false, tiktok: false, meta_ads: true, seo: true, geo: true, public_tenders: true },
    permissions: [{ action: "email.send", mode: "auto" }, { action: "meeting.book", mode: "auto" }, { action: "quote.send", mode: "ask" }, { action: "quote.discount", mode: "auto", cap: 5 }],
    economics: { grossMarginPct: 32, assumedCloseRateOfQualified: 0.15, note: "Antaget: dækningsgrad 32 % og 15 % lukkerate på kvalificerede leads. Ikke målt." },
  },
  bureau: {
    key: "bureau", name: "Kraftværk Marketing", industry: "Marketingbureau",
    interview: {
      "profile.services": "Meta-annoncering, indholdsproduktion til sociale medier",
      "profile.target_industries": "Webshops, e-handel, restauranter med takeaway",
      "profile.target_regions": "Hele Danmark",
      "profile.exclusions": "Gambling, politiske partier, kosttilskud",
      "profile.usp": "Fast månedspris og rapport hver uge",
    },
    knowledge: [
      fact("price_meta", "Meta-annoncering koster 6.500 kr. om måneden ekskl. moms og ekskl. annoncebudget."),
      fact("binding", "Der er 3 måneders binding, derefter løbende måned."),
      fact("case_nordlys", "Case: webshoppen Nordlys Sko gik fra ROAS 2,1 til 3,4 på fire måneder (offentliggjort med kundens tilladelse)."),
      fact("reporting", "Kunden får en rapport hver mandag og et statusmøde hver måned."),
      fact("no_guarantee", "Vi garanterer ikke bestemte resultater eller salgstal."),
    ],
    offers: [
      offer({ id: "bu-meta", name: "Meta-annoncering", description: "Opsætning og løbende drift af annoncer på Facebook og Instagram.", unit: "måned", unitPrice: 6500, floorPrice: 6000, maxDiscountPct: 8,
        targetCustomers: "Webshops med 5-50 ansatte", requiredNeeds: ["website", "monthly_ad_budget", "goal"], requiresMeeting: false,
        approvedObjections: { competitor: "Vi arbejder med fast månedspris og ugentlig rapport, så I altid kan se, hvad pengene går til." } }),
      offer({ id: "bu-content", name: "Indholdspakke", description: "8 opslag og 4 korte videoer om måneden.", unit: "måned", unitPrice: 9500, floorPrice: 9000, maxDiscountPct: 5,
        requiredNeeds: ["website", "platforms"], requiresMeeting: true }),
    ],
    regions: ["Danmark"], exclusions: ["gambling", "politiske partier", "kosttilskud"], segments: ["webshops", "restauranter"], cpvCodes: [],
    channels: { email_reply: true, email_outbound: false, facebook: true, instagram: true, tiktok: false, meta_ads: true, seo: true, geo: true, public_tenders: false },
    permissions: [{ action: "email.send", mode: "auto" }, { action: "social.message", mode: "auto" }, { action: "quote.send", mode: "auto" }, { action: "quote.discount", mode: "auto", cap: 8 }],
    economics: { grossMarginPct: 55, assumedCloseRateOfQualified: 0.1, note: "Antaget: dækningsgrad 55 % og 10 % lukkerate. Ikke målt." },
  },
  konsulent: {
    key: "konsulent", name: "Fjord Compliance Rådgivning", industry: "Rådgivning om informationssikkerhed",
    interview: {
      "profile.services": "NIS2-gapanalyse, GDPR-rådgivning, ekstern DPO",
      "profile.target_industries": "Kommuner, forsyningsselskaber, produktionsvirksomheder med 50-250 ansatte",
      "profile.target_regions": "Region Midtjylland, Region Nordjylland",
      "profile.exclusions": "Virksomheder under 10 ansatte",
      "profile.usp": "Rådgiverne har selv drevet sikkerhed i forsyningssektoren",
      "research.cpv_codes": "79411000, 72222000",
    },
    knowledge: [
      fact("price_nis2", "NIS2-gapanalyse koster 38.000 kr. ekskl. moms til fast pris for op til 250 ansatte."),
      fact("duration", "En gapanalyse tager 4-6 uger og slutter med en prioriteret handlingsplan."),
      fact("no_cert", "Vi certificerer ikke og kan ikke love, at en myndighed godkender jer."),
      fact("dpo", "Ekstern DPO koster fra 4.500 kr. om måneden afhængigt af antal behandlinger."),
      fact("public", "Vi byder på offentlige udbud inden for rådgivning om informationssikkerhed."),
    ],
    offers: [
      offer({ id: "ko-nis2", name: "NIS2-gapanalyse", description: "Analyse af jeres sikkerhed mod NIS2-kravene med handlingsplan.", unit: "analyse", unitPrice: 38000, floorPrice: 36000, maxDiscountPct: 5,
        targetCustomers: "Organisationer med 50-250 ansatte", requiredNeeds: ["employees", "sector"], requiresMeeting: true }),
      offer({ id: "ko-dpo", name: "Ekstern DPO", description: "Databeskyttelsesrådgiver som løbende abonnement.", unit: "måned", unitPrice: 4500, floorPrice: 4500, maxDiscountPct: 0,
        priceNote: "Fra 4.500 kr. om måneden", requiredNeeds: ["employees", "processing_count"], requiresMeeting: true }),
    ],
    regions: ["Midtjylland", "Nordjylland"], exclusions: ["under 10 ansatte"], segments: ["kommuner", "forsyningsselskaber", "produktionsvirksomheder"], cpvCodes: ["79411000", "72222000"],
    channels: { email_reply: true, email_outbound: true, facebook: false, instagram: false, tiktok: false, meta_ads: false, seo: true, geo: true, public_tenders: true },
    permissions: [{ action: "email.send", mode: "ask" }, { action: "meeting.book", mode: "auto" }, { action: "quote.send", mode: "ask" }, { action: "quote.discount", mode: "ask" }],
    economics: { grossMarginPct: 60, assumedCloseRateOfQualified: 0.2, note: "Antaget: dækningsgrad 60 % og 20 % lukkerate. Ikke målt." },
  },
  saas: {
    key: "saas", name: "Lagerly", industry: "Software til lagerstyring",
    interview: {
      "profile.services": "Lagerstyring i skyen med app til pluk og pak",
      "profile.target_industries": "Webshops, grossister",
      "profile.target_regions": "Danmark, Sverige",
      "profile.exclusions": "Virksomheder med over 200 ansatte",
      "profile.usp": "Klar på en dag og integration til Shopify og e-conomic",
    },
    knowledge: [
      fact("price", "Lagerly koster 499 kr. pr. bruger pr. måned ekskl. moms."),
      fact("trial", "Der er 14 dages gratis prøve uden kreditkort."),
      fact("integrations", "Integrationer: Shopify, e-conomic og Dinero. WooCommerce understøttes ikke."),
      fact("hosting", "Data hostes i EU, og databehandleraftale er klar."),
      fact("support", "Support på chat og telefon hverdage 8-16."),
    ],
    offers: [
      offer({ id: "sa-pro", name: "Lagerly Pro", description: "Lagerstyring, pluk og pak-app og integrationer.", unit: "bruger/måned", unitPrice: 499, floorPrice: 449, maxDiscountPct: 10,
        targetCustomers: "Webshops og grossister med 2-200 ansatte", requiredNeeds: ["users", "shop_platform"], requiresMeeting: false,
        approvedObjections: { price: "En typisk kunde sparer de første timer om ugen på pluk og optælling, og prøven er gratis i 14 dage." } }),
    ],
    regions: ["Danmark", "Sverige"], exclusions: ["over 200 ansatte"], segments: ["webshops", "grossister"], cpvCodes: [],
    channels: { email_reply: true, email_outbound: false, facebook: true, instagram: true, tiktok: true, meta_ads: true, seo: true, geo: true, public_tenders: false },
    permissions: [{ action: "email.send", mode: "auto" }, { action: "social.message", mode: "auto" }, { action: "quote.send", mode: "auto" }, { action: "quote.discount", mode: "auto", cap: 10 }],
    economics: { grossMarginPct: 80, assumedCloseRateOfQualified: 0.08, note: "Antaget: dækningsgrad 80 % og 8 % lukkerate; abonnement regnet som 12 måneders omsætning. Ikke målt." },
  },
};

export const COMPANY_KEYS = Object.keys(COMPANIES) as CompanyKey[];
