// Runs research steps for active lead missions.
//   { action: "drain", limit? }            scheduler/worker, Bearer WORKFLOW_DRAIN_SECRET
//   { action: "run", mission_id }          owner/admin of the mission's company, user JWT
// Each step is bounded in time, saves its cursor and can be repeated safely.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { corsHeaders } from "../_shared/cors.ts";
import { withSentry } from "../_shared/sentry.ts";
import { type CvrCheck, type ConfirmedFacts, type MissionRow, runResearchStep, splitFact } from "../_shared/missionResearch.ts";
import { firecrawlSite, type ResearchCandidate, searchBraveNews, type SiteFacts } from "../_shared/researchSources.ts";
import { createPacer, cvrVerdict, enrichWithCvr } from "../_shared/leadCvr.ts";
import { companyLookupDeps } from "../_shared/companyLookupCache.ts";

/** Register lookups per minute for research; kept below the lead module's own pace. */
const CVR_PER_MINUTE = 6;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Db = any;

async function confirmedFacts(db: Db, companyId: string): Promise<ConfirmedFacts> {
  const { data } = await db.from("ai_company_memory").select("memory_key,value,valid_until")
    .eq("company_id", companyId).eq("approval_status", "confirmed")
    .in("memory_key", ["profile.target_industries", "profile.services", "profile.exclusions", "profile.target_regions", "research.cpv_codes"]);
  const now = Date.now();
  const get = (k: string) => (data ?? []).filter((r: { memory_key: string; valid_until: string | null }) =>
    r.memory_key === k && (!r.valid_until || new Date(r.valid_until).getTime() > now)).flatMap((r: { value: unknown }) => splitFact(r.value));
  return {
    industries: get("profile.target_industries"),
    services: get("profile.services"),
    exclusions: get("profile.exclusions"),
    regions: get("profile.target_regions"),
    cpvCodes: get("research.cpv_codes").filter((c: string) => /^\d{8}$/.test(c)),
  };
}

async function step(db: Db, mission: MissionRow) {
  const facts = await confirmedFacts(db, mission.company_id);
  const braveKey = Deno.env.get("BRAVE_SEARCH_API_KEY") || undefined;
  const firecrawlKey = Deno.env.get("FIRECRAWL_API_KEY") || undefined;
  const lookup = companyLookupDeps(db);
  const cvrDeps = { ...lookup, reserve: createPacer({ perMinute: CVR_PER_MINUTE, deadline: Date.now() + 45_000, shared: lookup.cache }) };
  const verifyCvr = async (c: ResearchCandidate, site: SiteFacts | null): Promise<CvrCheck> => {
    const enr = await enrichWithCvr({ company_name: c.name, website: c.website, email: site?.emails[0] ?? null, phones: site?.phones ?? [], address: null,
      site_cvrs: site?.siteCvrs ?? [] }, cvrDeps);
    const v = cvrVerdict(enr, { terms: [...facts.industries, ...facts.services], city: facts.regions[0], allVariants: true });
    if (!v) return null;
    const cvr = enr.status === "matched" ? enr.cvr : undefined;
    return v.status === "verified" ? { verdict: "verified", cvr } : { verdict: v.status, reason: v.reason, cvr };
  };
  const result = await runResearchStep(mission, facts, {
    braveKey,
    verifyCvr,
    readSite: firecrawlKey ? async (url) => { const r = await firecrawlSite(url, firecrawlKey); return r.ok ? r.facts : null; } : undefined,
    newsFor: braveKey ? async (name) => { const r = await searchBraveNews(name, braveKey); return r.ok ? r.items : null; } : undefined,
    reserveBudget: async (amount, key) => {
      const { data, error } = await db.rpc("reserve_mission_budget", {
        _mission_id: mission.id, _company_id: mission.company_id, _amount: amount, _idempotency_key: key, _detail: { kind: key.split(":")[0] },
      });
      return !error && data === true;
    },
    store: async (c, score, reasons, qualified) => {
      const { data, error } = await db.rpc("store_research_candidate", {
        _mission_id: mission.id, _company_id: mission.company_id, _candidate: c, _score: score, _reasons: reasons, _qualified: qualified,
      });
      if (error) throw new Error(error.message);
      return data;
    },
    saveState: async (s) => {
      await db.rpc("save_mission_research_state", { _mission_id: mission.id, _company_id: mission.company_id, _state: s });
    },
  });
  if (result.kind === "needs_facts" || result.kind === "blocked") {
    await db.rpc("emit_workspace_event", {
      _company_id: mission.company_id, _type: "mission.research.blocked", _source: "mission-research",
      _entity_type: "growth_mission", _entity_id: mission.id,
      _payload: result.kind === "needs_facts" ? { reason: "needs_facts", missing: result.missing } : { reason: result.reason },
      _actor: null, _idempotency_key: `mission-research:${mission.id}:${result.kind === "needs_facts" ? "facts" : result.reason}`,
    });
  }
  return { mission_id: mission.id, ...result };
}

const MISSION_COLUMNS = "id,company_id,goal_type,status,target_value,progress_value,research_state";

Deno.serve(withSentry("mission-research", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Unauthorized" }, 401);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "invalid_body" }, 400); }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (body.action === "drain") {
    const secret = Deno.env.get("WORKFLOW_DRAIN_SECRET");
    if (!secret || token !== secret) return json({ error: "Internal scheduler secret required" }, 403);
    const limit = typeof body.limit === "number" ? Math.min(10, Math.max(1, body.limit)) : 3;
    // Missions past their deadline end first, with their honest partial result.
    const { data: ended } = await db.rpc("evaluate_growth_missions", {});
    const { data: missions, error } = await db.from("growth_missions").select(MISSION_COLUMNS)
      .eq("status", "active").eq("goal_type", "qualified_leads")
      .or("research_state->>done.is.null,research_state->>done.eq.false")
      .order("last_evaluated_at", { ascending: true, nullsFirst: true }).limit(limit);
    if (error) return json({ error: error.message }, 500);
    const results = [];
    for (const m of missions ?? []) {
      try { results.push(await step(db, m)); }
      catch (e) { results.push({ mission_id: m.id, kind: "error", error: (e as Error).message }); }
    }
    return json({ ended: ended ?? 0, processed: results.length, results });
  }

  if (body.action === "run") {
    const { data: userData } = await db.auth.getUser(token);
    const user = userData?.user;
    if (!user) return json({ error: "Unauthorized" }, 401);
    const { data: profile } = await db.from("profiles").select("company_id").eq("user_id", user.id).maybeSingle();
    const { data: roles } = await db.from("user_roles").select("role,company_id").eq("user_id", user.id);
    const isAdmin = (roles ?? []).some((r: { role: string; company_id: string | null }) =>
      r.role === "system_admin" || (["owner", "company_admin"].includes(r.role) && r.company_id === profile?.company_id));
    if (!profile?.company_id || !isAdmin) return json({ error: "Only an owner or admin can run research" }, 403);
    if (typeof body.mission_id !== "string") return json({ error: "mission_id required" }, 400);
    const { data: mission } = await db.from("growth_missions").select(MISSION_COLUMNS)
      .eq("id", body.mission_id).eq("company_id", profile.company_id).maybeSingle();
    if (!mission) return json({ error: "Mission not found" }, 404);
    try { return json(await step(db, mission)); }
    catch (e) { return json({ error: (e as Error).message }, 500); }
  }
  return json({ error: "unknown_action" }, 400);
}));
