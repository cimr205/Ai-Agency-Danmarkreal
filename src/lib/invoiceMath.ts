// One place for invoice money so creating and editing a draft cannot disagree.

export const roundOre = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Totals for invoice lines. With `inclusive`, the line totals already contain VAT. */
export function invoiceTotals(lines: { total: number }[], vatRate: number, inclusive: boolean) {
  const lineSum = roundOre(lines.reduce((s, l) => s + l.total, 0));
  const subtotal = inclusive ? roundOre(lineSum / (1 + vatRate / 100)) : lineSum;
  // Inclusive: VAT is the difference, so the total is exactly what was typed.
  const vatAmount = inclusive ? roundOre(lineSum - subtotal) : roundOre(subtotal * (vatRate / 100));
  return { lineSum, subtotal, vatAmount, total: roundOre(subtotal + vatAmount) };
}

/**
 * Were a stored invoice's lines typed including VAT? The row has no flag, but
 * then the lines add up to the total rather than to the subtotal.
 */
export function linesIncludeVat(invoice: { lines: { total: number }[]; subtotal: number | null; amount: number | null; vat_rate: number | null }): boolean {
  if (!invoice.vat_rate) return false;
  const lineSum = roundOre(invoice.lines.reduce((s, l) => s + l.total, 0));
  return Math.abs(lineSum - Number(invoice.amount)) <= 0.02 && Math.abs(lineSum - Number(invoice.subtotal)) > 0.02;
}
