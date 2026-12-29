/* eslint-disable @typescript-eslint/no-explicit-any -- hand-written fakes for the database client */
import { describe, expect, it, vi } from 'vitest';
import { netLines, pushOnce, UNCONFIRMED_MESSAGE } from '../../supabase/functions/_shared/accountingPush';

const sum = (lines: Array<{ quantity: number; unitPrice: number }>) => Math.round(lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) * 100) / 100;

describe('invoice lines for accounting (DATA-5)', () => {
  it('keeps net lines as they are', () => {
    expect(netLines({ lines: [{ description: 'A', quantity: 2, unit_price: 100 }], subtotal: 200, vat_amount: 50, amount: 250 }))
      .toEqual([{ description: 'A', quantity: 2, unitPrice: 100 }]);
  });

  it('takes VAT out of lines written with prices including VAT', () => {
    const lines = netLines({ lines: [{ description: 'A', quantity: 3, unit_price: 33.33 }, { description: 'B', quantity: 1, unit_price: 25 }], subtotal: 99.99, vat_amount: 25, amount: 124.99 });
    expect(sum(lines)).toBe(99.99);
    expect(lines[0].description).toBe('A (× 3)');
  });

  it('refuses lines that match neither total', () => {
    expect(() => netLines({ lines: [{ quantity: 1, unit_price: 500 }], subtotal: 100, vat_amount: 25, amount: 125 })).toThrow('do not add up');
  });
});

function db() {
  const rows: any[] = [];
  const from = () => {
    let op: (matched: any[]) => any = (m) => m[0] ?? null;
    const preds: Array<(r: any) => boolean> = [];
    const c: any = {
      insert: async (row: any) => {
        if (rows.some((r) => r.invoice_id === row.invoice_id && r.provider === row.provider)) return { error: { code: '23505', message: 'dup' } };
        rows.push({ state: 'sending', ...row }); return { error: null };
      },
      select: () => c,
      update: (v: any) => { op = (m) => m.forEach((r) => Object.assign(r, v)); return c; },
      delete: () => { op = (m) => m.forEach((r) => rows.splice(rows.indexOf(r), 1)); return c; },
      eq: (k: string, v: unknown) => { preds.push((r) => r[k] === v); return c; },
      maybeSingle: async () => ({ data: rows.filter((r) => preds.every((p) => p(r)))[0] ?? null, error: null }),
      then: (resolve: any) => resolve({ data: op(rows.filter((r) => preds.every((p) => p(r)))), error: null }),
    };
    return c;
  };
  return { from, rows };
}
const key = { companyId: 'co', invoiceId: 'i1', provider: 'economic' as const };

describe('sending an invoice once (DATA-5)', () => {
  it('does not create it a second time', async () => {
    const d = db();
    const send = vi.fn(async () => '17');
    expect(await pushOnce(d, key, send)).toEqual({ externalRef: '17', replay: false });
    expect(await pushOnce(d, key, send)).toEqual({ externalRef: '17', replay: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('may be sent again after a refusal but not after an unknown outcome', async () => {
    const d = db();
    await expect(pushOnce(d, key, async () => { throw Object.assign(new Error('bad'), { status: 400 }); })).rejects.toThrow('bad');
    await expect(pushOnce(d, key, async () => { throw new Error('timeout'); })).rejects.toThrow('timeout');
    const send = vi.fn(async () => '18');
    await expect(pushOnce(d, key, send)).rejects.toThrow(UNCONFIRMED_MESSAGE);
    expect(send).not.toHaveBeenCalled();
    expect((await pushOnce(d, { ...key, retryUnconfirmed: true }, send)).externalRef).toBe('18');
  });
});
