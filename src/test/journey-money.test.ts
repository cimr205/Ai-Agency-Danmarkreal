/* eslint-disable @typescript-eslint/no-explicit-any -- hand-written fakes for the database client */
import { describe, expect, it, vi } from 'vitest';
import { StripeConnectPaymentProvider } from '../../supabase/functions/_shared/journey/providers';
import { type ConductorPorts, executeClaimedJourney } from '../../supabase/functions/_shared/journey/conductor';

const status = (body: unknown) =>
  new StripeConnectPaymentProvider('sk_test', async () => 'acct_1', { success: 's', cancel: 'c' },
    vi.fn(async () => Response.json(body)) as unknown as typeof fetch).status('acct_1:cs_1');

describe('Stripe payment link status', () => {
  it('reports an expired link as expired, not as a failed payment', async () => {
    expect(await status({ status: 'expired', payment_status: 'unpaid' })).toBe('expired');
    expect(await status({ status: 'open', payment_status: 'unpaid' })).toBe('pending');
  });
});

type Any = any;

// A query chain that resolves to the table's row (or nothing), whatever is filtered on.
function world(tables: Record<string, unknown>, rpcs: Record<string, unknown> = {}) {
  const calls: Array<[string, Any]> = [];
  const chain = (data: unknown): Any => new Proxy({}, {
    get: (_t, prop) => prop === 'then'
      ? (resolve: Any) => resolve({ data, error: null })
      : prop === 'maybeSingle' ? () => chain(Array.isArray(data) ? data[0] ?? null : data) : () => chain(data),
  });
  const db = {
    from: (t: string) => chain(tables[t] ?? null),
    rpc: (name: string, args: Any) => { calls.push([name, args]); return chain(rpcs[name] ?? null); },
  };
  const send = vi.fn(async () => ({ providerMessageId: 'm1' }));
  const status = vi.fn(async () => 'expired' as const);
  const ports = {
    db, worker: 'w', appUrl: 'https://app.test', now: () => new Date('2026-12-29T12:00:00Z'),
    randomToken: () => 'tok', sha256Hex: async () => 'a'.repeat(64),
    email: { name: 'fake', send }, payments: { name: 'fake', status },
  } as unknown as ConductorPorts;
  return { ports, calls, send, names: () => calls.map((c) => c[0]) };
}

const base = {
  customers: { id: 'c1', name: 'Mette Kunde', email: 'mette@example.com' },
  companies: { name: 'Firma' },
  user_roles: { user_id: 'u1', role: 'owner' },
};
const run = (ports: ConductorPorts, journey: Any) =>
  executeClaimedJourney(ports, { run_id: 'r', journey: { id: 'j1', company_id: 'co', customer_id: 'c1', attempts: 0, needs: {}, ...journey } } as Any);

describe('expired payment link (INT-1 / BILL-6)', () => {
  const journey = (renewals?: number) => ({
    stage: 'payment_pending', next_action: 'payment.reconcile', invoice_id: 'i1',
    needs: {
      payment_ref: { value: 'acct_1:cs_1' }, payment_invoice_id: { value: 'i1' }, payment_amount: { value: 100 },
      ...(renewals === undefined ? {} : { payment_link_renewals: { value: { invoice: 'i1', count: renewals } } }),
    },
  });
  const tables = { ...base, invoices: { id: 'i1', amount: 100 } };

  it('asks for a new link instead of recording a failed payment', async () => {
    const w = world(tables);
    expect(await run(w.ports, journey())).toEqual({ outcome: 'done', nextAction: 'payment.request' });
    expect(w.names()).not.toContain('record_invoice_payment_failure');
    expect(w.calls.find((c) => c[0] === 'record_journey_needs')?.[1]._facts).toEqual({ payment_link_renewals: { invoice: 'i1', count: 1 } });
  });

  const checkout = (origin: string, expires_at: string) => ({ ...tables, invoice_checkouts: { origin, state: 'open', expires_at } });

  it('does not replace a link staff opened in the app while it can be paid', async () => {
    const w = world(checkout('app', '2026-12-30T10:00:00Z'));
    expect(await run(w.ports, journey())).toMatchObject({ outcome: 'waiting', nextAction: 'payment.reconcile' });
    expect(w.names()).not.toContain('record_journey_needs');
  });

  it('renews once that link has run out too', async () => {
    const w = world(checkout('app', '2026-12-28T10:00:00Z'));
    expect(await run(w.ports, journey())).toEqual({ outcome: 'done', nextAction: 'payment.request' });
  });

  it('counts replacements per invoice', async () => {
    const j = journey();
    const w = world(tables);
    expect(await run(w.ports, { ...j, needs: { ...j.needs, payment_link_renewals: { value: { invoice: 'earlier', count: 2 } } } }))
      .toEqual({ outcome: 'done', nextAction: 'payment.request' });
  });

  it('hands over to the owner after the last replacement', async () => {
    const w = world(tables, { open_control_room_request: 'req1' });
    expect((await run(w.ports, journey(2))).blockedReason).toBe('awaiting_owner');
    expect(w.names()).not.toContain('record_journey_needs');
  });
});

describe('quote mail (ARCH-1)', () => {
  // The journey sells q1, its customer's quote (20261231020000).
  const tables = { ...base, quotes: { id: 'q1', status: 'draft', title: 'Tilbud', total: 100, customer_id: 'c1', lead_id: null } };
  const rpcs = { check_outreach: { allowed: true, reason: 'customer_request' }, journey_gate_action: { go: true, action_id: 'a1' } };
  const journey = { stage: 'quote_draft', next_action: 'quote.send', quote_id: 'q1' };

  it('records delivery only through the action that completes the send', async () => {
    const w = world(tables, rpcs);
    const out = await run(w.ports, journey); expect(out, JSON.stringify(out)).toMatchObject({ outcome: 'done' });
    // Neither the quote nor the journey moves before the mail: no call that marks it sent.
    expect(w.names()).toContain('ai_prepare_quote_delivery');
    expect(w.names()).not.toContain('ai_send_quote');
    expect(w.calls.find((c) => c[0] === 'journey_finish_action')?.[1]).toMatchObject({ _action_id: 'a1', _ok: true });
    // A separate advancing call would be lost if the worker died after finishing the action.
    expect(w.names()).not.toContain('journey_quote_delivered');
    expect(w.send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for a quote of another customer, and asks the owner', async () => {
    const w = world({ ...tables, quotes: { ...tables.quotes, customer_id: 'someone-else' } }, { ...rpcs, open_control_room_request: 'req1' });
    const out = await run(w.ports, journey);
    expect(out).toMatchObject({ outcome: 'blocked', blockedReason: 'binding_mismatch:quote_other_customer', detail: { request_id: 'req1' } });
    expect(w.send).not.toHaveBeenCalled();
    expect(w.names()).not.toContain('ai_prepare_quote_delivery');
    expect(w.calls.find((c) => c[0] === 'open_control_room_request')?.[1]._request).toMatchObject({ dedupe_key: 'binding:j1:quote_other_customer:q1' });
  });

  it('leaves it for a retry when the mail fails', async () => {
    const w = world(tables, rpcs);
    w.send.mockRejectedValueOnce(new Error('gmail 503'));
    expect((await run(w.ports, journey)).outcome).toBe('retry');
    expect(w.calls.find((c) => c[0] === 'journey_finish_action')?.[1]).toMatchObject({ _ok: false });
  });
});
