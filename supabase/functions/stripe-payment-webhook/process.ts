// Business logic of stripe-payment-webhook, after the Stripe signature has
// been verified in index.ts. Kept free of URL imports so it can be tested.

import { claimWebhookReceipt, settleWebhookReceipt } from "../_shared/webhookReceipt.ts";
import { majorUnits, type AccountUpdatedEvent, amountProblem, applyAccountUpdated, paymentAccountProblem } from "../_shared/stripeConnect.ts";

export interface WebhookResult { status: number; body: Record<string, unknown> }

export interface CheckoutEvent {
  id: string;
  type: string;
  created: number;
  /** Set by Stripe when the event happened on a connected account. */
  account?: string | null;
  data: { object: {
    id: string;
    metadata?: Record<string, string> | null;
    payment_status?: string | null;
    amount_total?: number | null;
    currency?: string | null;
    payment_intent?: string | { id: string } | null;
    charges_enabled?: boolean;
    details_submitted?: boolean;
    /** Charge and dispute events. */
    amount?: number | null;
    amount_refunded?: number | null;
    reason?: string | null;
  } };
}

interface PaymentDeps {
  // deno-lint-ignore no-explicit-any
  db: any;
  alert: (alert: { severity: "critical"; source: string; message: string; companyId?: string; context?: Record<string, unknown> }) => Promise<unknown>;
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((value) => value.toString(16).padStart(2, "0")).join("");
export const hashPaymentReference = async (value: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

export async function processPaymentEvent(event: CheckoutEvent, { db, alert }: PaymentDeps): Promise<WebhookResult> {
  if (event.type === "account.updated") return await applyAccountUpdated(db, event as unknown as AccountUpdatedEvent);
  if (event.type === "charge.refunded" || event.type === "charge.dispute.created") return await reportMoneyBack(event, { db, alert });
  // Delayed methods (bank debits) complete unpaid and succeed in a later event.
  const delayedFailed = event.type === "checkout.session.async_payment_failed";
  if (!delayedFailed && event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return { status: 200, body: { received: true, ignored: true } };

  const claim = await claimWebhookReceipt(db, { provider: "stripe", externalEventId: event.id, payload: event });
  if (claim.kind === "duplicate") return { status: 200, body: { received: true, status: "duplicate" } };
  // Another delivery of this event is running right now. Answer non-2xx so
  // Stripe retries later instead of treating the event as delivered.
  if (claim.kind === "in_progress") return { status: 409, body: { received: true, status: "in_progress" } };

  const session = event.data.object;
  const idempotencyKey = `stripe:${event.id}`;
  let companyId: string | undefined;
  const unresolved = async (error: string): Promise<WebhookResult> => {
    await settleWebhookReceipt(db, claim, "unresolved", { error, companyId });
    // Money was taken but cannot be matched to an invoice (e.g. the payment
    // reference expired before Stripe's retry): a person must register it.
    if (session.payment_status === "paid") {
      await alert({ severity: "critical", source: "stripe-payment-webhook", message: `Paid Stripe checkout could not be registered automatically: ${error}`, companyId, context: { stripe_event_id: event.id, checkout_session_id: session.id } });
    }
    return { status: 202, body: { received: true, status: "unresolved" } };
  };

  // Releases the invoice's payment link once the session's outcome is final.
  const settleLink = async () => {
    const { error } = await db.rpc("settle_invoice_checkout", { _session_id: session.id });
    if (error) throw new Error(`Payment link could not be settled: ${error.message}`);
  };

  const registerJourneyPayment = async (): Promise<WebhookResult> => {
    const meta = session.metadata!;
    companyId = meta.company_id;
    // Metadata on a connected account is written by its owner: only trust it for that owner's company.
    const problem = await paymentAccountProblem(db, meta.company_id, event.account);
    if (problem) return await unresolved(problem);
    const { data: inv, error: invError } = await db.from("invoices").select("id,company_id,status,currency").eq("id", meta.invoice_id).eq("company_id", meta.company_id).maybeSingle();
    if (invError) throw new Error(`Invoice lookup failed: ${invError.message}`);
    if (!inv) return await unresolved("Invoice not found for the company");
    // A link asks for what is still owed, which can be less than the total.
    // A redelivery of an already registered session finds nothing owed, so it
    // is compared with what that registration recorded.
    const key = `${event.account}:${session.id}`;
    const { data: registered, error: registeredError } = await db.from("payments").select("amount").eq("company_id", meta.company_id).eq("idempotency_key", key).maybeSingle();
    if (registeredError) throw new Error(`Payment lookup failed: ${registeredError.message}`);
    let due = registered ? Number(registered.amount) : NaN;
    if (!registered) {
      const { data: outstanding, error: dueError } = await db.rpc("invoice_outstanding", { _invoice_id: inv.id });
      if (dueError) throw new Error(`Balance lookup failed: ${dueError.message}`);
      due = Number(outstanding);
    }
    const mismatch = amountProblem(session, { amount: due, currency: inv.currency });
    if (mismatch) return await unresolved(mismatch);
    // Same key the conductor's reconciliation uses, so a payment is registered once whichever arrives first.
    const { data, error } = await db.rpc("register_invoice_payment_service", {
      p_company_id: meta.company_id, p_invoice_id: inv.id, p_amount: due, p_payment_method: "stripe",
      p_paid_at: new Date(event.created * 1000).toISOString(), p_idempotency_key: key,
      p_external_reference: key, p_metadata: { provider: "stripe", event_id: event.id, checkout_session_id: session.id, connected_account: event.account },
    });
    if (error?.code === "22003") return await unresolved("Payment is larger than the invoice's remaining balance");
    if (error) throw new Error(`Payment registration failed: ${error.message}`);
    await settleLink();
    await settleWebhookReceipt(db, claim, "processed", { companyId });
    return { status: 200, body: { received: true, status: "processed", result: data } };
  };

  try {
    const reference = session.metadata?.invoice_payment_reference;
    if (session.payment_status !== "paid") {
      // A bank debit settles days later: keep the link's reference until Stripe
      // reports the outcome, and release it if the payment fails.
      if (reference) {
        const until = new Date(Date.now() + (delayedFailed ? 0 : 14 * 86_400_000)).toISOString();
        const { error } = await db.from("invoice_payment_references").update({ expires_at: until })
          .eq("token_hash", await hashPaymentReference(reference)).eq("stripe_checkout_session_id", session.id);
        if (error) throw new Error(`Payment reference update failed: ${error.message}`);
      }
      if (delayedFailed) await settleLink();
      return await unresolved("Checkout session is not paid");
    }
    // Links the sales journey sends carry the invoice instead of a reference token.
    if (!reference && session.metadata?.invoice_id && session.metadata?.company_id) return await registerJourneyPayment();
    if (!reference) return await unresolved("Missing invoice payment reference");

    const { data: resolved, error: resolveError } = await db.rpc("resolve_invoice_payment_reference", { p_token_hash: await hashPaymentReference(reference), p_session_id: session.id });
    if (resolveError) throw new Error(`Payment reference lookup failed: ${resolveError.message}`);
    if (!Array.isArray(resolved) || resolved.length !== 1) {
      // A retry of an attempt that registered the payment and consumed the
      // reference before dying finds no open reference: that is success.
      if (claim.retry) {
        const { data: existing, error: existingError } = await db.from("payments").select("id,company_id").eq("idempotency_key", idempotencyKey).maybeSingle();
        if (existingError) throw new Error(`Payment lookup failed: ${existingError.message}`);
        if (existing) {
          await settleLink();
          await settleWebhookReceipt(db, claim, "processed", { companyId: existing.company_id });
          return { status: 200, body: { received: true, status: "processed", result: { payment_id: existing.id, idempotent_replay: true } } };
        }
      }
      return await unresolved("Invalid, expired, consumed or ambiguous invoice payment reference");
    }
    const invoice = resolved[0] as { reference_id: string; company_id: string; invoice_id: string; amount: number };
    companyId = invoice.company_id;
    const accountProblem = await paymentAccountProblem(db, invoice.company_id, event.account);
    if (accountProblem) return await unresolved(accountProblem);
    const { data: issued, error: issuedError } = await db.from("invoices").select("currency").eq("id", invoice.invoice_id).eq("company_id", invoice.company_id).maybeSingle();
    if (issuedError) throw new Error(`Invoice lookup failed: ${issuedError.message}`);
    const mismatch = amountProblem(session, { amount: Number(invoice.amount), currency: issued?.currency });
    if (mismatch) return await unresolved(mismatch);

    const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    const { data, error } = await db.rpc("register_invoice_payment_service", {
      p_company_id: invoice.company_id, p_invoice_id: invoice.invoice_id, p_amount: Number(invoice.amount), p_payment_method: "stripe",
      p_paid_at: new Date(event.created * 1000).toISOString(), p_idempotency_key: idempotencyKey,
      p_external_reference: String(paymentIntent ?? session.id), p_metadata: { provider: "stripe", event_id: event.id, checkout_session_id: session.id },
    });
    if (error?.code === "22003") return await unresolved("Payment is larger than the invoice's remaining balance");
    if (error) throw new Error(`Payment registration failed: ${error.message}`);
    const { error: consumeError } = await db.rpc("consume_invoice_payment_reference", { p_reference_id: invoice.reference_id, p_company_id: invoice.company_id });
    if (consumeError) console.error("Payment reference consumption failed", consumeError);
    await settleLink();
    await settleWebhookReceipt(db, claim, "processed", { companyId });
    return { status: 200, body: { received: true, status: "processed", result: data } };

  } catch (cause) {
    // Any failure leaves the receipt "failed" and answers 500, so Stripe's
    // retry re-claims it. Every step above is safe to run again.
    const message = cause instanceof Error ? cause.message : String(cause);
    try { await settleWebhookReceipt(db, claim, "failed", { error: message, companyId }); } catch (settleError) {
      console.error("Receipt could not be marked failed; the lease will expire instead", settleError);
    }
    // Alert once per event; Stripe's later retries are visible as failed receipts.
    if (!claim.retry) {
      await alert({ severity: "critical", source: "stripe-payment-webhook", message: `Paid Stripe checkout not registered yet (Stripe will retry): ${message}`, companyId, context: { stripe_event_id: event.id } });
    }
    return { status: 500, body: { error: "Payment registration failed" } };
  }
}

/**
 * A refund or dispute takes back money the books show as received. The books
 * are not rewritten automatically: the owner is told and decides.
 */
async function reportMoneyBack(event: CheckoutEvent, { db, alert }: PaymentDeps): Promise<WebhookResult> {
  const claim = await claimWebhookReceipt(db, { provider: "stripe", externalEventId: event.id, payload: event });
  if (claim.kind === "duplicate") return { status: 200, body: { received: true, status: "duplicate" } };
  if (claim.kind === "in_progress") return { status: 409, body: { received: true, status: "in_progress" } };

  let companyId: string | undefined;
  try {
    const object = event.data.object;
    const disputed = event.type === "charge.dispute.created";
    const intent = typeof object.payment_intent === "string" ? object.payment_intent : object.payment_intent?.id;

    // A connected account belongs to one company; only its own rows are looked at.
    if (event.account) {
      const { data, error } = await db.from("payment_merchant_accounts").select("company_id").eq("stripe_account_id", event.account).maybeSingle();
      if (error) throw new Error(`Account lookup failed: ${error.message}`);
      companyId = data?.company_id;
    }
    let invoiceId: string | undefined;
    if (intent) {
      let query = db.from("payments").select("company_id,invoice_id").eq("external_reference", intent);
      if (companyId) query = query.eq("company_id", companyId);
      const { data, error } = await query.maybeSingle();
      if (error) throw new Error(`Payment lookup failed: ${error.message}`);
      companyId = companyId ?? data?.company_id;
      invoiceId = data?.invoice_id;
    }
    // Sales-journey links are booked under the session, but carry the invoice.
    if (!invoiceId && companyId && object.metadata?.invoice_id) {
      const { data, error } = await db.from("invoices").select("id").eq("id", object.metadata.invoice_id).eq("company_id", companyId).maybeSingle();
      if (error) throw new Error(`Invoice lookup failed: ${error.message}`);
      invoiceId = data?.id;
    }
    if (!companyId) {
      await settleWebhookReceipt(db, claim, "ignored", { error: "Not a tenant invoice payment" });
      return { status: 200, body: { received: true, ignored: true } };
    }

    const currency = String(object.currency ?? "dkk").toUpperCase();
    const amount = majorUnits(Number((disputed ? object.amount : object.amount_refunded) ?? 0), currency);
    const what = disputed ? "Kunden har gjort indsigelse mod en betaling" : "En betaling er refunderet";
    const { error } = await db.rpc("open_control_room_request", { _company_id: companyId, _request: {
      kind: "escalation", title: what, amount, currency,
      why: disputed
        ? "Stripe har åbnet en indsigelse. Besvar den i Stripe inden fristen. Fakturaen står stadig som betalt."
        : "Pengene er sendt retur i Stripe. Fakturaen står stadig som betalt; ret bogføringen, fx med en kreditnota.",
      data_basis: { invoice_id: invoiceId ?? null, payment_intent: intent ?? null, stripe_object: object.id, reason: object.reason ?? null },
      dedupe_key: `${disputed ? "dispute" : "refund"}:${object.id}:${amount}`,
    } });
    if (error) throw new Error(`Owner request failed: ${error.message}`);
    await alert({ severity: "critical", source: "stripe-payment-webhook", message: `${disputed ? "Payment disputed" : "Payment refunded"}: ${amount} ${currency}`, companyId, context: { stripe_event_id: event.id, invoice_id: invoiceId } });
    await settleWebhookReceipt(db, claim, "processed", { companyId });
    return { status: 200, body: { received: true, status: "processed" } };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    await settleWebhookReceipt(db, claim, "failed", { error: message, companyId }).catch((e: Error) => console.error("Receipt could not be marked failed", e));
    return { status: 500, body: { error: "Refund or dispute could not be recorded" } };
  }
}
