import { describe, it, expect } from 'vitest';
import { invoiceTotals, linesIncludeVat, roundOre, withLineTotals } from '@/lib/invoiceMath';
import { isInvoicePastDue } from '@/lib/invoiceStatus';
import { daysPastDue } from '@/lib/priorities/finance';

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
    // At 0 % only the stored flag can tell, so 25 % -> 0 % -> 25 % keeps the total.
    expect(linesIncludeVat({ lines: [{ total: 125 }], subtotal: 125, amount: 125, vat_rate: 0, prices_include_vat: true })).toBe(true);
  });
});

describe('past due is a calendar date', () => {
  const noon = new Date(2026, 4, 10, 12, 0);
  it.each([['2026-05-09', true], ['2026-05-10', false], ['2026-05-11', false]])('due %s', (due_date, expected) => {
    expect(isInvoicePastDue({ status: 'sent', due_date }, noon)).toBe(expected);
  });
});

describe('review findings', () => {
  it('derives totals for lines converted from a quote', () => {
    const lines = withLineTotals<{ quantity: number; unit_price: number; total?: number }>([{ quantity: 2, unit_price: 4000 }]);
    expect(invoiceTotals(lines, 25, false).total).toBe(10000);
  });

  it('rounds half an øre up despite binary noise', () => {
    expect(invoiceTotals([{ total: 4.02 }], 25, false).vatAmount).toBe(1.01);
    expect(roundOre(8.950000000000001)).toBe(8.95);
  });

  it('recognises a very small VAT-inclusive invoice', () => {
    expect(linesIncludeVat({ lines: [{ total: 0.05 }], subtotal: 0.04, amount: 0.05, vat_rate: 25 })).toBe(true);
  });

  it('counts the short daylight-saving day as a day', () => {
    expect(daysPastDue({ due_date: '2026-03-29' }, new Date(2026, 2, 30, 0, 30))).toBe(1);
  });

  it('totals converted quote lines like the quote did (no per-line rounding)', () => {
    const lines = withLineTotals<{ quantity: number; unit_price: number; total?: number }>([
      { quantity: 0.5, unit_price: 2.01 }, { quantity: 0.5, unit_price: 2.01 },
    ]);
    expect(invoiceTotals(lines, 25, false).total).toBe(2.51);
  });
});
