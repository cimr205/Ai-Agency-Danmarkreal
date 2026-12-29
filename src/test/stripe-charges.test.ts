import { describe, expect, it } from 'vitest';
import { namedInvoice } from '../../supabase/functions/_shared/stripeCharges';

const charge = { id: 'ch_1', amount: 100000, currency: 'dkk', status: 'succeeded', created: 1, captured: true, amount_captured: 100000, metadata: { invoice_number: 'INV-7' } };

describe('synced Stripe charges', () => {
  it('settles only an invoice the charge names', () => {
    expect(namedInvoice(charge)).toBe('INV-7');
    expect(namedInvoice({ ...charge, metadata: {}, receipt_email: 'kunde@example.test' })).toBeNull();
  });
  it('leaves refunded, foreign-currency and failed charges alone', () => {
    expect(namedInvoice({ ...charge, amount_refunded: 1 })).toBeNull();
    expect(namedInvoice({ ...charge, currency: 'eur' })).toBeNull();
    expect(namedInvoice({ ...charge, status: 'failed' })).toBeNull();
  });
  it('leaves authorisations and partial captures alone', () => {
    expect(namedInvoice({ ...charge, captured: false, amount_captured: 0 })).toBeNull();
    expect(namedInvoice({ ...charge, amount_captured: 500 })).toBeNull();
  });
  it('leaves our own payment links to the webhook', () => {
    expect(namedInvoice({ ...charge, metadata: { invoice_number: 'INV-7', invoice_id: 'x' } })).toBeNull();
    expect(namedInvoice({ ...charge, metadata: { invoice_number: 'INV-7', invoice_payment_reference: 't' } })).toBeNull();
  });
});
