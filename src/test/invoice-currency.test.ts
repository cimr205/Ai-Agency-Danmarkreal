import { describe, expect, it } from 'vitest';
import { amountProblem, minorUnits } from '../../supabase/functions/_shared/stripeConnect';
import { formatDocumentAmount } from '@/contexts/CurrencyContext';

describe('invoice currency', () => {
  it('uses Stripe minor units for the currency', () => {
    expect(minorUnits(125.5, 'DKK')).toBe(12550);
    expect(minorUnits(125.5, 'eur')).toBe(12550);
    expect(minorUnits(1250, 'JPY')).toBe(1250);
    expect(minorUnits(1.5, 'KWD')).toBe(1500);
  });

  it('accepts only the invoice currency', () => {
    const invoice = { amount: 100, currency: 'EUR' };
    expect(amountProblem({ amount_total: 10000, currency: 'eur' }, invoice)).toBeNull();
    expect(amountProblem({ amount_total: 10000, currency: 'dkk' }, invoice)).toMatch(/currency/);
    expect(amountProblem({ amount_total: 10000, currency: 'dkk' }, { amount: 100 })).toBeNull();
  });

  it('shows a document in its own currency, DKK by default', () => {
    expect(formatDocumentAmount(99.99)).toContain('kr');
    expect(formatDocumentAmount(99.99, 'EUR')).toContain('€');
  });
});
