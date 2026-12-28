import { describe, expect, it, vi } from 'vitest';
import { createFakeWebhookDb } from './helpers/fakeWebhookDb';
import { processPaymentEvent, hashPaymentReference, type CheckoutEvent } from '../../supabase/functions/stripe-payment-webhook/process.ts';
import { claimWebhookReceipt, settleWebhookReceipt, RECEIPT_LEASE_MS } from '../../supabase/functions/_shared/webhookReceipt.ts';

const INVOICE = { reference_id: 'ref-1', company_id: 'co-1', invoice_id: 'inv-1', amount: 1000 };

function paidCheckout(id = 'evt_1'): CheckoutEvent {
  return {
    id, type: 'checkout.session.completed', created: 1_765_000_000, account: 'acct_co1',
    data: { object: { id: 'cs_1', metadata: { invoice_payment_reference: 'tok' }, payment_status: 'paid', amount_total: 100_000, payment_intent: 'pi_1' } },
  };
}

/** A payment backend that behaves like the real RPCs: idempotent on the key, reference consumed once. */
function paymentBackend(opts: { failRegister?: number; throwRegister?: number } = {}) {
  const payments = new Map<string, { company_id: string }>();
  let consumed = false;
  let registerFailures = opts.failRegister ?? 0;
  let registerThrows = opts.throwRegister ?? 0;
  const db = createFakeWebhookDb({
    resolve_invoice_payment_reference: async (args) => {
      expect(args.p_token_hash).toBe(await hashPaymentReference('tok'));
      return { data: consumed ? [] : [INVOICE] };
    },
    register_invoice_payment_service: (args) => {
      if (registerThrows > 0) { registerThrows--; throw new TypeError('fetch failed'); }
      if (registerFailures > 0) { registerFailures--; return { error: { message: 'could not serialize access' } }; }
      const key = String(args.p_idempotency_key);
      const replay = payments.has(key);
      payments.set(key, { company_id: String(args.p_company_id) });
      return { data: { payment_id: 'pay-1', idempotent_replay: replay } };
    },
    consume_invoice_payment_reference: () => { consumed = true; return { data: null }; },
    settle_invoice_checkout: () => ({ data: null }),
  });
  db.tables.payments = [];
  db.tables.payment_merchant_accounts = [{ company_id: 'co-1', stripe_account_id: 'acct_co1', status: 'active', charges_enabled: true }];
  const syncPayments = () => {
    db.tables.payments = [...payments.entries()].map(([idempotency_key, p]) => ({ id: 'pay-1', idempotency_key, ...p }));
  };
  return { db, payments, syncPayments };
}

const alert = () => vi.fn(async () => undefined);

