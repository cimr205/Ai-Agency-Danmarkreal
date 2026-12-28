import { describe, expect, it, vi } from 'vitest';
import { createFakeWebhookDb } from './helpers/fakeWebhookDb';
import { processPaymentEvent, hashPaymentReference, type CheckoutEvent } from '../../supabase/functions/stripe-payment-webhook/process.ts';
import { checkoutRouting, startMerchantOnboarding } from '../../supabase/functions/_shared/stripeConnect.ts';
import { StripeConnectPaymentProvider } from '../../supabase/functions/_shared/journey/providers.ts';

// Two companies with their own connected accounts, one without, one still in onboarding.
const MERCHANTS = [
  { company_id: 'co-a', stripe_account_id: 'acct_A', status: 'active', charges_enabled: true },
  { company_id: 'co-b', stripe_account_id: 'acct_B', status: 'active', charges_enabled: true },
  { company_id: 'co-d', stripe_account_id: 'acct_D', status: 'pending', charges_enabled: false },
];
const INVOICES = [
  { id: 'inv-a', company_id: 'co-a', amount: 1250, status: 'sent' },
  { id: 'inv-b', company_id: 'co-b', amount: 9900, status: 'sent' },
];

function backend() {
  const registered: Array<Record<string, unknown>> = [];
  const outstanding: Record<string, number> = {};
  const db = createFakeWebhookDb({
    resolve_invoice_payment_reference: async (args) => {
      const byToken: Record<string, unknown> = {
        [await hashPaymentReference('tok-a')]: { reference_id: 'ref-a', company_id: 'co-a', invoice_id: 'inv-a', amount: 1250 },
        [await hashPaymentReference('tok-b')]: { reference_id: 'ref-b', company_id: 'co-b', invoice_id: 'inv-b', amount: 9900 },
      };
      const hit = byToken[String(args.p_token_hash)];
      return { data: hit ? [hit] : [] };
    },
    register_invoice_payment_service: (args) => {
      const inv = INVOICES.find((i) => i.id === args.p_invoice_id && i.company_id === args.p_company_id);
      if (!inv) return { error: { message: 'Invoice does not belong to workspace', code: '42501' } };
      const replay = registered.some((r) => r.p_idempotency_key === args.p_idempotency_key);
      if (!replay) registered.push(args);
      return { data: { payment_id: `pay-${registered.length}`, idempotent_replay: replay } };
    },
    consume_invoice_payment_reference: () => ({ data: null }),
    settle_invoice_checkout: () => ({ data: null }),
    invoice_outstanding: (args) => ({ data: outstanding[String(args._invoice_id)] ?? INVOICES.find((i) => i.id === args._invoice_id)?.amount }),
    apply_merchant_account_update: (args) => {
      const m = MERCHANTS.find((x) => x.stripe_account_id === args._stripe_account_id);
      if (!m) return { error: { message: 'Unknown connected account', code: 'P0002' } };
      if (m.company_id !== args._company_id) return { error: { message: 'Connected account belongs to another company', code: '42501' } };
      return { data: { ...m, status: 'active' } };
    },
    register_merchant_account: (args) => ({ data: { company_id: args._company_id, stripe_account_id: args._stripe_account_id, status: 'pending' } }),
  });
  db.tables.payment_merchant_accounts = MERCHANTS.map((m) => ({ ...m }));
  db.tables.invoices = INVOICES.map((i) => ({ ...i }));
  return { db, registered, outstanding };
}

let seq = 0;
function paid(account: string | null, metadata: Record<string, string>, amountMinor: number, currency = 'dkk'): CheckoutEvent {
  seq += 1;
  return { id: `evt_${seq}`, type: 'checkout.session.completed', created: 1_766_000_000, account,
    data: { object: { id: `cs_${seq}`, metadata, payment_status: 'paid', amount_total: amountMinor, currency, payment_intent: `pi_${seq}` } } };
}
const alert = () => vi.fn(async () => undefined);

