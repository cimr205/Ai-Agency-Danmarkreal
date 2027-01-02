/**
 * The sales engine on a schedule: one bounded run of the conductor, woken by
 * the database scheduler (pg_cron). It is the same Mastra workflow, ports
 * and policy gate as the always-on service in growth-os/conductor/main.ts.
 *
 *   {"task":"journeys"}  due journeys, one at a time
 *   {"task":"calendar"}  Google Calendar sync, separate so a queue cannot starve it
 *   {"task":"maintain"}  the hourly strategy and learning cycles
 *
 * Mission research is not run here; the mission-research function does that.
 * Any failure answers 500, so the scheduled run turns red instead of looking fine.
 * The answer is printed in PUBLIC GitHub logs: counts and fixed codes only.
 * Error text stays in the function log.
 */
import { createClient } from "@supabase/supabase-js";
import { newStatus, pollOnce } from "../../../growth-os/conductor/loop.ts";
import { buildPorts } from "../../../growth-os/conductor/ports.ts";
import { runLearningCycle } from "../../../growth-os/conductor/learning.ts";
import { withLease } from "../../../growth-os/conductor/lease.ts";
import { runStrategyCycle } from "../../../growth-os/conductor/strategy.ts";
import { strategyBrainFromEnv } from "../../../src/mastra/agents/sales/strategist-agent.ts";
import { runCalendarSync } from "../_shared/googleCalendar.ts";
import { isSchedulerToken } from "../_shared/schedulerAuth.ts";
import { closeStripeSession, drainCheckoutClosures } from "../_shared/invoiceCheckout.ts";

// The platform ends a request after 150 s, so the lease outlives any run of ours.
const LEASE_SECONDS = 200;
const BUDGET_MS = 60_000;
const MAX_JOURNEYS = 20;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const authDb = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
  if (!(await isSchedulerToken(token, authDb))) return json({ error: "Internal scheduler secret required" }, 401);

  const vars = Deno.env.toObject();
  const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "APP_URL"].filter((k) => !vars[k]);
  if (missing.length) return json({ error: `missing env: ${missing.join(", ")}` }, 500);
  const task = ((await req.json().catch(() => ({}))) as { task?: string }).task ?? "journeys";
  if (task !== "journeys" && task !== "calendar" && task !== "maintain") return json({ error: "unknown_task" }, 400);

  const started = Date.now();
  const worker = `tick-${crypto.randomUUID().slice(0, 8)}`;
  const errors: string[] = [];
  const fail = (code: string, detail: unknown) => {
    console.error(`[journey-tick] ${code}:`, detail instanceof Error ? detail.message : detail);
    errors.push(code);
  };
  try {
    const db = createClient(vars.SUPABASE_URL, vars.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { ports, usage, closer, outreach } = buildPorts(db, vars, worker);

    if (task === "maintain") {
      const strategist = strategyBrainFromEnv(vars);
      const run = async <T>(name: string, fn: () => Promise<T>) => {
        try { return await fn(); } catch (e) { fail(`${name}_failed`, e); return null; }
      };
      // The same lease as the always-on conductor, so the two never learn at once.
      let strategy: unknown = null, learning: unknown = null;
      await run("lease", () => withLease(db, "learning", worker, 3300, async () => {
        strategy = await run("strategy", () => runStrategyCycle(db, strategist.brain, new Date(), usage, ports.aiAllowed));
        learning = await run("learning", () => runLearningCycle(db));
      }));
      return json({ task, worker, strategy, learning, errors, ms: Date.now() - started }, errors.length ? 500 : 200);
    }

    if (task === "calendar") {
      // A company with a broken calendar connection is counted, not treated as an engine failure.
      if (!vars.GOOGLE_CLIENT_ID || vars.GROWTH_SIMULATED_PROVIDERS === "1") return json({ task, worker, configured: false, errors });
      // The same lease as the always-on conductor, so the two never write one meeting twice.
      let r = null as Awaited<ReturnType<typeof runCalendarSync>> | null;
      await withLease(db, "calendar-sync", worker, 270, async () => {
        r = await runCalendarSync(db, { clientId: vars.GOOGLE_CLIENT_ID, clientSecret: vars.GOOGLE_CLIENT_SECRET ?? "" });
      });
      if (!r) return json({ task, worker, configured: true, skipped: "lease_held", errors });
      if (r.errors.length) console.error("[journey-tick] calendar:", r.errors.join(" | "));
      return json({ task, worker, configured: true, companies: r.companies, synced: r.synced, failed: r.failed, errors, ms: Date.now() - started });
    }

    // Payment links whose invoice was paid or changed by another route are closed first.
    let checkouts: { claimed: number; closed: number; failed: number } | null = null;
    if (vars.STRIPE_SECRET_KEY) {
      try {
        checkouts = await drainCheckoutClosures(db, { close: (account, session) => closeStripeSession(fetch, vars.STRIPE_SECRET_KEY, account, session) });
      } catch (e) { fail("checkout_closure_failed", e); }
    }

    const status = newStatus(worker);
    while (status.processed < MAX_JOURNEYS && Date.now() - started < BUDGET_MS) {
      const before = status.processed;
      await pollOnce(ports, status, { limit: 1, perTenant: 1, concurrency: 1, leaseSeconds: LEASE_SECONDS });
      if (status.processed === before) break;
    }
    if (status.outcomes.crashed) fail("journey_crashed", status.last_error);
    const health = await db.rpc("journey_queue_health");
    if (health.error) fail("queue_health_failed", health.error.message);
    return json({
      task, worker, checkouts, processed: status.processed, outcomes: status.outcomes, health: health.data,
      models: { closer: closer.brain ? "model" : "rules_only", outreach: outreach.brain ? "model" : "rules_only" },
      errors, ms: Date.now() - started,
    }, errors.length ? 500 : 200);
  } catch (e) {
    fail("tick_failed", e);
    return json({ task, worker, errors }, 500);
  }
});
