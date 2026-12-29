import type { InvoiceWithCustomer } from '@/hooks/api/useFinance';
import { daysSinceDue } from '@/lib/businessDate';
import { isInvoicePastDue } from '@/lib/invoiceStatus';
import { formatDocumentAmount } from '@/contexts/CurrencyContext';
import { sumByCurrency, withOtherCurrencies, type Money } from '@/lib/money';
import { type PriorityItem, type Tr } from './types';

/** Days past due (positive) or until due (negative). Null when there is no due date. */
export function daysPastDue(inv: Pick<InvoiceWithCustomer, 'due_date'>, now: Date): number | null {
  return inv.due_date ? daysSinceDue(inv.due_date, now) : null;
}

export function isOverdue(inv: Pick<InvoiceWithCustomer, 'status' | 'due_date'>, now: Date): boolean {
  // Without a due date the stored status is all there is. Otherwise the same
  // rule as the database and the invoice list: open and past its due date.
  if (inv.status === 'overdue' && !inv.due_date) return true;
  return isInvoicePastDue(inv, now);
}

export function financePriorities(invoices: InvoiceWithCustomer[], base: string, fmt: (n: number) => string, tr: Tr, now: Date = new Date()): PriorityItem[] {
  const items: PriorityItem[] = [];
  // An invoice in another currency is shown in that currency, never converted.
  const money = (inv: InvoiceWithCustomer) => inv.currency && inv.currency !== 'DKK' ? formatDocumentAmount(inv.amount, inv.currency) : fmt(inv.amount);
  const href = `${base}/finance/invoices`;
  const drafts = invoices.filter((inv) => inv.status === 'draft' && !isOverdue(inv, now));

  for (const inv of invoices) {
    const customer = inv.customers?.name ?? '';
    const days = daysPastDue(inv, now);
    if (isOverdue(inv, now)) {
      const n = Math.max(days ?? 0, 1);
      items.push({ id: `od-${inv.id}`, tier: 1, score: n * 100 + inv.amount / 100, title: tr(customer ? 'sec.fin.overdueAt' : 'sec.fin.overdue', { no: inv.invoice_number, n, customer }), detail: money(inv), href, cta: tr('sec.cta.sendReminder') });
    } else if (inv.status === 'sent' && days !== null && days <= 0 && days >= -7) {
      const n = Math.abs(days);
      items.push({ id: `due-${inv.id}`, tier: 2, score: 100 - n * 10 + inv.amount / 1000, title: tr(n === 0 ? 'sec.fin.dueToday' : 'sec.fin.dueSoon', { no: inv.invoice_number, n }), detail: customer ? `${customer} · ${money(inv)}` : money(inv), href, cta: tr('sec.cta.openInvoices') });
    }
  }

  if (drafts.length > 0) {
    const sum = sumByCurrency(drafts, (i) => i.amount, (i) => i.currency);
    items.push({ id: 'drafts', tier: 3, score: sum.dkk, title: tr('sec.fin.drafts', { n: drafts.length }), detail: tr('sec.fin.draftsDetail', { value: withOtherCurrencies(fmt(sum.dkk), sum.dkk, sum.other) }), href, cta: tr('sec.cta.openInvoices') });
  }
  if (invoices.length === 0) items.push({ id: 'first', tier: 3, score: 1, title: tr('sec.fin.noInvoices'), detail: tr('sec.fin.noInvoicesDetail'), href: `${href}?create=true`, cta: tr('sec.cta.createInvoice') });
  return items;
}

export interface AgingBucket { key: 'd7' | 'd30' | 'd30plus'; count: number; value: number; other: Money[] }

/** `value` is DKK; invoices in other currencies are summed apart in `other`. */
export function agingBuckets(invoices: InvoiceWithCustomer[], now: Date = new Date()): AgingBucket[] {
  const rows: InvoiceWithCustomer[][] = [[], [], []];
  for (const inv of invoices) {
    if (!isOverdue(inv, now)) continue;
    const days = Math.max(daysPastDue(inv, now) ?? 1, 1);
    rows[days <= 7 ? 0 : days <= 30 ? 1 : 2].push(inv);
  }
  return (['d7', 'd30', 'd30plus'] as const).map((key, i) => {
    const sum = sumByCurrency(rows[i], (inv) => inv.amount, (inv) => inv.currency);
    return { key, count: rows[i].length, value: sum.dkk, other: sum.other };
  });
}