describe('checkout routing: the customer pays the company, never the platform', () => {
  it('routes each company to its own connected account', async () => {
    const { db } = backend();
    expect(await checkoutRouting(db, 'co-a')).toEqual({ ok: true, account: 'acct_A' });
    expect(await checkoutRouting(db, 'co-b')).toEqual({ ok: true, account: 'acct_B' });
  });
  it('refuses online payment without an active connected account', async () => {
    const { db } = backend();
    expect(await checkoutRouting(db, 'co-c')).toEqual({ ok: false, reason: 'merchant_not_connected' });
    expect(await checkoutRouting(db, 'co-d')).toEqual({ ok: false, reason: 'merchant_not_active' });
    db.tables.payment_merchant_accounts.push({ company_id: 'co-e', stripe_account_id: 'acct_E', status: 'active', charges_enabled: false });
    expect(await checkoutRouting(db, 'co-e')).toEqual({ ok: false, reason: 'charges_disabled' });
  });
});

describe('payment webhook: verified tenant link, amount and idempotency', () => {
  it('registers a payment link payment on the right company', async () => {
    const { db, registered } = backend();
    const a = await processPaymentEvent(paid('acct_A', { invoice_payment_reference: 'tok-a' }, 125_000), { db, alert: alert() });
    const b = await processPaymentEvent(paid('acct_B', { invoice_payment_reference: 'tok-b' }, 990_000), { db, alert: alert() });
    expect([a.body.status, b.body.status]).toEqual(['processed', 'processed']);
    expect(registered.map((r) => [r.p_company_id, r.p_invoice_id])).toEqual([['co-a', 'inv-a'], ['co-b', 'inv-b']]);
  });
  it('does not register money that landed on the platform account', async () => {
    const { db, registered } = backend();
    const warn = alert();
    const r = await processPaymentEvent(paid(null, { invoice_payment_reference: 'tok-a' }, 125_000), { db, alert: warn });
    expect(r.body.status).toBe('unresolved');
    expect(registered).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('platform account') }));
  });
  it("company B cannot mark company A's invoice paid from its own account", async () => {
    const { db, registered } = backend();
    const viaRef = await processPaymentEvent(paid('acct_B', { invoice_payment_reference: 'tok-a' }, 125_000), { db, alert: alert() });
    const viaMeta = await processPaymentEvent(paid('acct_B', { invoice_id: 'inv-a', company_id: 'co-a' }, 125_000), { db, alert: alert() });
    expect([viaRef.body.status, viaMeta.body.status]).toEqual(['unresolved', 'unresolved']);
    expect(registered).toHaveLength(0);
  });
  it('registers a sales-journey payment once, with the key the reconciliation uses', async () => {
    const { db, registered } = backend();
    const ev = paid('acct_A', { invoice_id: 'inv-a', company_id: 'co-a' }, 125_000);
    expect((await processPaymentEvent(ev, { db, alert: alert() })).body.status).toBe('processed');
    expect((await processPaymentEvent(ev, { db, alert: alert() })).body.status).toBe('duplicate');
    expect(registered).toHaveLength(1);
    expect(registered[0].p_idempotency_key).toBe(`acct_A:${ev.data.object.id}`);
  });
  it('releases the invoice’s link once the money is booked, not before', async () => {
    const { db } = backend();
    await processPaymentEvent(paid('acct_A', { invoice_id: 'inv-a', company_id: 'co-a' }, 100), { db, alert: alert() });
    expect(db.rpcCalls.filter((c) => c.name === 'settle_invoice_checkout')).toHaveLength(0);
    const ev = paid('acct_A', { invoice_id: 'inv-a', company_id: 'co-a' }, 125_000);
    ev.id = 'evt_booked';
    await processPaymentEvent(ev, { db, alert: alert() });
    expect(db.rpcCalls.filter((c) => c.name === 'settle_invoice_checkout').map((c) => c.args)).toEqual([{ _session_id: ev.data.object.id }]);
  });
  it('takes what is still owed after a part payment, never the full total again', async () => {
    const { db, registered, outstanding } = backend();
    outstanding['inv-a'] = 650;
    const full = await processPaymentEvent(paid('acct_A', { invoice_id: 'inv-a', company_id: 'co-a' }, 125_000), { db, alert: alert() });
    expect(full.body.status).toBe('unresolved');
    const rest = await processPaymentEvent(paid('acct_A', { invoice_id: 'inv-a', company_id: 'co-a' }, 65_000), { db, alert: alert() });
    expect(rest.body.status).toBe('processed');
    expect(registered.map((r) => r.p_amount)).toEqual([650]);
  });
  it('rejects a wrong amount or currency', async () => {
    const { db, registered } = backend();
    expect((await processPaymentEvent(paid('acct_A', { invoice_id: 'inv-a', company_id: 'co-a' }, 100), { db, alert: alert() })).body.status).toBe('unresolved');
    expect((await processPaymentEvent(paid('acct_A', { invoice_id: 'inv-a', company_id: 'co-a' }, 125_000, 'eur'), { db, alert: alert() })).body.status).toBe('unresolved');
    expect((await processPaymentEvent(paid('acct_A', { invoice_payment_reference: 'tok-a' }, 125_001), { db, alert: alert() })).body.status).toBe('unresolved');
    expect(registered).toHaveLength(0);
  });
  it('activates a connected account only for the company it was created for', async () => {
    const { db } = backend();
    const upd = (account: string, company?: string) => ({ id: `evt_acc_${account}_${company}`, type: 'account.updated', created: 1, account,
      data: { object: { id: account, charges_enabled: true, details_submitted: true, metadata: company ? { company_id: company } : {} } } }) as unknown as CheckoutEvent;
    expect((await processPaymentEvent(upd('acct_D', 'co-d'), { db, alert: alert() })).body.status).toBe('applied');
    expect((await processPaymentEvent(upd('acct_D', 'co-a'), { db, alert: alert() })).body.status).toBe('rejected');
    expect((await processPaymentEvent(upd('acct_D'), { db, alert: alert() })).body.status).toBe('unlinked_account');
  });
});

