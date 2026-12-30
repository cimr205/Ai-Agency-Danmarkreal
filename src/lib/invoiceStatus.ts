// Which invoice statuses count as what. get_dashboard_summary() holds the same
// rules in SQL (20261227120000_invoice_totals_issued_only.sql).
//
//   issued  = the invoice has actually been issued to the customer.
//             A 'draft' is not issued; a 'cancelled' invoice is void.
//   open    = issued but not yet paid (money the customer still owes).
//   overdue = open and past its due date.

import { daysSinceDue } from '@/lib/businessDate';
import { sumByCurrency } from '@/lib/money';

export const ISSUED_INVOICE_STATUSES = ['sent', 'paid', 'overdue'] as const;
export const OPEN_INVOICE_STATUSES = ['sent', 'overdue'] as const;

export function isIssuedInvoice(status: string | null | undefined): boolean {
  return (ISSUED_INVOICE_STATUSES as readonly string[]).includes(status ?? '');
}

export function isOpenInvoice(status: string | null | undefined): boolean {
  return (OPEN_INVOICE_STATUSES as readonly string[]).includes(status ?? '');
}

export function isInvoicePastDue(
  inv: { status: string | null | undefined; due_date?: string | null },
  now: Date = new Date(),
): boolean {
  // Past due from the day after the due date, by the Danish calendar.
  return isOpenInvoice(inv.status) && !!inv.due_date && daysSinceDue(inv.due_date, now) > 0;
}

/** Issued invoices (never drafts or cancelled) in a calendar year, DKK and each other currency apart. */
export function invoicedInYear(
  invoices: Array<{ status: string | null | undefined; amount: number | string | null; currency?: string | null; issued_at?: string | null; created_at: string }>,
  year: number,
) {
  return sumByCurrency(
    invoices.filter(i => isIssuedInvoice(i.status) && new Date(i.issued_at || i.created_at).getFullYear() === year),
    i => i.amount, i => i.currency);
}
