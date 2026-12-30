// One place for invoice money so creating and editing a draft cannot disagree.

// The toFixed step undoes binary noise first: 4.02 × 25 % is 1.005, not 1.00499999.
export const roundOre = (n: number) => Math.round(Number(((Number(n) || 0) * 100).toFixed(6))) / 100;

/** Lines copied from a quote have no `total`; derive it from quantity × price. */
export function withLineTotals<T extends { quantity?: number; unit_price?: number; total?: number }>(lines: T[]): (T & { total: number })[] {
  return lines.map(l => ({ ...l, total: Number.isFinite(l.total) ? Number(l.total) : Number(l.quantity) * Number(l.unit_price) }));
}

/** Did an edit change anything that money is calculated from? */
export function sameAmounts(a: { quantity?: number; unit_price?: number; total: number }[], b: typeof a): boolean {
  return a.length === b.length && a.every((l, i) => l.quantity === b[i].quantity && l.unit_price === b[i].unit_price && l.total === b[i].total);
}

/** Totals for invoice lines. With `inclusive`, the line totals already contain VAT. */
export function invoiceTotals(lines: { total: number }[], vatRate: number, inclusive: boolean) {
  const lineSum = roundOre(lines.reduce((s, l) => s + l.total, 0));
  const subtotal = inclusive ? roundOre(lineSum / (1 + vatRate / 100)) : lineSum;
  // Inclusive: VAT is the difference, so the total is exactly what was typed.
  const vatAmount = inclusive ? roundOre(lineSum - subtotal) : roundOre(subtotal * (vatRate / 100));
  return { lineSum, subtotal, vatAmount, total: roundOre(subtotal + vatAmount) };
}

/**
 * Were a stored invoice's lines typed including VAT? Older rows have no flag, but
 * then the lines add up to the total rather than to the subtotal.
 */
export function linesIncludeVat(invoice: { lines: { total: number }[]; subtotal: number | null; amount: number | null; vat_rate: number | null; prices_include_vat?: boolean | null }): boolean {
  if (invoice.prices_include_vat != null) return invoice.prices_include_vat;
  if (!invoice.vat_rate) return false;
  const lineSum = invoice.lines.reduce((s, l) => s + l.total, 0);
  const ore = (n: number) => Math.abs(Math.round((lineSum - n) * 100));
  const toTotal = ore(Number(invoice.amount));
  return toTotal <= 2 && toTotal < ore(Number(invoice.subtotal));
}