describe('stripe-payment-webhook: a failed delivery is processed again on retry', () => {
  it('registers the payment on the retry after the first attempt failed', async () => {
    const { db, payments } = paymentBackend({ failRegister: 1 });
    const first = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(first.status).toBe(500);

    const retry = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(retry.status).toBe(200);
    expect(retry.body.status).toBe('processed');
    expect(payments.size).toBe(1);
    expect(db.receipt('stripe', 'evt_1')?.status).toBe('processed');
  });

  it('marks the receipt failed and answers 500 when the payment call throws, then recovers', async () => {
    const { db, payments } = paymentBackend({ throwRegister: 1 });
    const first = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(first.status).toBe(500);
    expect(db.receipt('stripe', 'evt_1')?.status).toBe('failed');

    const retry = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(retry.status).toBe(200);
    expect(payments.size).toBe(1);
  });

  it('does not register twice when a processed event is delivered again', async () => {
    const { db } = paymentBackend();
    expect((await processPaymentEvent(paidCheckout(), { db, alert: alert() })).status).toBe(200);
    const again = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(again.status).toBe(200);
    expect(again.body.status).toBe('duplicate');
    expect(db.rpcCalls.filter((c) => c.name === 'register_invoice_payment_service')).toHaveLength(1);
  });

  it('answers non-2xx while another delivery of the same event is still running', async () => {
    const { db } = paymentBackend();
    db.tables.provider_webhook_receipts.push({
      id: 'running', provider: 'stripe', external_event_id: 'evt_1', status: 'received', received_at: new Date().toISOString(),
    });
    const concurrent = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(concurrent.status).toBe(409);
    expect(db.rpcCalls.filter((c) => c.name === 'register_invoice_payment_service')).toHaveLength(0);
  });

  it('takes over an attempt that died mid-processing once its lease has expired', async () => {
    const { db, payments } = paymentBackend();
    db.tables.provider_webhook_receipts.push({
      id: 'dead', provider: 'stripe', external_event_id: 'evt_1', status: 'received',
      received_at: new Date(Date.now() - RECEIPT_LEASE_MS - 1000).toISOString(),
    });
    const takeover = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(takeover.status).toBe(200);
    expect(payments.size).toBe(1);
    expect(db.receipt('stripe', 'evt_1')?.status).toBe('processed');
  });

  it('settles as processed, not unresolved, when the payment was already registered before a crash', async () => {
    // Attempt 1 registers the payment and consumes the reference, then the
    // final receipt update fails (the process dies before marking processed).
    const { db, payments, syncPayments } = paymentBackend();
    const first = processPaymentEvent(paidCheckout(), { db, alert: alert() });
    await first.catch(() => undefined);
    // Simulate the crash: put the receipt back to an expired "received".
    const receipt = db.receipt('stripe', 'evt_1')!;
    receipt.status = 'received';
    receipt.received_at = new Date(Date.now() - RECEIPT_LEASE_MS - 1000).toISOString();
    syncPayments();

    const retry = await processPaymentEvent(paidCheckout(), { db, alert: alert() });
    expect(retry.status).toBe(200);
    expect(db.receipt('stripe', 'evt_1')?.status).toBe('processed');
    expect(payments.size).toBe(1);
  });
});

describe('claimWebhookReceipt', () => {
  it('lets exactly one of two concurrent retries re-claim a failed receipt', async () => {
    const db = createFakeWebhookDb();
    db.tables.provider_webhook_receipts.push({ id: 'r1', provider: 'meta', external_event_id: 'e', status: 'failed', received_at: new Date().toISOString() });
    const [a, b] = await Promise.all([
      claimWebhookReceipt(db, { provider: 'meta', externalEventId: 'e', payload: {} }),
      claimWebhookReceipt(db, { provider: 'meta', externalEventId: 'e', payload: {} }),
    ]);
    expect([a.kind, b.kind].sort()).toEqual(['claimed', 'in_progress']);
  });

  it('treats unresolved and ignored as final', async () => {
    for (const status of ['processed', 'unresolved', 'ignored']) {
      const db = createFakeWebhookDb();
      db.tables.provider_webhook_receipts.push({ id: 'r1', provider: 'stripe', external_event_id: 'e', status, received_at: '2020-01-01T00:00:00.000Z' });
      expect(await claimWebhookReceipt(db, { provider: 'stripe', externalEventId: 'e', payload: {} })).toEqual({ kind: 'duplicate', status });
    }
  });
});

import { processSubscriptionEvent, type LiveSubscription } from '../../supabase/functions/stripe-subscription-webhook/process.ts';
import { deliveryStatus, processMetaLeadPayload } from '../../supabase/functions/meta-lead-webhook/process.ts';

