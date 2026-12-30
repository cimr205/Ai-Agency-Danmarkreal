import { formatDocumentAmount } from '@/contexts/CurrencyContext';

/** Money in a currency other than DKK. There are no exchange rates here: unlike currencies are never added. */
export interface Money { currency: string; amount: number }

/** The DKK sum, and one sum per other currency. */
export function sumByCurrency<T>(
  rows: T[],
  amount: (row: T) => number | string | null | undefined,
  currency: (row: T) => string | null | undefined,
): { dkk: number; other: Money[] } {
  let dkk = 0;
  const other = new Map<string, number>();
  for (const row of rows) {
    const code = currency(row) || 'DKK';
    const value = Number(amount(row) || 0);
    if (code === 'DKK') dkk += value;
    else other.set(code, (other.get(code) ?? 0) + value);
  }
  return { dkk, other: [...other].sort(([a], [b]) => a.localeCompare(b)).map(([code, value]) => ({ currency: code, amount: value })) };
}

/** A DKK total as already formatted, with the other currencies listed beside it. */
export function withOtherCurrencies(dkkText: string, dkk: number, other: Money[] = []): string {
  const rest = other.filter((m) => m.amount !== 0).map((m) => formatDocumentAmount(m.amount, m.currency));
  if (!rest.length) return dkkText;
  return (dkk === 0 ? rest : [dkkText, ...rest]).join(' + ');
}