/** The checkout ledger as the SQL functions behave; the SQL itself is tested with pgTAP. */
type LinkRow = { id: string; invoice: string; origin: string; account: string; amount: number; state: string; session_id?: string; url?: string };
function ledger() {
  const rows: LinkRow[] = [];
  const rpc = async (name: string, a: Record<string, string>) => {
    const active = () => rows.find((r) => r.invoice === a._invoice_id && r.state !== 'closed');
    if (name === 'reserve_invoice_checkout') {
      const row = active();
      if (row?.state === 'open' && row.origin === a._origin) return { data: { status: 'reuse', id: row.id, session_id: row.session_id, url: row.url, account: row.account, amount: row.amount }, error: null };
      if (row) { row.state = 'closing'; return { data: { status: 'close', id: row.id, session_id: row.session_id, account: row.account }, error: null }; }
      const made = { id: `co_${rows.length}`, invoice: a._invoice_id, origin: a._origin, account: a._account, amount: amounts[a._invoice_id], state: 'creating' } as LinkRow;
      rows.push(made);
      return { data: { status: 'create', id: made.id, amount: made.amount, account: made.account, expires_at: '2030-01-01T00:00:00Z' }, error: null };
    }
    const row = rows.find((r) => r.id === a._id);
    if (name === 'attach_invoice_checkout') { Object.assign(row!, { state: 'open', session_id: a._session_id, url: a._url }); return { data: true, error: null }; }
    if (name === 'finish_checkout_closure') { if (String(a._closed) === 'true') row!.state = 'closed'; return { data: null, error: null }; }
    throw new Error(name);
  };
  return { rows, db: { rpc } };
}
const amounts: Record<string, number> = { 'inv-a': 1250, 'inv-b': 9900, inv: 10 };