describe('stripe-subscription-webhook: retries and ordering', () => {
  const subEvent = (id: string, type = 'customer.subscription.updated') => ({ id, type, data: { object: { id: 'sub_1', metadata: { company_id: 'co-1' } } } });
  function setup(live: () => LiveSubscription, companyUpdateFailures = 0) {
    const db = createFakeWebhookDb();
    db.tables.companies = [{ id: 'co-1', subscription_status: 'trialing' }];
    let failures = companyUpdateFailures;
    const from = db.from;
    db.from = (table: string) => {
      if (table === 'companies' && failures > 0) {
        const b = from(table);
        const update = b.update;
        b.update = (row: Record<string, unknown>) => { if (failures-- > 0) db.failNextUpdate.companies = 'connection reset'; return update(row); };
        return b;
      }
      return from(table);
    };
    return { db, retrieveSubscription: async () => live() };
  }
  const liveSub = (status: string): LiveSubscription => ({ id: 'sub_1', status, customer: 'cus_1', items: { data: [{ quantity: 4 }] } });

  it('syncs the subscription on Stripe’s retry after a failed company update', async () => {
    const { db, retrieveSubscription } = setup(() => liveSub('active'), 1);
    const first = await processSubscriptionEvent(subEvent('evt_s1'), { db, retrieveSubscription, alert: alert() });
    expect(first.status).toBe(500);
    expect(db.tables.companies[0].subscription_status).toBe('trialing');

    const retry = await processSubscriptionEvent(subEvent('evt_s1'), { db, retrieveSubscription, alert: alert() });
    expect(retry.status).toBe(200);
    expect(db.tables.companies[0]).toMatchObject({ subscription_status: 'active', purchased_seats: 4 });
  });

  it('a late, older event cannot regress the stored state (live re-fetch)', async () => {
    let current = liveSub('canceled');
    const { db, retrieveSubscription } = setup(() => current);
    await processSubscriptionEvent(subEvent('evt_new', 'customer.subscription.deleted'), { db, retrieveSubscription, alert: alert() });
    // The older "updated" event arrives last; Stripe still says canceled.
    await processSubscriptionEvent(subEvent('evt_old'), { db, retrieveSubscription, alert: alert() });
    expect(db.tables.companies[0].subscription_status).toBe('canceled');
    current = liveSub('active');
    expect((await processSubscriptionEvent(subEvent('evt_old'), { db, retrieveSubscription, alert: alert() })).body.status).toBe('duplicate');
  });

  it('settles a non-subscription checkout as ignored instead of leaving it open', async () => {
    const { db, retrieveSubscription } = setup(() => liveSub('active'));
    const result = await processSubscriptionEvent({ id: 'evt_pay', type: 'checkout.session.completed', data: { object: { mode: 'payment' } } }, { db, retrieveSubscription, alert: alert() });
    expect(result.status).toBe(200);
    expect(db.receipt('stripe_subscription', 'evt_pay')?.status).toBe('ignored');
  });
});

describe('meta-lead-webhook: a failed lead is delivered again', () => {
  const payload = { entry: [{ id: 'page-1', changes: [{ field: 'leadgen', value: { leadgen_id: 'lead-1', page_id: 'page-1' } }] }] };
  function setup(graphFailures: number, sourceError = false) {
    const ingested = new Set<string>();
    const db = createFakeWebhookDb({
      ingest_meta_lead: (args) => { ingested.add(String(args.p_external_lead_id)); return { data: { lead_id: 'c-1' } }; },
    });
    const from = db.from;
    db.from = (table: string) => {
      if (table !== 'meta_webhook_sources') return from(table);
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => sourceError
        ? { data: null, error: { message: 'timeout' } }
        : { data: { company_id: 'co-1', ad_account_id: 'acc-1', meta_connections: { access_token_ciphertext: 'c', token_iv: 'i', status: 'connected' } }, error: null } };
      return chain;
    };
    let failures = graphFailures;
    const fetchLead = async () => {
      if (failures-- > 0) throw new Error('Meta HTTP 503');
      return { id: 'lead-1', field_data: [{ name: 'email', values: ['a@b.dk'] }, { name: 'full_name', values: ['Ane Ørsted'] }] };
    };
    return { db, fetchLead, ingested };
  }

  it('answers non-2xx when a lead fails, and ingests it once on the redelivery', async () => {
    const { db, fetchLead, ingested } = setup(1);
    const first = await processMetaLeadPayload(payload, { db, fetchLead });
    expect(deliveryStatus(first)).toBe(500);
    const retry = await processMetaLeadPayload(payload, { db, fetchLead });
    expect(retry[0].status).toBe('processed');
    expect(deliveryStatus(retry)).toBe(200);
    expect(ingested.size).toBe(1);
    const again = await processMetaLeadPayload(payload, { db, fetchLead });
    expect(again[0].status).toBe('duplicate');
    expect(db.rpcCalls.filter((c) => c.name === 'ingest_meta_lead')).toHaveLength(1);
  });

  it('does not treat a database error on the page lookup as an unknown page', async () => {
    const { db, fetchLead } = setup(0, true);
    const outcomes = await processMetaLeadPayload(payload, { db, fetchLead });
    expect(outcomes[0].status).toBe('failed');
    expect(deliveryStatus(outcomes)).toBe(500);
  });
});

