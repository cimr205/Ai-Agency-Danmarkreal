import { withSentry } from "../_shared/sentry.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { corsHeaders } from "../_shared/cors.ts";
import { describeOpenAIError, getCompanyAI } from "../_shared/aiConnection.ts";
import { fetchPublicPage } from "../_shared/growth-os/seo/onpage.ts";
import { extractPhoneNumbers, findEmails, findWebsiteCvrs, htmlToLines } from "../_shared/leadDiscovery.ts";
import { lookupCompanyByCvr } from "../_shared/companyLookup.ts";
import { companyLookupDeps } from "../_shared/companyLookupCache.ts";
import {
  type AnalysisPage,
  cleanPageText,
  MIN_PAGE_TEXT,
  icpFromProfile,
  normalizeWebsite,
  offersFromProfile,
  parseMapLinks,
  parseProfileAnswer,
  pickPages,
  PROFILE_SYSTEM_PROMPT,
  profileUserPrompt,
  type RegistryFacts,
  sanitizeProfile,
} from "../_shared/websiteAnalysis.ts";

/**
 * Website analysis for onboarding. POST { action }:
 * - "start" { website }: starts an analysis for the signed-in user (no company needed yet).
 * - "status" { id }: progress, and the profile when done.
 * - "apply" { id, profile? }: saves the (edited) profile to the user's new company:
 *   company details where empty, a default ICP if none, and services as draft offers.
 * POST /worker (service role only) does the work, one phase per request, so no
 * request runs into the 2 s CPU limit: discover → read (5 pages per request) → cvr → ai.
 */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FIRECRAWL_API_KEY = Deno.env.get("FIRECRAWL_API_KEY");

const PAGES_PER_RUN = 5;
const MAX_ANALYSES_PER_DAY = 5;
/** A running analysis with no progress for this long has stopped. */
const STUCK_MS = 3 * 60_000;
const AI_ATTEMPTS = 2;

// deno-lint-ignore no-explicit-any
type Db = SupabaseClient<any, any, any>;
type Phase = "discover" | "read" | "cvr" | "ai";

interface Row {
  id: string; user_id: string; company_id: string | null; website: string; status: string;
  progress: number; progress_label: string | null; pages: AnalysisPage[]; facts: Facts;
  profile: unknown; error_message: string | null; applied_at: string | null; created_at: string; updated_at: string;
}

interface Facts {
  emails?: string[]; phones?: string[]; cvrs?: string[];
  registry?: (RegistryFacts & { address?: string | null; zipcode?: string | null }) | null;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Keeps the isolate alive for work that goes on after the response. */
function inBackground(work: Promise<unknown>): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(work);
}

/** Starts the next phase in its own request and waits for its 202, so the hand-off can't be lost. */
async function startWorker(id: string, phase: Phase, offset = 0): Promise<boolean> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/website-analysis/worker`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY },
      body: JSON.stringify({ id, phase, offset }),
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel();
    if (res.status !== 202) console.error(`website-analysis: worker did not start (${res.status})`);
    return res.status === 202;
  } catch (e) {
    console.error("website-analysis: worker start failed:", e instanceof Error ? e.message : "unknown");
    return false;
  }
}

async function update(db: Db, id: string, fields: Partial<Row>) {
  await db.from("business_analyses").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id);
}

async function fail(db: Db, id: string, message: string) {
  await update(db, id, { status: "failed", error_message: message.slice(0, 500), progress_label: null });
}

/** Hands on to the next phase, or marks the analysis failed when that request can't start. */
async function next(db: Db, id: string, phase: Phase, offset = 0) {
  if (!(await startWorker(id, phase, offset))) await fail(db, id, "Analysen kunne ikke fortsætte. Prøv igen.");
}

// ── Phases ───────────────────────────────────────────────────────────────

async function firecrawl(path: string, body: unknown, timeoutMs: number): Promise<unknown | null> {
  if (!FIRECRAWL_API_KEY) return null;
  try {
    const res = await fetch(`https://api.firecrawl.dev/v2/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${FIRECRAWL_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.warn(`website-analysis: firecrawl ${path} answered ${res.status}`);
      await res.body?.cancel();
      return null;
    }
    return await res.json();
  } catch {
    return null;
  }
}

