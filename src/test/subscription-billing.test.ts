import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createFakeWebhookDb } from './helpers/fakeWebhookDb';
import {
  assertOnlyCheckout, assertPricesExcludeVat, hasHadTrial, invoiceSubscriptionId, normalizeInvoiceEvent, prepareSubscriptionCheckout,
  resolveCurrentSubscription, selectRelevantSubscription, subscriptionPeriodEnd, subscriptionSeats,
  type BillingStripe, type BillingSubscription,
} from '../../supabase/functions/_shared/stripeBilling.ts';
import { processSubscriptionEvent } from '../../supabase/functions/stripe-subscription-webhook/process.ts';

const PERIOD_END = 1_798_761_600;

/** Basil shape: periods on the items, none on the subscription itself. */
const sub = (id: string, status: string, extra: Partial<BillingSubscription> = {}): BillingSubscription => ({
  id, status, created: 1000, customer: 'cus_1', metadata: { company_id: 'co-1' }, trial_start: null, trial_end: null,
  items: { data: [{ id: `si_${id}`, quantity: 4, current_period_end: PERIOD_END }] },
  ...extra,
});

const basilInvoice = (subscription: string | null) => ({
  id: 'in_1', object: 'invoice',
  parent: subscription ? { type: 'subscription_details', quote_details: null, subscription_details: { metadata: {}, subscription } } : null,
});

function fakeStripe(subs: BillingSubscription[], sessions: Array<{ id: string; mode: string }> = []) {
  const open = [...sessions];
  const listing = <T,>(items: T[]) => ({ autoPagingToArray: async () => [...items] });
  const stripe = {
    subscriptions: {
      list: vi.fn((params: { customer: string }) => listing(subs.filter((s) => s.customer === params.customer))),
      retrieve: vi.fn(async (id: string) => {
        const found = subs.find((s) => s.id === id);
        if (!found) throw Object.assign(new Error('No such subscription'), { code: 'resource_missing' });
        return found;
      }),
    },
    checkout: {
      sessions: {
        list: vi.fn(() => listing(open)),
        expire: vi.fn(async (id: string) => { open.splice(open.findIndex((s) => s.id === id), 1); }),
      },
    },
  };
  return Object.assign(stripe satisfies BillingStripe, { open });
}

describe('VAT on top of the price', () => {
  const pricing = (behaviors: Record<string, string | null>) => ({
    prices: { retrieve: async (id: string) => ({ id, tax_behavior: behaviors[id] }) },
  });

  it('accepts prices marked as excluding VAT', async () => {
    await expect(assertPricesExcludeVat(pricing({ a: 'exclusive', b: 'exclusive' }), ['a', 'b'])).resolves.toBeUndefined();
  });

  it.each(['inclusive', 'unspecified', null])('refuses to sell when one price is %s', async (behavior) => {
    await expect(assertPricesExcludeVat(pricing({ a: 'exclusive', b: behavior }), ['a', 'b'])).rejects.toThrow(/exclusive": b$/);
  });

  it('checkout checks the prices before it creates a session with automatic tax', () => {
    const src = readFileSync('supabase/functions/create-checkout/index.ts', 'utf-8');
    const guard = src.indexOf('await assertPricesExcludeVat(');
    const session = src.indexOf('checkout.sessions.create(');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(session);
    expect(src.slice(session)).toMatch(/automatic_tax: \{ enabled: true \}/);
  });
});

describe('Basil shapes', () => {
  it('reads the period end from the items, earliest first', () => {
    const s = sub('s', 'active');
    s.items.data.push({ id: 'si_2', current_period_end: PERIOD_END - 60 });
    expect(subscriptionPeriodEnd(s)).toBe(new Date((PERIOD_END - 60) * 1000).toISOString());
  });

  it('returns null instead of throwing when no period is reported', () => {
    expect(subscriptionPeriodEnd(sub('s', 'active', { items: { data: [] } }))).toBeNull();
  });

  it('finds the invoice subscription in the new and the old place', () => {
    expect(invoiceSubscriptionId(basilInvoice('sub_1'))).toBe('sub_1');
    expect(invoiceSubscriptionId({ parent: { subscription_details: { subscription: { id: 'sub_2' } } } })).toBe('sub_2');
    expect(invoiceSubscriptionId({ subscription: 'sub_old' })).toBe('sub_old');
    expect(invoiceSubscriptionId(basilInvoice(null))).toBeNull();
  });

  it('drops one-off invoices and leaves other events alone', () => {
    expect(normalizeInvoiceEvent({ type: 'invoice.payment_failed', data: { object: basilInvoice(null) } })).toBeNull();
    const other = { type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } };
    expect(normalizeInvoiceEvent(other)).toBe(other);
  });
});

