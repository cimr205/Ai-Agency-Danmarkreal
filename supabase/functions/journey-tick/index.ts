/**
 * The sales engine on a schedule: one bounded run of the conductor, woken by
 * .github/workflows/journey-engine.yml. It is the same Mastra workflow, ports
 * and policy gate as the always-on service in growth-os/conductor/main.ts.
 *
 *   {"task":"journeys"}  due journeys one at a time, then calendar sync
 *   {"task":"maintain"}  the hourly strategy and learning cycles
 *
 * Mission research is not run here; the mission-research function does that.
 * Any failure answers 500, so the scheduled run turns red instead of looking fine.
 */
import { createClient } from "@supabase/supabase-js";
import { newStatus, pollOnce } from "../../../growth-os/conductor/loop.ts";
import { buildPorts } from "../../../growth-os/conductor/ports.ts";
import { runLearningCycle } from "../../../growth-os/conductor/learning.ts";
import { runStrategyCycle } from "../../../growth-os/conductor/strategy.ts";
import { strategyBrainFromEnv } from "../../../src/mastra/agents/sales/strategist-agent.ts";
import { runCalendarSync } from "../_shared/googleCalendar.ts";

// The platform ends a request after 150 s and a journey lease lasts 120 s.
const BUDGET_MS = 60_000;
const MAX_JOURNEYS = 20;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = Deno.env.get("WORKFLOW_DRAIN_SECRET");
  if (!secret || req.headers.get("Authorization") !== `Bearer ${secret}`) return json({ error: "Internal scheduler secret required" }, 401);

  const vars = Deno.env.toObject();
  const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "APP_URL"].filter((k) => !vars[k]);
  if (missing.length) return json({ error: `missing env: ${missing.join(", ")}` }, 500);
  const task = ((await req.json().catch(() => ({}))) as { task?: string }).task ?? "journeys";
  if (task !== "journeys" && task !== "maintain") return json({ error: "unknown_task" }, 400);

  const started = Date.now();
  const worker = `tick-${crypto.randomUUID().slice(0, 8)}`;
  const errors: string[] = [];
  try {
    const db = createClient(vars.SUPABASE_URL, vars.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { ports, usage, closer, outreach } = buildPorts(db, vars, worker);

    if (task === "maintain") {
      const strategist = strategyBrainFromEnv(vars);
      const run = async <T>(name: string, fn: () => Promise<T>) => {
        try { return await fn(); } catch (e) { errors.push(`${name}: ${(e as Error).message}`); return null; }
      };
      const strategy = await run("strategy", () => runStrategyCycle(db, strategist.brain, new Date(), usage));
      const learning = await run("learning", () => runLearningCycle(db));
      return json({ task, worker, strategy, learning, errors, ms: Date.now() - started }, errors.length ? 500 : 200);
    }

    const status = newStatus(worker);
    while (status.processed < MAX_JOURNEYS && Date.now() - started < BUDGET_MS) {
      const before = status.processed;
      await pollOnce(ports, status, { limit: 1, perTenant: 1, concurrency: 1 });
      if (status.processed === before) break;
    }
    if (status.outcomes.crashed) errors.push(status.last_error ?? "a journey crashed");

    // A company with a broken calendar connection is reported, not treated as an engine failure.
    let calendar: unknown = null;
    if (vars.GOOGLE_CLIENT_ID && vars.GROWTH_SIMULATED_PROVIDERS !== "1" && Date.now() - started < BUDGET_MS) {
      calendar = await runCalendarSync(db, { clientId: vars.GOOGLE_CLIENT_ID, clientSecret: vars.GOOGLE_CLIENT_SECRET ?? "" });
    }
    const health = await db.rpc("journey_queue_health");
    if (health.error) errors.push(`queue health: ${health.error.message}`);
    return json({
      task, worker, processed: status.processed, outcomes: status.outcomes, calendar, health: health.data,
      models: { closer: closer.brain ? closer.brain.id : "rules_only", outreach: outreach.brain ? "model" : "rules_only" },
      errors, ms: Date.now() - started,
    }, errors.length ? 500 : 200);
  } catch (e) {
    console.error("[journey-tick]", (e as Error).message);
    return json({ task, worker, errors: [...errors, (e as Error).message] }, 500);
  }
});
