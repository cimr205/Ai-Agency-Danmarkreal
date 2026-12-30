/// <reference types="node" />
/**
 * Growth conductor service (Railway). Runs the sales journeys of every
 * tenant while nobody is logged in. Not deployed by this branch.
 *
 * Required env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, APP_URL
 * Email:        GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (Gmail send from each company's connected account)
 * Payments:     STRIPE_SECRET_KEY (Stripe Connect; tenant account id in payment_merchant_accounts)
 * QA only:      GROWTH_SIMULATED_PROVIDERS=1 against a local/QA database
 * Models:       MASTRA_STANDARD_LLM_* / MASTRA_ADVANCED_LLM_*, or OPENROUTER_API_KEY + OPENROUTER_MODEL
 * AI cost:      AI_PRICE_IN_USD_PER_MTOK, AI_PRICE_OUT_USD_PER_MTOK, AI_USD_DKK (without them cost is recorded as unknown)
 * Research:     GROWTH_RESEARCH_IN_WORKER=1 (then disable the edge drain), BRAVE_SEARCH_API_KEY, FIRECRAWL_API_KEY, CVR register keys
 * Optional:     PORT (8080), CONDUCTOR_POLL_MS (250), CONDUCTOR_CONCURRENCY (5)
 */
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { healthOf, newStatus, runLoop } from "./loop.ts";
import { runLearningCycle } from "./learning.ts";
import { runStrategyCycle } from "./strategy.ts";
import { strategyBrainFromEnv } from "../../src/mastra/agents/sales/strategist-agent.ts";
import { qualifierBrainFromEnv } from "../../src/mastra/agents/sales/qualifier-agent.ts";
import { runResearchCycle } from "./research.ts";
import { buildPorts } from "./ports.ts";
import { withLease } from "./lease.ts";
import { runCalendarSync } from "../../supabase/functions/_shared/googleCalendar.ts";

const env = (k: string) => process.env[k] || undefined;
const missing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "APP_URL"].filter((k) => !env(k));
const worker = `conductor-${(env("RAILWAY_REPLICA_ID") ?? randomBytes(4).toString("hex")).slice(0, 8)}`;
const status = newStatus(worker);
const abort = new AbortController();
let loop: Promise<void> = Promise.resolve();

if (missing.length) {
  status.state = "error";
  status.last_error = `missing env: ${missing.join(", ")}`;
  console.error(`[conductor] ${status.last_error}`);
} else {
  const db = createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { ports, usage, closer } = buildPorts(db, process.env, worker);
  loop = runLoop(ports, status, { pollMs: Math.max(100, Number(env("CONDUCTOR_POLL_MS") ?? 250)), signal: abort.signal, concurrency: Number(env("CONDUCTOR_CONCURRENCY") ?? 5) })
    .catch((e) => { status.state = "error"; status.last_error = (e as Error).message; });
  // Learning once an hour: propose, evaluate and watch playbook experiments.
  const strategist = strategyBrainFromEnv(process.env);
  console.log(`[conductor] strategist: ${strategist.brain ? strategist.reason : `deterministic plan only (${strategist.reason})`}`);
  // With several replicas only the lease holder runs a periodic loop.
  const learn = () => withLease(db, "learning", worker, 3300, async () => {
    await runStrategyCycle(db, strategist.brain, new Date(), usage, ports.aiAllowed).catch((e) => { status.last_error = `strategy: ${(e as Error).message}`; });
    await runLearningCycle(db);
  }).catch((e) => { status.last_error = `learning: ${(e as Error).message}`; });
  void learn();
  const timer = setInterval(() => void learn(), 3_600_000);
  abort.signal.addEventListener("abort", () => clearInterval(timer));
  // Google Calendar: busy times in, booked/cancelled meetings out, every 5 minutes.
  if (env("GOOGLE_CLIENT_ID") && env("GROWTH_SIMULATED_PROVIDERS") !== "1") {
    const google = { clientId: env("GOOGLE_CLIENT_ID")!, clientSecret: env("GOOGLE_CLIENT_SECRET") ?? "" };
    const cal = setInterval(() => void withLease(db, "calendar-sync", worker, 270, async () => {
      const r = await runCalendarSync(db, google);
      if (r.errors.length) status.last_error = `calendar: ${r.errors[0]}`;
    }).catch((e) => { status.last_error = `calendar: ${(e as Error).message}`; }), 300_000);
    abort.signal.addEventListener("abort", () => clearInterval(cal));
  }
  if (env("GROWTH_RESEARCH_IN_WORKER") === "1") {
    const qualifier = qualifierBrainFromEnv(process.env);
    console.log(`[conductor] research in worker; qualifier: ${qualifier.brain ? qualifier.reason : `rules only (${qualifier.reason})`}`);
    let researching = false;
    const interval = Math.max(60_000, Number(env("RESEARCH_INTERVAL_MS") ?? 300_000));
    const research = setInterval(() => {
      if (researching) return;
      researching = true;
      void withLease(db, "research", worker, Math.floor(interval / 1000) - 10, () =>
        runResearchCycle(db, qualifier.brain, async (e) => usage({ ...e, agent: "lead-qualifier", channel: "research" }), env))
        .catch((e) => { status.last_error = `research: ${(e as Error).message}`; }).finally(() => { researching = false; });
    }, interval);
    abort.signal.addEventListener("abort", () => clearInterval(research));
  }

  createServer(async (req, res) => {
    if (req.url !== "/health") { res.writeHead(404).end(); return; }
    const { data } = await db.rpc("journey_queue_health");
    const h = healthOf(status, data ?? null);
    res.writeHead(h.status, { "content-type": "application/json" }).end(JSON.stringify({ ...h.body, closer: closer.brain ? { mode: "model", model: closer.brain.id } : { mode: "fallback_only", reason: closer.reason } }));
  }).listen(Number(env("PORT") ?? 8080));
}

// Graceful shutdown: stop claiming, let in-flight actions finish, then exit.
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, async () => {
    status.state = "stopping";
    abort.abort();
    await Promise.race([loop, new Promise((r) => setTimeout(r, 25_000))]);
    process.exit(0);
  });
}
