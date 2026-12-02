// Single source of truth for which invoice statuses count as what.
// Must stay in sync with get_dashboard_summary() (see
// supabase/migrations/20261202170000_fix_invoice_aggregates_exclude_drafts.sql)
// and docs/qa/FINANCE_DEFINITIONS.md.
//
//   issued  = the invoice has actually been issued to the customer.
//             A 'draft' is not issued; a 'cancelled' invoice is void.
//   open    = issued but not yet paid (money the customer still owes).
//   overdue = open and past its due date.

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
  return isOpenInvoice(inv.status) && !!inv.due_date && new Date(inv.due_date) < now;
}

/** Sum of issued invoices (never drafts or cancelled) in a calendar year. */
export function invoicedInYear(
  invoices: Array<{ status: string | null | undefined; amount: number | string | null; issued_at?: string | null; created_at: string }>,
  year: number,
): number {
  return invoices
    .filter(i => isIssuedInvoice(i.status) && new Date(i.issued_at || i.created_at).getFullYear() === year)
    .reduce((s, i) => s + Number(i.amount || 0), 0);
}