describe('selectRelevantSubscription', () => {
  it('never lets a newer ended subscription hide a live one', () => {
    for (const ended of ['canceled', 'incomplete_expired']) {
      expect(selectRelevantSubscription([sub('new', ended, { created: 9000 }), sub('live', 'active')])?.id).toBe('live');
      expect(selectRelevantSubscription([sub('new', ended, { created: 9000 }), sub('late', 'past_due')])?.id).toBe('late');
    }
  });

  it('prefers active over an abandoned attempt, then the newest', () => {
    expect(selectRelevantSubscription([sub('try', 'incomplete', { created: 9000 }), sub('live', 'active')])?.id).toBe('live');
    expect(selectRelevantSubscription([sub('old', 'canceled'), sub('new', 'canceled', { created: 2000 })])?.id).toBe('new');
    expect(selectRelevantSubscription([])).toBeNull();
  });
});

describe('buying again after a subscription ended', () => {
  const company = { customerId: 'cus_1', storedSubscriptionId: 'sub_old' };

  it.each(['canceled', 'incomplete_expired'])('allows checkout when the old subscription is %s', async (status) => {
    expect(await prepareSubscriptionCheckout(fakeStripe([sub('sub_old', status)]), company)).toHaveLength(1);
  });

  it.each(['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete', 'something_new'])('refuses while a subscription is %s', async (status) => {
    await expect(prepareSubscriptionCheckout(fakeStripe([sub('sub_old', status)]), company)).rejects.toThrow('already has a subscription');
  });

  it('refuses when the stored one ended but another is live', async () => {
    const stripe = fakeStripe([sub('sub_old', 'canceled'), sub('sub_new', 'active')]);
    await expect(prepareSubscriptionCheckout(stripe, company)).rejects.toThrow('already has a subscription');
  });

  it('checks a stored subscription that belongs to another customer', async () => {
    const stripe = fakeStripe([sub('sub_old', 'active', { customer: 'cus_other' })]);
    await expect(prepareSubscriptionCheckout(stripe, company)).rejects.toThrow('already has a subscription');
  });

  it('fails closed when Stripe errors or does not know the subscription', async () => {
    await expect(prepareSubscriptionCheckout(fakeStripe([]), company)).rejects.toThrow('No such subscription');
    const down = fakeStripe([sub('sub_old', 'canceled')]);
    down.subscriptions.list.mockImplementation(() => ({ autoPagingToArray: async () => { throw new Error('Stripe down'); } }));
    await expect(prepareSubscriptionCheckout(down, company)).rejects.toThrow('Stripe down');
    const stuck = fakeStripe([sub('sub_old', 'canceled')], [{ id: 'cs_1', mode: 'subscription' }]);
    stuck.checkout.sessions.expire.mockRejectedValue(new Error('not expireable'));
    await expect(prepareSubscriptionCheckout(stuck, company)).rejects.toThrow('not expireable');
  });

  it('expires older open subscription checkouts, and only those', async () => {
    const stripe = fakeStripe([sub('sub_old', 'canceled')], [{ id: 'cs_1', mode: 'subscription' }, { id: 'cs_pay', mode: 'payment' }]);
    await prepareSubscriptionCheckout(stripe, company);
    expect(stripe.open.map((s) => s.id)).toEqual(['cs_pay']);
  });

  it('refuses to hand out a session when a simultaneous request opened another', async () => {
    const stripe = fakeStripe([], [{ id: 'cs_mine', mode: 'subscription' }]);
    await expect(assertOnlyCheckout(stripe, 'cus_1', 'cs_mine')).resolves.toBeUndefined();
    stripe.open.push({ id: 'cs_theirs', mode: 'subscription' });
    await expect(assertOnlyCheckout(stripe, 'cus_1', 'cs_mine')).rejects.toThrow('Another checkout');
  });

  it('gives no second trial, even when only Stripe remembers the first', () => {
    expect(hasHadTrial(null, [])).toBe(false);
    expect(hasHadTrial('2026-01-01T00:00:00Z', [])).toBe(true);
    expect(hasHadTrial(null, [sub('sub_old', 'canceled', { trial_start: 1, trial_end: 2 })])).toBe(true);
  });
});