async function discover(db: Db, row: Row) {
  let links = parseMapLinks(await firecrawl("map", { url: row.website, limit: 300 }, 30_000));
  if (links.length === 0) {
    // No Firecrawl: the links on the front page.
    try {
      const page = await fetchPublicPage(row.website);
      links = [...page.html.matchAll(/href\s*=\s*["']([^"'#\s]+)["']/gi)].map((m) => m[1]).slice(0, 500);
    } catch (e) {
      return fail(db, row.id, `Hjemmesiden kunne ikke åbnes (${e instanceof Error ? e.message : "ukendt fejl"}).`);
    }
  }
  const pages = pickPages(links, row.website).map((url) => ({ url }));
  await update(db, row.id, { pages, progress: 15, progress_label: `Fandt ${pages.length} vigtige sider – læser dem...` });
  await next(db, row.id, "read", 0);
}

/**
 * Fetches the page directly first (free, and Firecrawl allows few requests at
 * once: five in parallel got 429). Firecrawl only renders pages that came back
 * almost empty, which usually means the site is built by JavaScript.
 */
async function readPage(url: string): Promise<AnalysisPage> {
  let direct: AnalysisPage;
  try {
    const page = await fetchPublicPage(url);
    const title = page.html.match(/<title[^>]*>([^<]{0,200})/i)?.[1]?.trim() ?? null;
    direct = { url, title, text: cleanPageText(htmlToLines(page.html).join("\n")) };
  } catch (e) {
    direct = { url, error: e instanceof Error ? e.message.slice(0, 200) : "kunne ikke læses" };
  }
  if ((direct.text?.length ?? 0) >= MIN_PAGE_TEXT) return direct;
  const scraped = await firecrawl("scrape", { url, formats: ["markdown"], onlyMainContent: true, timeout: 20_000 }, 30_000) as
    { data?: { markdown?: string; metadata?: { title?: string } } } | null;
  if (scraped?.data?.markdown) {
    return { url, title: scraped.data.metadata?.title?.slice(0, 200) ?? direct.title ?? null, text: cleanPageText(scraped.data.markdown) };
  }
  return direct;
}

async function read(db: Db, row: Row, offset: number) {
  const pages = [...row.pages];
  const batch = pages.slice(offset, offset + PAGES_PER_RUN);
  const done = await Promise.all(batch.map((p) => readPage(p.url)));
  done.forEach((p, i) => { pages[offset + i] = p; });

  const facts: Facts = { ...row.facts };
  const add = (key: "emails" | "phones" | "cvrs", values: string[]) => {
    facts[key] = [...new Set([...(facts[key] ?? []), ...values])].slice(0, 10);
  };
  for (const p of done) {
    if (!p.text) continue;
    add("emails", findEmails(p.text).map((e) => e.toLowerCase()));
    add("phones", extractPhoneNumbers(p.text, "DK"));
    add("cvrs", findWebsiteCvrs(p.text));
  }

  const readCount = Math.min(offset + PAGES_PER_RUN, pages.length);
  await update(db, row.id, {
    pages, facts,
    progress: 15 + Math.round((readCount / Math.max(pages.length, 1)) * 55),
    progress_label: `Har læst ${readCount} af ${pages.length} sider...`,
  });
  if (readCount < pages.length) return next(db, row.id, "read", readCount);
  if (!pages.some((p) => p.text)) return fail(db, row.id, "Ingen af siderne kunne læses. Tjek adressen, eller spring trinnet over.");
  await next(db, row.id, "cvr");
}

async function cvr(db: Db, row: Row) {
  const number = row.facts.cvrs?.[0];
  let registry: Facts["registry"] = null;
  if (number) {
    await update(db, row.id, { progress: 75, progress_label: `Slår CVR ${number} op...` });
    try {
      const company = (await lookupCompanyByCvr(number, companyLookupDeps(db))).results[0];
      // Company facts only; owners and management are not needed for the profile.
      if (company) {
        registry = {
          name: company.name, cvr: company.cvr, industry: company.industry, employees: company.employees,
          city: company.city, companyform: company.companyform, startdate: company.startdate,
          address: company.address, zipcode: company.zipcode,
        };
      }
    } catch {
      console.warn("website-analysis: CVR lookup unavailable");
    }
  }
  await update(db, row.id, { facts: { ...row.facts, registry }, progress: 80, progress_label: "AI'en skriver jeres forretningsprofil..." });
  await next(db, row.id, "ai");
}

