// Runs research steps for active lead missions.
//   { action: "drain", limit? }            scheduler/worker, Bearer WORKFLOW_DRAIN_SECRET
//   { action: "run", mission_id }          owner/admin of the mission's company, user JWT
// Each step is bounded in time, saves its cursor and can be repeated safely.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { corsHeaders } from "../_shared/cors.ts";
import { withSentry } from "../_shared/sentry.ts";
import type { MissionRow } from "../_shared/missionResearch.ts";
import { runMissionResearch } from "../_shared/missionResearchRunner.ts";
import { companyLookupDeps } from "../_shared/companyLookupCache.ts";
import { isSchedulerToken } from "../_shared/schedulerAuth.ts";
import { withLease } from "../../../growth-os/conductor/lease.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Db = any;

const step = (db: Db, mission: MissionRow) => runMissionResearch(db, mission, { env: (k) => Deno.env.get(k) || undefined, lookup: companyLookupDeps(db) });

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
    if (!(await isSchedulerToken(token, () => db))) return json({ error: "Internal scheduler secret required" }, 403);
    const limit = typeof body.limit === "number" ? Math.min(10, Math.max(1, body.limit)) : 3;
    // Missions past their deadline end first, with their honest partial result.
    const { data: ended } = await db.rpc("evaluate_growth_missions", {});
    // The same lease as the always-on conductor, so a mission is not researched twice at once.
    const results: unknown[] = [];
    const held = await withLease(db, "research", `drain-${crypto.randomUUID().slice(0, 8)}`, 280, async () => {
      const { data: missions, error } = await db.from("growth_missions").select(MISSION_COLUMNS)
        .eq("status", "active").eq("goal_type", "qualified_leads")
        .or("research_state->>done.is.null,research_state->>done.eq.false")
        .order("last_evaluated_at", { ascending: true, nullsFirst: true }).limit(limit);
      if (error) throw new Error(error.message);
      // The picked missions go to the back of the queue, also those that fail.
      if (missions?.length) {
        await db.from("growth_missions").update({ last_evaluated_at: new Date().toISOString() }).in("id", missions.map((m) => m.id));
      }
      for (const m of missions ?? []) {
        try { results.push(await step(db, m)); }
        catch (e) { results.push({ mission_id: m.id, kind: "error", error: (e as Error).message }); }
      }
    });
    return json({ ended: ended ?? 0, processed: results.length, results, ...(held ? {} : { skipped: "lease_held" }) });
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
