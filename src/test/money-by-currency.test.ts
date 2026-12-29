import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { sumByCurrency, withOtherCurrencies } from '@/lib/money';
import { agingBuckets, financePriorities } from '@/lib/priorities/finance';
import { invoicedInYear } from '@/lib/invoiceStatus';
import { ensureCheckout } from '../../supabase/functions/_shared/invoiceCheckout';
import type { InvoiceWithCustomer } from '@/hooks/api/useFinance';

const NOW = new Date('2026-06-15T10:00:00Z');
const inv = (id: string, amount: number, currency: string | undefined, status = 'sent') => ({
  id, amount, currency, status, invoice_number: id, due_date: '2026-06-12', created_at: '2026-06-01', issued_at: '2026-06-01', customers: null,
}) as unknown as InvoiceWithCustomer;
const spaces = (s: string) => s.replace(/\s/g, ' ');

describe('unlike currencies are never added', () => {
  it('keeps DKK apart and leaves a DKK-only figure as it was', () => {
    const sum = sumByCurrency([inv('a', 100, 'DKK'), inv('b', 50, undefined), inv('c', 10, 'EUR')], (i) => i.amount, (i) => i.currency);
    expect(sum).toEqual({ dkk: 150, other: [{ currency: 'EUR', amount: 10 }] });
    expect(withOtherCurrencies('150 kr.', 150, [])).toBe('150 kr.');
    expect(spaces(withOtherCurrencies('150 kr.', 150, sum.other))).toBe('150 kr. + 10,00 €');
    expect(spaces(withOtherCurrencies('0 kr.', 0, sum.other))).toBe('10,00 €');
  });
  it('in overdue buckets, priorities and yearly revenue', () => {
    const rows = [inv('a', 100, 'DKK'), inv('b', 10, 'EUR')];
    expect(agingBuckets(rows, NOW)[0]).toMatchObject({ count: 2, value: 100, other: [{ currency: 'EUR', amount: 10 }] });
    const items = financePriorities(rows, '/da/app', (n) => `${n} kr.`, (k) => k, NOW);
    expect(spaces(items.find((i) => i.id === 'od-b')!.detail)).toBe('10,00 €');
    expect(invoicedInYear(rows, 2026)).toEqual({ dkk: 100, other: [{ currency: 'EUR', amount: 10 }] });
  });
});

describe('payment links declare their currency', () => {
  it('tells the reservation which currency Stripe will be asked for', async () => {
    const rpc = vi.fn(async () => ({ data: { status: 'unpayable' }, error: null }));
    await expect(ensureCheckout({ rpc }, { create: vi.fn(), close: vi.fn() },
      { companyId: 'c', invoiceId: 'i', origin: 'app', account: 'a', currency: 'EUR' })).rejects.toThrow();
    expect(rpc).toHaveBeenCalledWith('reserve_invoice_checkout', expect.objectContaining({ _currency: 'EUR' }));
  });
});

describe('quote currency backfill', () => {
  // pgTAP runs after every migration, so it cannot see the backfill itself.
  it('rewrites drafts only, never a sent or accepted quote', () => {
    const sql = readFileSync('supabase/migrations/20261230010000_invoice_integrity.sql', 'utf8');
    const backfill = /update public\.quotes q set currency[\s\S]*?;/.exec(sql)![0];
    expect(backfill).toContain("q.status = 'draft'");
  });
});