describe('connected-account payment links from the sales journey', () => {
  function fakeStripe(session: Record<string, unknown>) {
    const calls: Array<{ url: string; account: string | null; body: string }> = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      calls.push({ url, account: h.get('Stripe-Account'), body: String(init?.body ?? '') });
      return new Response(JSON.stringify(session), { status: 200 });
    }) as unknown as typeof fetch;
    return { calls, fetchFn };
  }
  const accounts: Record<string, string> = { 'co-a': 'acct_A', 'co-b': 'acct_B' };
  const provider = (fetchFn: typeof fetch, db: unknown) => {
    const p = new StripeConnectPaymentProvider('sk_test_x', async (c) => accounts[c] ?? null, { success: 's', cancel: 'c' }, fetchFn);
    p.checkouts = db as never;
    return p;
  };
  const req = (invoiceId: string, amount: number, companyId = 'co-a') => ({ companyId, invoiceId, amount, currency: 'DKK', idempotencyKey: 'k' });

  it('creates each link on the company’s own account', async () => {
    const s = fakeStripe({ id: 'cs_1', url: 'https://checkout.stripe.test/x' });
    const p = provider(s.fetchFn, ledger().db);
    await p.createLink(req('inv-a', 1250));
    await p.createLink(req('inv-b', 9900, 'co-b'));
    expect(s.calls.map((c) => c.account)).toEqual(['acct_A', 'acct_B']);
    await expect(p.createLink(req('x', 1, 'co-c'))).rejects.toThrow(/no connected Stripe account/);
  });
  it('hands out the same link again instead of making a second one', async () => {
    const s = fakeStripe({ id: 'cs_1', url: 'https://checkout.stripe.test/x' });
    const p = provider(s.fetchFn, ledger().db);
    expect(await p.createLink(req('inv-a', 1250))).toEqual(await p.createLink(req('inv-a', 1250)));
    expect(s.calls).toHaveLength(1);
  });
  it('closes the app’s link before making its own, and makes none while that fails', async () => {
    const l = ledger();
    l.rows.push({ id: 'co_app', invoice: 'inv', origin: 'app', account: 'acct_A', session_id: 'cs_old', state: 'open', amount: 10 });
    const s = fakeStripe({ status: 'complete', payment_status: 'unpaid', id: 'cs_new', url: 'https://checkout.stripe.test/y' });
    let expireOk = false;
    const fetchFn = (async (url: string, init?: RequestInit) =>
      url.endsWith('/expire') && !expireOk ? new Response('{}', { status: 400 }) : s.fetchFn(url, init)) as typeof fetch;
    const p = provider(fetchFn, l.db);
    // Complete: a bank debit on its way, or money not booked yet.
    await expect(p.createLink(req('inv', 10))).rejects.toThrow(/still open or paid/);
    expect(l.rows).toHaveLength(1);
    expireOk = true;
    expect((await p.createLink(req('inv', 10))).ref).toBe('acct_A:cs_new');
    expect(l.rows.map((r) => r.state)).toEqual(['closed', 'open']);
  });
  it('reconciliation reports a mismatch instead of paid when the amount differs', async () => {
    const paidRight = new StripeConnectPaymentProvider('sk', async () => 'acct_A', { success: 's', cancel: 'c' }, fakeStripe({ payment_status: 'paid', amount_total: 125_000, currency: 'dkk' }).fetchFn);
    expect(await paidRight.status('acct_A:cs_1', { amount: 1250, currency: 'DKK' })).toBe('paid');
    const paidWrong = new StripeConnectPaymentProvider('sk', async () => 'acct_A', { success: 's', cancel: 'c' }, fakeStripe({ payment_status: 'paid', amount_total: 1000, currency: 'dkk' }).fetchFn);
    expect(await paidWrong.status('acct_A:cs_1', { amount: 1250, currency: 'DKK' })).toBe('mismatch');
  });
});

describe('merchant onboarding', () => {
  it('creates the account once with the company in its metadata', async () => {
    const { db } = backend();
    const stripe = { createAccount: vi.fn(async () => ({ id: 'acct_NEW' })), createAccountLink: vi.fn(async () => ({ url: 'https://connect.stripe.test/onb' })) };
    const r = await startMerchantOnboarding(db, stripe, { companyId: 'co-c', actor: 'u1', email: 'o@c.test', appUrl: 'https://app.test/' });
    expect(r).toEqual({ account: 'acct_NEW', url: 'https://connect.stripe.test/onb' });
    expect(stripe.createAccount).toHaveBeenCalledWith({ companyId: 'co-c', email: 'o@c.test', country: 'DK' });
    expect(db.rpcCalls.find((c) => c.name === 'register_merchant_account')?.args).toMatchObject({ _company_id: 'co-c', _stripe_account_id: 'acct_NEW', _actor: 'u1' });
    const again = await startMerchantOnboarding(db, stripe, { companyId: 'co-d', actor: 'u1', email: null, appUrl: 'https://app.test' });
    expect(again.account).toBe('acct_D');
    expect(stripe.createAccount).toHaveBeenCalledTimes(1);
  });
});