async function ai(db: Db, row: Row) {
  const model = await getCompanyAI(db, "");
  if (!model) return fail(db, row.id, "AI'en er ikke tilgængelig lige nu. Prøv igen senere.");
  const readUrls = row.pages.filter((p) => p.text).map((p) => p.url);
  const prompt = profileUserPrompt(row.website, row.pages, row.facts.registry ?? null);

  let profile = null;
  for (let attempt = 1; attempt <= AI_ATTEMPTS && !profile; attempt++) {
    let res: Response;
    try {
      res = await fetch(model.url, {
        method: "POST",
        signal: AbortSignal.timeout(90_000),
        headers: { Authorization: `Bearer ${model.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: model.model, models: model.models, temperature: 0.2, max_tokens: 2500,
          messages: [{ role: "system", content: PROFILE_SYSTEM_PROMPT }, { role: "user", content: prompt }],
        }),
      });
    } catch {
      continue;
    }
    if (!res.ok) {
      const { message } = await describeOpenAIError(res, model.provider);
      console.warn(`website-analysis: AI answered ${res.status}: ${message.slice(0, 120)}`);
      continue;
    }
    const content = (await res.json().catch(() => null))?.choices?.[0]?.message?.content;
    profile = typeof content === "string" ? parseProfileAnswer(content, readUrls) : null;
    if (!profile) console.warn(`website-analysis: attempt ${attempt} gave no usable profile`);
  }
  if (!profile) return fail(db, row.id, "AI'en kunne ikke lave en profil ud fra hjemmesiden. Prøv igen, eller spring trinnet over.");
  await update(db, row.id, { profile, status: "done", progress: 100, progress_label: "Færdig" });
  console.log(`website-analysis: done, ${readUrls.length} pages, ${profile.services.length} services, ${profile.missing.length} fields missing`);
}

async function runPhase(db: Db, id: string, phase: Phase, offset: number) {
  const { data } = await db.from("business_analyses").select("*").eq("id", id).maybeSingle();
  const row = data as Row | null;
  if (!row || row.status !== "running") return;
  try {
    if (phase === "discover") await discover(db, row);
    else if (phase === "read") await read(db, row, offset);
    else if (phase === "cvr") await cvr(db, row);
    else await ai(db, row);
  } catch (e) {
    console.error(`website-analysis: ${phase} failed:`, e instanceof Error ? e.message : "unknown");
    await fail(db, id, "Analysen fejlede. Prøv igen, eller spring trinnet over.");
  }
}

// ── Public actions ───────────────────────────────────────────────────────

/** What the browser may see: pages without their text. */
function publicView(row: Row) {
  return {
    id: row.id, website: row.website, status: row.status, progress: row.progress,
    progress_label: row.progress_label, error_message: row.error_message, applied_at: row.applied_at,
    pages: row.pages.map((p) => ({ url: p.url, title: p.title ?? null, read: !!p.text })),
    facts: { emails: row.facts.emails ?? [], phones: row.facts.phones ?? [], cvr: row.facts.registry?.cvr ?? row.facts.cvrs?.[0] ?? null, registry: row.facts.registry ?? null },
    profile: row.profile,
  };
}

async function start(db: Db, userId: string, website: unknown) {
  const site = normalizeWebsite(website);
  if (!site) return json({ error: "Skriv en gyldig hjemmesideadresse, fx firma.dk" }, 400);
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count } = await db.from("business_analyses").select("id", { count: "exact", head: true })
    .eq("user_id", userId).gte("created_at", since);
  if ((count ?? 0) >= MAX_ANALYSES_PER_DAY) return json({ error: "I har analyseret mange hjemmesider i dag. Prøv igen i morgen, eller spring trinnet over." }, 429);

  const { data, error } = await db.from("business_analyses")
    .insert({ user_id: userId, website: site, progress: 5, progress_label: "Finder hjemmesidens sider..." })
    .select("id").single();
  if (error || !data) return json({ error: "Analysen kunne ikke startes" }, 500);
  if (!(await startWorker(data.id, "discover"))) {
    await fail(db, data.id, "Analysen kunne ikke startes. Prøv igen.");
    return json({ error: "Analysen kunne ikke startes. Prøv igen." }, 503);
  }
  return json({ id: data.id, website: site }, 202);
}

async function status(db: Db, userId: string, id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "id mangler" }, 400);
  const { data } = await db.from("business_analyses").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  const row = data as Row | null;
  if (!row) return json({ error: "Analysen findes ikke" }, 404);
  if (row.status === "running" && Date.now() - Date.parse(row.updated_at) > STUCK_MS) {
    await fail(db, row.id, "Analysen gik i stå. Prøv igen, eller spring trinnet over.");
    row.status = "failed";
    row.error_message = "Analysen gik i stå. Prøv igen, eller spring trinnet over.";
  }
  return json(publicView(row));
}

async function apply(db: Db, userId: string, id: unknown, edited: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "id mangler" }, 400);
  const { data: profileRow } = await db.from("profiles").select("company_id").eq("user_id", userId).maybeSingle();
  const companyId = profileRow?.company_id as string | undefined;
  if (!companyId) return json({ error: "Opret virksomheden først" }, 403);
  const { data: readonly } = await db.rpc("is_readonly", { _user_id: userId });
  if (readonly === true) return json({ error: "Læseadgang kan ikke gemme profilen" }, 403);

  const { data } = await db.from("business_analyses").select("*").eq("id", id).maybeSingle();
  const row = data as Row | null;
  if (!row || (row.user_id !== userId && row.company_id !== companyId)) return json({ error: "Analysen findes ikke" }, 404);
  if (row.status !== "done") return json({ error: "Analysen er ikke færdig" }, 409);
  if (row.company_id && row.company_id !== companyId) return json({ error: "Analysen hører til en anden virksomhed" }, 409);

  const profile = sanitizeProfile(edited ?? row.profile, row.pages.filter((p) => p.text).map((p) => p.url));
  if (!profile) return json({ error: "Profilen er ugyldig" }, 400);

  // Company details only where nothing is filled in: the customer's own input wins.
  const { data: company } = await db.from("companies").select("website, industry, phone, email, address").eq("id", companyId).single();
  const registry = row.facts.registry;
  const companyFields: Record<string, string> = {};
  const fill = (key: string, value: string | null | undefined) => {
    if (value && !(company as Record<string, unknown> | null)?.[key]) companyFields[key] = value.slice(0, 300);
  };
  fill("website", row.website);
  fill("industry", profile.industry ?? registry?.industry);
  fill("phone", row.facts.phones?.[0]);
  fill("email", row.facts.emails?.[0]);
  fill("address", registry?.address ? [registry.address, [registry.zipcode, registry.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") : null);
  if (Object.keys(companyFields).length) await db.from("companies").update(companyFields).eq("id", companyId);

  let icpCreated = false;
  const { data: existingIcp } = await db.from("icp_profiles").select("id").eq("company_id", companyId).eq("is_default", true).limit(1);
  if (!existingIcp?.length) {
    const { error } = await db.from("icp_profiles").insert({ ...icpFromProfile(profile), company_id: companyId, created_by: userId });
    icpCreated = !error;
    if (error) console.warn("website-analysis: ICP not saved:", error.message);
  }

  const { data: existingOffers } = await db.from("tenant_offers").select("name").eq("company_id", companyId);
  const taken = new Set((existingOffers ?? []).map((o: { name: string }) => o.name.toLowerCase()));
  const offers = offersFromProfile(profile).filter((o) => !taken.has(o.name.toLowerCase()))
    .map((o) => ({ ...o, company_id: companyId, created_by: userId }));
  let offersCreated = 0;
  if (offers.length) {
    const { error } = await db.from("tenant_offers").insert(offers);
    if (error) console.warn("website-analysis: offers not saved:", error.message);
    else offersCreated = offers.length;
  }

  await update(db, row.id, { company_id: companyId, profile, applied_at: new Date().toISOString() });
  return json({ applied: true, company_fields: Object.keys(companyFields), icp_created: icpCreated, offers_created: offersCreated });
}

Deno.serve(withSentry("website-analysis", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const auth = req.headers.get("Authorization") ?? "";

  if (new URL(req.url).pathname.endsWith("/worker")) {
    if (!constantTimeEqual(auth, `Bearer ${SERVICE_KEY}`)) return json({ error: "Unauthorized" }, 401);
    const body = await req.json().catch(() => null) as { id?: unknown; phase?: unknown; offset?: unknown } | null;
    const phases: Phase[] = ["discover", "read", "cvr", "ai"];
    if (typeof body?.id !== "string" || !phases.includes(body.phase as Phase)) return json({ error: "Invalid worker request" }, 400);
    const offset = typeof body.offset === "number" && Number.isInteger(body.offset) && body.offset >= 0 ? body.offset : 0;
    inBackground(runPhase(db, body.id, body.phase as Phase, offset));
    return json({ started: true }, 202);
  }

  const { data: { user } } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!user) return json({ error: "Ikke autoriseret" }, 401);
  const body = await req.json().catch(() => null) as { action?: unknown; website?: unknown; id?: unknown; profile?: unknown } | null;
  if (body?.action === "start") return start(db, user.id, body.website);
  if (body?.action === "status") return status(db, user.id, body.id);
  if (body?.action === "apply") return apply(db, user.id, body.id, body.profile);
  return json({ error: "Ukendt handling" }, 400);
}));
