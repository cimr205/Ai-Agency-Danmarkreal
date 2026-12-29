/* eslint-disable @typescript-eslint/no-explicit-any -- hand-written fakes for the database client */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unsubscribeRecipient } from '../../supabase/functions/email-track/unsubscribe.ts';

type Row = Record<string, unknown>;
const R1 = '11111111-1111-4111-8111-111111111111';

function fakeDb(opts: { failSuppression?: number; failLookup?: boolean } = {}) {
  const recipients: Row[] = [{ id: '11111111-1111-4111-8111-111111111111', campaign_id: 'c1', company_id: 'co', email: 'Ane@Firma.dk ', unsubscribed_at: null }];
  const suppression: Row[] = [];
  const counter = { unsubs: 0 };
  let suppressionFailures = opts.failSuppression ?? 0;
  const db = {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let patch: Row | null = null;
      const chain = {
        select: () => chain,
        limit: () => chain,
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain; },
        is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return chain; },
        update: (p: Row) => { patch = p; return chain; },
        maybeSingle: async () => opts.failLookup
          ? { data: null, error: { message: 'timeout' } }
          : { data: recipients.find((r) => filters.every((f) => f(r))) ?? null, error: null },
        upsert: async (row: Row, o: { ignoreDuplicates?: boolean }) => {
          if (suppressionFailures-- > 0) return { error: { message: 'connection reset' } };
          const key = `${row.company_id}|${String(row.email).trim().toLowerCase()}`;
          const existing = suppression.find((s) => `${s.company_id}|${String(s.email).trim().toLowerCase()}` === key);
          if (!existing) suppression.push(row); else if (!o.ignoreDuplicates) Object.assign(existing, row);
          return { error: null };
        },
        then: (resolve: (v: unknown) => unknown) => {
          const matched = (table === 'bulk_email_recipients' ? recipients : []).filter((r) => filters.every((f) => f(r)));
          if (patch) matched.forEach((r) => Object.assign(r, patch));
          return Promise.resolve({ data: matched.map((r) => ({ id: r.id })), error: null }).then(resolve);
        },
      };
      return chain;
    },
    async rpc(fn: string) { if (fn === 'increment_campaign_unsubs') counter.unsubs++; return { error: null }; },
  };
  return { db, recipients, suppression, counter };
}

describe('unsubscribe keeps the recipient suppressed for future campaigns', () => {
  it('reports failure (not success) when the suppression cannot be written', async () => {
    const { db, suppression } = fakeDb({ failSuppression: 1 });
    await expect(unsubscribeRecipient(db, R1)).rejects.toThrow(/Suppression failed/);
    expect(suppression).toHaveLength(0);
  });

  it('a repeated click completes a half-finished earlier unsubscribe', async () => {
    // The state the old code left after a failed suppression upsert.
    const { db, recipients, suppression, counter } = fakeDb();
    recipients[0].unsubscribed_at = '2026-12-01T00:00:00.000Z';
    expect(await unsubscribeRecipient(db, R1)).toBe('unsubscribed');
    expect(suppression).toHaveLength(1);
    expect(suppression[0]).toMatchObject({ company_id: 'co', reason: 'unsubscribe' });
    expect(counter.unsubs).toBe(0);
  });

  it('retries after a failure and counts the unsubscribe once across clicks', async () => {
    const { db, recipients, suppression, counter } = fakeDb({ failSuppression: 1 });
    await expect(unsubscribeRecipient(db, R1)).rejects.toThrow();
    await Promise.all([unsubscribeRecipient(db, R1), unsubscribeRecipient(db, R1)]);
    expect(suppression).toHaveLength(1);
    expect(recipients[0].unsubscribed_at).toBeTruthy();
    expect(counter.unsubs).toBe(1);
  });

  it('keeps an existing suppression reason (e.g. hard bounce) and distinguishes a DB error from an unknown link', async () => {
    const { db, suppression } = fakeDb();
    suppression.push({ company_id: 'co', email: 'ane@firma.dk', reason: 'hard_bounce' });
    await unsubscribeRecipient(db, R1);
    expect(suppression).toEqual([{ company_id: 'co', email: 'ane@firma.dk', reason: 'hard_bounce' }]);
    expect(await unsubscribeRecipient(fakeDb().db, '22222222-2222-4222-8222-222222222222')).toBe('not_found');
    expect(await unsubscribeRecipient(fakeDb({ failLookup: true }).db, 'not-a-uuid')).toBe('not_found');
    await expect(unsubscribeRecipient(fakeDb({ failLookup: true }).db, R1)).rejects.toThrow(/lookup failed/);
  });
});

it('the campaign worker does not send when the suppression check fails', () => {
  const src = readFileSync('supabase/functions/process-campaign-email-jobs/index.ts', 'utf-8');
  const check = src.indexOf("from('email_suppression_list')");
  const send = src.indexOf('gmail.googleapis.com', check);
  expect(check).toBeGreaterThan(-1);
  expect(src.slice(check, send)).toMatch(/if \(suppressionError\) throw/);
});

it('the worker normalizes like the Postgres generated column (spaces only)', () => {
  const src = readFileSync('supabase/functions/process-campaign-email-jobs/index.ts', 'utf-8');
  const body = /const postgresNormalizedEmail = \(email: string\) => (.+)/.exec(src)![1];
  const normalize = new Function('email', `return ${body}`) as (e: string) => string;
  expect(normalize('  Ane@Firma.DK ')).toBe('ane@firma.dk');
  expect(normalize('ane@firma.dk\t')).toBe('ane@firma.dk\t');
  expect(normalize('ane@firma.dk\u00a0')).toBe('ane@firma.dk\u00a0');
});

describe('unsubscribe link of a deleted recipient (DATA-6)', () => {
  it('still suppresses the address the delivery went to', async () => {
    const suppression: Row[] = [];
    const db = {
      from: (table: string) => {
        let column = '';
        const chain: any = {
          select: () => chain, limit: () => chain,
          eq: (c: string) => { column = c; return chain; },
          maybeSingle: async () => ({ data: table === 'email_delivery_jobs' && column === 'payload->>deleted_recipient_id' ? { company_id: 'co', recipient_email: 'ane@firma.dk' } : null, error: null }),
          upsert: async (row: Row) => { suppression.push(row); return { error: null }; },
        };
        return chain;
      },
      rpc: async () => ({ error: null }),
    };
    expect(await unsubscribeRecipient(db, R1)).toBe('unsubscribed');
    expect(suppression[0]).toMatchObject({ company_id: 'co', email: 'ane@firma.dk' });
  });
});

it('the campaign worker renews its lease before sending (DB-3)', () => {
  const src = readFileSync('supabase/functions/process-campaign-email-jobs/index.ts', 'utf-8');
  const renew = src.indexOf("rpc('renew_email_delivery_lease'");
  expect(renew).toBeGreaterThan(-1);
  expect(renew).toBeLessThan(src.indexOf('messages/send'));
});
