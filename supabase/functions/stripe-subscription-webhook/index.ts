// Onboarding 3/7: AI Agency Danmark's own seat-subscription billing had NO
// webhook at all — subscription status/seat count were only ever synced by
// check-subscription polling Stripe on page load / every 60s. That means:
//   - a cancellation, payment failure, or seat-quantity change in Stripe
//     wasn't reflected until the next time someone happened to load a page
//     that polls (could be minutes, could be never if nobody's logged in)
//   - nothing durable recorded *why* a subscription changed, for support/audit
// (stripe-payment-webhook exists, but it's scoped to a different feature —
// customers paying AI Agency Danmark's *own customers'* invoices via
// invoice_payment_reference metadata; it explicitly ignores everything else.)
//
// This reuses the same idempotency table (provider_webhook_receipts, unique
// on (provider, external_event_id)) and critical-alert pattern as
// stripe-payment-webhook, per "reuse the existing architecture."
//
// Order-of-delivery safety: rather than trusting the subscription object
// embedded in whatever event arrived (which could be stale if Stripe
// retries/reorders delivery), every handler re-fetches the subscription
// live from Stripe before writing — so an out-of-order webhook can't
// regress the stored state to something older than what's already synced.

import { withSentry } from "../_shared/sentry.ts";
import { normalizeInvoiceEvent, resolveCurrentSubscription } from "../_shared/stripeBilling.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { sendCriticalAlert } from "../_shared/criticalAlert.ts";
import { HANDLED_EVENTS, processSubscriptionEvent, type LiveSubscription, type SubscriptionEvent } from "./process.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Deno.serve(withSentry("stripe-subscription-webhook", async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const signature = req.headers.get("stripe-signature");
  const webhookSecret = Deno.env.get("STRIPE_SUBSCRIPTION_WEBHOOK_SECRET");
  if (!signature || !webhookSecret) return json({ error: "Webhook signature unavailable" }, 401);

  const raw = await req.text();
  const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY");
  if (!stripeSecretKey) return json({ error: "STRIPE_SECRET_KEY not configured" }, 500);
  const stripe = new Stripe(stripeSecretKey, { apiVersion: "2025-08-27.basil" });

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(raw, signature, webhookSecret);
  } catch {
    return json({ error: "Invalid signature" }, 401);
  }

  // Basil moved an invoice's subscription; one-off invoices are not ours.
  const normalized = normalizeInvoiceEvent(event);
  if (!normalized) return json({ received: true, ignored: true });
  event = normalized;

  if (!HANDLED_EVENTS.has(event.type)) return json({ received: true, ignored: true });

  const db = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const result = await processSubscriptionEvent(event as unknown as SubscriptionEvent, {
    db,
    retrieveSubscription: async (id): Promise<LiveSubscription> => await resolveCurrentSubscription(stripe, id),
    alert: sendCriticalAlert,
  });
  return json(result.body, result.status);
}));
