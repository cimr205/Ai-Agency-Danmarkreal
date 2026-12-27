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
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { ConductorPorts, EmailProvider, PaymentProvider, SocialProvider } from "../../supabase/functions/_shared/journey/conductor.ts";
import { decryptMetaToken } from "../../supabase/functions/_shared/metaToken.ts";
import {
  assertSimulationAllowed, GmailEmailProvider, MetaSocialProvider, SimulatedEmailProvider, SimulatedPaymentProvider, SimulatedSocialProvider,
  StripeConnectPaymentProvider,
} from "../../supabase/functions/_shared/journey/providers.ts";
import { healthOf, newStatus, runLoop } from "./loop.ts";
import { runLearningCycle } from "./learning.ts";
import { runStrategyCycle } from "./strategy.ts";
import { strategyBrainFromEnv } from "../../src/mastra/agents/sales/strategist-agent.ts";
import { closerBrainFromEnv } from "../../src/mastra/agents/sales/closer-agent.ts";
import { outreachBrainFromEnv } from "../../src/mastra/agents/sales/outreach-agent.ts";
import { qualifierBrainFromEnv } from "../../src/mastra/agents/sales/qualifier-agent.ts";
import { runResearchCycle } from "./research.ts";
import { runCalendarSync } from "../../supabase/functions/_shared/googleCalendar.ts";
import { budgetGate, usageRecorder } from "./usage.ts";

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
  let email: EmailProvider; let payments: PaymentProvider; let social: SocialProvider | null = null;
  if (env("GROWTH_SIMULATED_PROVIDERS") === "1") {
    assertSimulationAllowed(env);
    email = new SimulatedEmailProvider(db);
    payments = new SimulatedPaymentProvider(env("APP_URL")!);
    social = new SimulatedSocialProvider(db);
    console.warn("[conductor] SIMULATED providers: QA only, nothing reaches real customers");
  } else {
    email = new GmailEmailProvider(db, { clientId: env("GOOGLE_CLIENT_ID") ?? "", clientSecret: env("GOOGLE_CLIENT_SECRET") ?? "" });
    const stripe = new StripeConnectPaymentProvider(env("STRIPE_SECRET_KEY") ?? "", async (companyId) => {
      const { data } = await db.from("payment_merchant_accounts").select("stripe_account_id").eq("company_id", companyId).eq("status", "active").maybeSingle();
      return data?.stripe_account_id ?? null;
    }, { success: `${env("APP_URL")}/da/betalt`, cancel: `${env("APP_URL")}/da/betaling-afbrudt` });
    stripe.openSessions = async (companyId, invoiceId) => {
      const { data, error } = await db.from("invoice_payment_references").select("stripe_checkout_session_id")
        .eq("company_id", companyId).eq("invoice_id", invoiceId).is("consumed_at", null)
        .gt("expires_at", new Date().toISOString()).not("stripe_checkout_session_id", "is", null);
      if (error) throw new Error(`open checkout lookup: ${error.message}`);
      return (data ?? []).map((r) => r.stripe_checkout_session_id as string);
    };
    payments = stripe;
    const metaKey = env("META_TOKEN_ENCRYPTION_KEY");
    // Facebook/Instagram replies need the Page token, stored encrypted per Page.
    if (metaKey) social = new MetaSocialProvider(db, async (companyId, platform, accountId) => {
      const q = db.from("meta_pages").select("page_id,page_access_token_ciphertext,page_token_iv").eq("company_id", companyId);
      const { data } = platform === "facebook" ? await q.eq("page_id", accountId) : await q;
      // Instagram goes through the Page it is linked to; with several Pages we cannot tell which.
      if (!data || data.length !== 1 || !data[0].page_access_token_ciphertext || !data[0].page_token_iv) throw new Error(`no single connected Page for ${platform}`);
      return { pageId: data[0].page_id, token: await decryptMetaToken(data[0].page_access_token_ciphertext, data[0].page_token_iv, metaKey) };
    }, env("META_GRAPH_VERSION") ?? "v26.0");
  }
  console.log(`[conductor] social replies: ${social ? social.name : "not connected"}`);
  // The closer is led by a language model when one is configured; otherwise
  // the deterministic closer answers and every run records that it did.
  const closer = closerBrainFromEnv(process.env);
  if (closer.brain) console.log(`[conductor] AI closer: ${closer.reason}`);
  else console.warn(`[conductor] AI closer not configured, deterministic fallback only: ${closer.reason}`);
  const outreach = outreachBrainFromEnv(process.env);
  const usage = usageRecorder(db, env);
  const ports: ConductorPorts = {
    db, email, payments, appUrl: env("APP_URL")!, worker, now: () => new Date(),
    randomToken: () => randomBytes(32).toString("base64url"),
    sha256Hex: async (s) => createHash("sha256").update(s).digest("hex"),
    brain: closer.brain,
    social,
    outreach: outreach.brain,
    usage,
    aiAllowed: budgetGate(db),
  };
  loop = runLoop(ports, status, { pollMs: Math.max(100, Number(env("CONDUCTOR_POLL_MS") ?? 250)), signal: abort.signal, concurrency: Number(env("CONDUCTOR_CONCURRENCY") ?? 5) })
    .catch((e) => { status.state = "error"; status.last_error = (e as Error).message; });
  // Learning once an hour: propose, evaluate and watch playbook experiments.
  const strategist = strategyBrainFromEnv(process.env);
  console.log(`[conductor] strategist: ${strategist.brain ? strategist.reason : `deterministic plan only (${strategist.reason})`}`);
  const strategize = () => runStrategyCycle(db, strategist.brain, new Date(), usage).catch((e) => { status.last_error = `strategy: ${(e as Error).message}`; });
  void strategize();
  const learn = () => { void strategize(); return runLearningCycle(db).catch((e) => { status.last_error = `learning: ${(e as Error).message}`; }); };
  const timer = setInterval(learn, 3_600_000);
  abort.signal.addEventListener("abort", () => clearInterval(timer));
  // Google Calendar: busy times in, booked/cancelled meetings out, every 5 minutes.
  if (env("GOOGLE_CLIENT_ID") && env("GROWTH_SIMULATED_PROVIDERS") !== "1") {
    const google = { clientId: env("GOOGLE_CLIENT_ID")!, clientSecret: env("GOOGLE_CLIENT_SECRET") ?? "" };
    const cal = setInterval(() => void runCalendarSync(db, google).then((r) => { if (r.errors.length) status.last_error = `calendar: ${r.errors[0]}`; })
      .catch((e) => { status.last_error = `calendar: ${(e as Error).message}`; }), 300_000);
    abort.signal.addEventListener("abort", () => clearInterval(cal));
  }
  if (env("GROWTH_RESEARCH_IN_WORKER") === "1") {
    const qualifier = qualifierBrainFromEnv(process.env);
    console.log(`[conductor] research in worker; qualifier: ${qualifier.brain ? qualifier.reason : `rules only (${qualifier.reason})`}`);
    let researching = false;
    const research = setInterval(() => {
      if (researching) return;
      researching = true;
      void runResearchCycle(db, qualifier.brain, async (e) => usage({ ...e, agent: "lead-qualifier", channel: "research" }), env)
        .catch((e) => { status.last_error = `research: ${(e as Error).message}`; }).finally(() => { researching = false; });
    }, Math.max(60_000, Number(env("RESEARCH_INTERVAL_MS") ?? 300_000)));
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