describe('stripe-subscription-webhook', () => {
  const setup = (subs: BillingSubscription[]) => {
    const db = createFakeWebhookDb();
    db.tables.companies = [{ id: 'co-1', stripe_customer_id: 'cus_1', subscription_status: 'trialing' }];
    const stripe = fakeStripe(subs);
    const alert = vi.fn(async () => undefined);
    const deliver = (id: string, type: string, object: Record<string, unknown>) => {
      const event = normalizeInvoiceEvent({ id, type, data: { object } });
      if (!event) throw new Error('event ignored');
      return processSubscriptionEvent(event, { db, alert, retrieveSubscription: (subId) => resolveCurrentSubscription(stripe, subId) });
    };
    return { db, stripe, alert, deliver };
  };

  it('fail, retry, processed: a Basil payment failure is not lost', async () => {
    const { db, alert, deliver } = setup([sub('sub_1', 'past_due')]);
    // The first update on companies fails.
    db.failNextUpdate.companies = 'connection reset';
    expect((await deliver('evt_1', 'invoice.payment_failed', basilInvoice('sub_1'))).status).toBe(500);
    expect(db.receipt('stripe_subscription', 'evt_1')?.status).toBe('failed');
    expect(db.tables.companies[0].subscription_status).toBe('trialing');

    expect((await deliver('evt_1', 'invoice.payment_failed', basilInvoice('sub_1'))).body.status).toBe('processed');
    expect(db.receipt('stripe_subscription', 'evt_1')?.status).toBe('processed');
    expect(db.tables.companies[0].subscription_status).toBe('past_due');

    expect((await deliver('evt_1', 'invoice.payment_failed', basilInvoice('sub_1'))).body.status).toBe('duplicate');
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('recovers when Stripe itself failed on the first attempt', async () => {
    const { db, stripe, deliver } = setup([sub('sub_1', 'active')]);
    stripe.subscriptions.retrieve.mockRejectedValueOnce(new Error('Stripe 503'));
    expect((await deliver('evt_2', 'customer.subscription.updated', { id: 'sub_1' })).status).toBe(500);
    expect((await deliver('evt_2', 'customer.subscription.updated', { id: 'sub_1' })).body.status).toBe('processed');
    expect(db.tables.companies[0]).toMatchObject({ subscription_status: 'active', purchased_seats: 4 });
  });

  it('settles a non-subscription checkout as ignored', async () => {
    const { db, deliver } = setup([]);
    expect((await deliver('evt_3', 'checkout.session.completed', { mode: 'payment' })).status).toBe(200);
    expect(db.receipt('stripe_subscription', 'evt_3')?.status).toBe('ignored');
  });

  it('a late event about the old subscription does not overwrite the new one', async () => {
    const { db, deliver } = setup([sub('sub_old', 'canceled'), sub('sub_new', 'active', { created: 2000 })]);
    await deliver('evt_4', 'customer.subscription.deleted', { id: 'sub_old' });
    expect(db.tables.companies[0]).toMatchObject({ stripe_subscription_id: 'sub_new', subscription_status: 'active' });
  });

  it('stores the cancellation when nothing else is live, also for a deleted customer', async () => {
    const { db, stripe, deliver } = setup([sub('sub_1', 'canceled')]);
    stripe.subscriptions.list.mockImplementation(() => ({
      autoPagingToArray: async () => { throw Object.assign(new Error('No such customer'), { code: 'resource_missing' }); },
    }));
    await deliver('evt_5', 'customer.subscription.deleted', { id: 'sub_1' });
    expect(db.tables.companies[0].subscription_status).toBe('canceled');
  });
});

describe('module subscriptions (BILL-3)', () => {
  it('counts the seats of every line item', async () => {
    const s = sub('sub_1', 'active');
    s.items.data = [{ id: 'si_crm', quantity: 2 }, { id: 'si_hr', quantity: 3 }];
    expect(subscriptionSeats(s)).toBe(5);
    const db = createFakeWebhookDb();
    db.tables.companies = [{ id: 'co-1', stripe_customer_id: 'cus_1' }];
    await processSubscriptionEvent({ id: 'evt', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } },
      { db, alert: async () => undefined, retrieveSubscription: async () => s });
    expect(db.tables.companies[0]).toMatchObject({ purchased_seats: 5 });
  });
});
