import { describe, it, expect } from 'vitest';
import { invoiceTotals, linesIncludeVat } from '@/lib/invoiceMath';
import { isInvoicePastDue } from '@/lib/invoiceStatus';

describe('invoice totals', () => {
  it.each([1.02, 100.02, 125, 999.99])('keeps a VAT-inclusive price of %s as the total', (gross) => {
    expect(invoiceTotals([{ total: gross }], 25, true).total).toBe(gross);
  });

  it('keeps 0 % VAT at zero', () => {
    expect(invoiceTotals([{ total: 1000 }], 0, false)).toMatchObject({ vatAmount: 0, total: 1000 });
  });

  it('recognises stored VAT-inclusive lines so an edit does not add VAT twice', () => {
    const stored = { lines: [{ total: 125 }], subtotal: 100, amount: 125, vat_rate: 25 };
    expect(linesIncludeVat(stored)).toBe(true);
    expect(invoiceTotals(stored.lines, 25, linesIncludeVat(stored)).total).toBe(125);
    expect(linesIncludeVat({ lines: [{ total: 100 }], subtotal: 100, amount: 125, vat_rate: 25 })).toBe(false);
    expect(linesIncludeVat({ lines: [{ total: 100 }], subtotal: 100, amount: 100, vat_rate: 0 })).toBe(false);
  });
});

describe('past due is a calendar date', () => {
  const noon = new Date(2026, 4, 10, 12, 0);
  it.each([['2026-05-09', true], ['2026-05-10', false], ['2026-05-11', false]])('due %s', (due_date, expected) => {
    expect(isInvoicePastDue({ status: 'sent', due_date }, noon)).toBe(expected);
  });
});
