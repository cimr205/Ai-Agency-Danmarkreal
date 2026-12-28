/// <reference types="node" />
/**
 * The engine's providers, models and policy ports, shared by the always-on
 * service (main.ts) and the scheduled tick (supabase/functions/journey-tick),
 * so both send, charge and ask the owner in exactly the same way.
 */
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConductorPorts, EmailProvider, PaymentProvider, SocialProvider } from "../../supabase/functions/_shared/journey/conductor.ts";
import { decryptMetaToken } from "../../supabase/functions/_shared/metaToken.ts";
import {
  assertSimulationAllowed, GmailEmailProvider, MetaSocialProvider, SimulatedEmailProvider, SimulatedPaymentProvider, SimulatedSocialProvider,
  StripeConnectPaymentProvider,
} from "../../supabase/functions/_shared/journey/providers.ts";
import { closerBrainFromEnv } from "../../src/mastra/agents/sales/closer-agent.ts";
import { outreachBrainFromEnv } from "../../src/mastra/agents/sales/outreach-agent.ts";
import { budgetGate, usageRecorder } from "./usage.ts";

/** A provider that never answers must fail while the journey is still leased to us. */
const bounded: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(30_000) });

export function buildPorts(db: SupabaseClient, vars: Record<string, string | undefined>, worker: string) {
  const env = (k: string) => vars[k] || undefined;
  let email: EmailProvider; let payments: PaymentProvider; let social: SocialProvider | null = null;
  if (env("GROWTH_SIMULATED_PROVIDERS") === "1") {
    assertSimulationAllowed(env);
    email = new SimulatedEmailProvider(db);
    payments = new SimulatedPaymentProvider(env("APP_URL")!);
    social = new SimulatedSocialProvider(db);
    console.warn("[conductor] SIMULATED providers: QA only, nothing reaches real customers");
  } else {
    email = new GmailEmailProvider(db, { clientId: env("GOOGLE_CLIENT_ID") ?? "", clientSecret: env("GOOGLE_CLIENT_SECRET") ?? "" }, bounded);
    const stripe = new StripeConnectPaymentProvider(env("STRIPE_SECRET_KEY") ?? "", async (companyId) => {
      const { data } = await db.from("payment_merchant_accounts").select("stripe_account_id").eq("company_id", companyId).eq("status", "active").maybeSingle();
      return data?.stripe_account_id ?? null;
    }, { success: `${env("APP_URL")}/da/betalt`, cancel: `${env("APP_URL")}/da/betaling-afbrudt` }, bounded);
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
    }, env("META_GRAPH_VERSION") ?? "v26.0", bounded);
  }
  console.log(`[conductor] social replies: ${social ? social.name : "not connected"}`);
  // The closer is led by a language model when one is configured; otherwise
  // the deterministic closer answers and every run records that it did.
  const closer = closerBrainFromEnv(vars);
  if (closer.brain) console.log(`[conductor] AI closer: ${closer.reason}`);
  else console.warn(`[conductor] AI closer not configured, deterministic fallback only: ${closer.reason}`);
  const outreach = outreachBrainFromEnv(vars);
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
  return { ports, usage, closer, outreach };
}
