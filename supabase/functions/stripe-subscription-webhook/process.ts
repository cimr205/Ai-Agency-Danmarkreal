// Business logic of stripe-subscription-webhook, after the Stripe signature
// has been verified in index.ts. Kept free of URL imports so it can be tested.

import { subscriptionSeats } from "../_shared/stripeBilling.ts";
import { claimWebhookReceipt, settleWebhookReceipt } from "../_shared/webhookReceipt.ts";

export interface WebhookResult { status: number; body: Record<string, unknown> }

export const HANDLED_EVENTS = new Set([
  "checkout.session.completed",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
]);

type IdOrObject = string | { id: string } | null | undefined;
const idOf = (value: IdOrObject) => typeof value === "string" ? value : value?.id ?? null;

export interface SubscriptionEvent {
  id: string;
  type: string;
  // deno-lint-ignore no-explicit-any
  data: { object: any };
}

export interface LiveSubscription {
  id: string;
  status: string;
  customer: IdOrObject;
  metadata?: Record<string, string> | null;
  trial_end?: number | null;
  items: { data: Array<{ quantity?: number | null }> };
}

interface SubscriptionDeps {
  // deno-lint-ignore no-explicit-any
  db: any;
  retrieveSubscription: (id: string) => Promise<LiveSubscription>;
  alert: (alert: { severity: "critical"; source: string; message: string; companyId?: string; context?: Record<string, unknown> }) => Promise<unknown>;
}

export async function processSubscriptionEvent(event: SubscriptionEvent, { db, retrieveSubscription, alert }: SubscriptionDeps): Promise<WebhookResult> {
  if (!HANDLED_EVENTS.has(event.type)) return { status: 200, body: { received: true, ignored: true } };

  // Idempotency: a delivery of an event whose outcome is final is a no-op.
  // A failed or abandoned earlier attempt is re-claimed and processed again;
  // that is safe because the write below always uses the live subscription.
  const claim = await claimWebhookReceipt(db, { provider: "stripe_subscription", externalEventId: event.id, payload: event });
  if (claim.kind === "duplicate") return { status: 200, body: { received: true, status: "duplicate" } };
  if (claim.kind === "in_progress") return { status: 409, body: { received: true, status: "in_progress" } };

  let companyIdForLog: string | undefined;
  try {
    let subscriptionId: string | null = null;
    let companyIdHint: string | null = null;
    const object = event.data.object;

    if (event.type === "checkout.session.completed") {
      if (object.mode !== "subscription") {
        await settleWebhookReceipt(db, claim, "ignored", { error: "Not a subscription checkout" });
        return { status: 200, body: { received: true, ignored: true } };
      }
      subscriptionId = idOf(object.subscription);
      companyIdHint = object.metadata?.company_id ?? null;
    } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
      subscriptionId = object.id;
      companyIdHint = object.metadata?.company_id ?? null;
    } else if (event.type === "invoice.payment_failed") {
      subscriptionId = idOf(object.subscription);
    }

    if (!subscriptionId) {
      await settleWebhookReceipt(db, claim, "unresolved", { error: "No subscription id on event" });
      return { status: 202, body: { received: true, status: "unresolved" } };
    }

    // Always re-fetch live — never trust the embedded payload for the
    // write, so a delayed/reordered webhook can't stomp newer state.
    const sub = await retrieveSubscription(subscriptionId);
    const companyId = companyIdHint ?? sub.metadata?.company_id ?? null;

    let company: { id: string } | null = null;
    if (companyId) {
      const { data, error } = await db.from("companies").select("id").eq("id", companyId).maybeSingle();
      if (error) throw new Error(`Company lookup failed: ${error.message}`);
      company = data;
    }
    const customerId = idOf(sub.customer);
    if (!company && customerId) {
      const { data, error } = await db.from("companies").select("id").eq("stripe_customer_id", customerId).maybeSingle();
      if (error) throw new Error(`Company lookup failed: ${error.message}`);
      company = data;
    }
    if (!company) {
      await settleWebhookReceipt(db, claim, "unresolved", { error: `No company found for subscription ${sub.id}` });
      return { status: 202, body: { received: true, status: "unresolved" } };
    }
    companyIdForLog = company.id;

    const quantity = subscriptionSeats(sub);
    const trialEndsAt = sub.trial_end ? new Date(sub.trial_end * 1000).toISOString() : null;

    const { error: updateError } = await db.from("companies").update({
      stripe_subscription_id: sub.id,
      subscription_status: sub.status,
      purchased_seats: sub.status === "active" ? quantity : undefined,
      trial_ends_at: trialEndsAt ?? undefined,
    }).eq("id", company.id);
    if (updateError) throw new Error(`Failed to sync subscription status for company: ${updateError.message}`);

    // Activation event — log once per company, not on every subsequent
    // renewal/update ping. Best-effort: never let analytics fail the webhook.
    if (["active", "trialing"].includes(sub.status)) {
      try {
        const { data: already } = await db
          .from("product_events")
          .select("id")
          .eq("company_id", company.id)
          .eq("event_name", "subscription_activated")
          .limit(1);
        if (!already?.length) {
          await db.from("product_events").insert({ company_id: company.id, event_name: "subscription_activated" });
        }
      } catch { /* analytics must never break the webhook */ }
    }

    await settleWebhookReceipt(db, claim, "processed", { companyId: company.id });
    return { status: 200, body: { received: true, status: "processed" } };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try { await settleWebhookReceipt(db, claim, "failed", { error: message, companyId: companyIdForLog }); } catch (settleError) {
      console.error("Receipt could not be marked failed; the lease will expire instead", settleError);
    }
    if (!claim.retry) await alert({
      severity: "critical",
      source: "stripe-subscription-webhook",
      message: `Subscription webhook failed (Stripe will retry): ${message}`,
      companyId: companyIdForLog,
      context: { stripe_event_id: event.id, event_type: event.type },
    });
    return { status: 500, body: { error: "Subscription sync failed" } };
  }
}
