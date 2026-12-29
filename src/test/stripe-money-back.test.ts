/* eslint-disable @typescript-eslint/no-explicit-any -- hand-written fakes for the database client */
import { describe, expect, it, vi } from 'vitest';
import { processPaymentEvent } from '../../supabase/functions/stripe-payment-webhook/process';
import { createFakeWebhookDb } from './helpers/fakeWebhookDb';

const setup = () => {
  const requests: any[] = [];
  const db = createFakeWebhookDb({ open_control_room_request: (args: any) => { requests.push(args); return { data: 'req1', error: null }; } } as any);
  db.tables.payment_merchant_accounts = [{ company_id: 'co-1', stripe_account_id: 'acct_1' }];
  db.tables.payments = [{ company_id: 'co-2', invoice_id: 'inv-2', external_reference: 'pi_theirs' }];
  db.tables.invoices = [{ id: 'inv-1', company_id: 'co-1' }];
  const alert = vi.fn(async () => undefined);
  return { db, requests, alert, deliver: (event: any) => processPaymentEvent(event, { db, alert }) };
};
const refund = { id: 'evt_r', type: 'charge.refunded', created: 1, account: 'acct_1',
  data: { object: { id: 'ch_1', payment_intent: 'pi_1', amount_refunded: 5000, currency: 'dkk', metadata: { invoice_id: 'inv-1' } } } };

describe('refunds and disputes (BILL-5)', () => {
  it('tells the owner about a refund, once, without touching the books', async () => {
    const w = setup();
    expect((await w.deliver(refund)).body.status).toBe('processed');
    expect((await w.deliver(refund)).body.status).toBe('duplicate');
    expect(w.requests).toHaveLength(1);
    expect(w.requests[0]).toMatchObject({ _company_id: 'co-1', _request: { amount: 50, currency: 'DKK', data_basis: { invoice_id: 'inv-1' } } });
    expect(w.alert).toHaveBeenCalledTimes(1);
  });

  it('never attributes a connected account event to another company\'s payment', async () => {
    const w = setup();
    await w.deliver({ id: 'evt_d', type: 'charge.dispute.created', created: 1, account: 'acct_1', data: { object: { id: 'dp_1', payment_intent: 'pi_theirs', amount: 100, currency: 'dkk' } } });
    expect(w.requests[0]).toMatchObject({ _company_id: 'co-1', _request: { data_basis: { invoice_id: null } } });
  });

  it('ignores refunds that are not tenant invoice payments', async () => {
    const w = setup();
    const res = await w.deliver({ ...refund, id: 'evt_p', account: null, data: { object: { id: 'ch_2', payment_intent: 'pi_subscription', amount_refunded: 100 } } });
    expect(res.body.ignored).toBe(true);
    expect(w.requests).toHaveLength(0);
  });
});