describe('follow-ups from the independent verification', () => {
  it('alerts when a paid checkout ends unresolved because its reference expired before the retry', async () => {
    const db = createFakeWebhookDb({
      resolve_invoice_payment_reference: () => ({ data: [] }),
    });
    db.tables.payments = [];
    db.tables.provider_webhook_receipts.push({ id: 'r', provider: 'stripe', external_event_id: 'evt_1', status: 'failed', received_at: new Date().toISOString() });
    const notify = alert();
    const result = await processPaymentEvent(paidCheckout(), { db, alert: notify });
    expect(result.status).toBe(202);
    expect(db.receipt('stripe', 'evt_1')?.status).toBe('unresolved');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('sends one critical alert per event, not one per Stripe retry', async () => {
    const { db } = paymentBackend({ failRegister: 5 });
    const notify = alert();
    for (let i = 0; i < 5; i++) expect((await processPaymentEvent(paidCheckout(), { db, alert: notify })).status).toBe(500);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('settles a lead from a disconnected Meta page as final instead of failing every redelivery', async () => {
    const db = createFakeWebhookDb({ ingest_meta_lead: () => ({ data: {} }) });
    const from = db.from;
    db.from = (table: string) => {
      if (table !== 'meta_webhook_sources') return from(table);
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { company_id: 'co-1', ad_account_id: 'a', meta_connections: { access_token_ciphertext: 'c', token_iv: 'i', status: 'disconnected' } }, error: null }) };
      return chain;
    };
    const payload = { entry: [{ id: 'p', changes: [{ field: 'leadgen', value: { leadgen_id: 'l', page_id: 'p' } }] }] };
    const fetchLead = vi.fn();
    const first = await processMetaLeadPayload(payload, { db, fetchLead });
    expect(first[0].status).toBe('unresolved_connection');
    expect(deliveryStatus(first)).toBe(200);
    expect((await processMetaLeadPayload(payload, { db, fetchLead }))[0].status).toBe('duplicate');
    expect(fetchLead).not.toHaveBeenCalled();
  });

  it('a worker whose claim was taken over cannot overwrite the new outcome', async () => {
    const db = createFakeWebhookDb();
    const old = new Date(Date.now() - RECEIPT_LEASE_MS - 1000);
    const a = await claimWebhookReceipt(db, { provider: 'stripe', externalEventId: 'e', payload: {}, now: old });
    const b = await claimWebhookReceipt(db, { provider: 'stripe', externalEventId: 'e', payload: {} });
    expect(a.kind).toBe('claimed'); expect(b.kind).toBe('claimed');
    if (a.kind !== 'claimed' || b.kind !== 'claimed') return;
    expect(await settleWebhookReceipt(db, b, 'processed')).toBe(true);
    expect(await settleWebhookReceipt(db, a, 'failed', { error: 'late' })).toBe(false);
    expect(db.receipt('stripe', 'e')?.status).toBe('processed');
  });
});
