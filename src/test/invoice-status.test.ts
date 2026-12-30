import { describe, it, expect } from 'vitest';
import {
  isIssuedInvoice,
  isOpenInvoice,
  isInvoicePastDue,
  invoicedInYear,
} from '../lib/invoiceStatus';

// Regression tests for ISS-012: drafts and cancelled invoices are not revenue
// and not overdue. Mirrors supabase/tests/dashboard_invoice_aggregates.test.sql.

const NOW = new Date('2026-12-02T12:00:00Z');
const inv = (status: string, amount: number, extra: Record<string, unknown> = {}) => ({
  status,
  amount,
  created_at: '2026-12-02T10:00:00Z',
  issued_at: '2026-12-02T10:00:00Z',
  ...extra,
});

describe('invoice status definitions', () => {
  it('only sent/paid/overdue are issued', () => {
    expect(isIssuedInvoice('draft')).toBe(false);
    expect(isIssuedInvoice('cancelled')).toBe(false);
    expect(isIssuedInvoice('sent')).toBe(true);
    expect(isIssuedInvoice('paid')).toBe(true);
    expect(isIssuedInvoice('overdue')).toBe(true);
    expect(isIssuedInvoice(null)).toBe(false);
    expect(isIssuedInvoice(undefined)).toBe(false);
  });

  it('only sent/overdue are open (money still owed)', () => {
    expect(isOpenInvoice('draft')).toBe(false);
    expect(isOpenInvoice('cancelled')).toBe(false);
    expect(isOpenInvoice('paid')).toBe(false);
    expect(isOpenInvoice('sent')).toBe(true);
    expect(isOpenInvoice('overdue')).toBe(true);
  });
});

describe('isInvoicePastDue', () => {
  const past = '2026-11-01';
  const future = '2027-01-01';
  it('a draft or cancelled invoice is never overdue, even past its due date', () => {
    expect(isInvoicePastDue({ status: 'draft', due_date: past }, NOW)).toBe(false);
    expect(isInvoicePastDue({ status: 'cancelled', due_date: past }, NOW)).toBe(false);
  });
  it('a paid invoice is never overdue', () => {
    expect(isInvoicePastDue({ status: 'paid', due_date: past }, NOW)).toBe(false);
  });
  it('sent/overdue past the due date is overdue', () => {
    expect(isInvoicePastDue({ status: 'sent', due_date: past }, NOW)).toBe(true);
    expect(isInvoicePastDue({ status: 'overdue', due_date: past }, NOW)).toBe(true);
  });
  it('not overdue before the due date or without one', () => {
    expect(isInvoicePastDue({ status: 'sent', due_date: future }, NOW)).toBe(false);
    expect(isInvoicePastDue({ status: 'sent', due_date: null }, NOW)).toBe(false);
  });
});

describe('invoicedInYear (client "Omsat i år")', () => {
  it('the live repro: one unsent draft of 4.629,38 is not revenue', () => {
    expect(invoicedInYear([inv('draft', 4629.38)], 2026).dkk).toBe(0);
  });

  it('counts only issued invoices of the requested year', () => {
    const rows = [
      inv('draft', 4629.38),
      inv('cancelled', 2000),
      inv('sent', 4000),
      inv('paid', 250),
      inv('overdue', 500),
      inv('sent', 999, { issued_at: '2025-06-01T00:00:00Z', created_at: '2025-06-01T00:00:00Z' }),
    ];
    expect(invoicedInYear(rows, 2026).dkk).toBe(4750);
  });

  it('falls back to created_at when issued_at is missing and accepts string amounts', () => {
    expect(invoicedInYear([{ status: 'sent', amount: '120.50', created_at: '2026-03-01T00:00:00Z', issued_at: null }], 2026).dkk).toBe(120.5);
  });

  it('a draft that is later sent starts counting', () => {
    const draft = inv('draft', 100);
    expect(invoicedInYear([draft], 2026).dkk).toBe(0);
    expect(invoicedInYear([{ ...draft, status: 'sent' }], 2026).dkk).toBe(100);
  });
});
