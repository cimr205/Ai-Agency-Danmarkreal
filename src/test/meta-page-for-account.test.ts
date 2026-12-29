/* eslint-disable @typescript-eslint/no-explicit-any -- hand-written fakes for the database client */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageForAccount } from '../../supabase/functions/_shared/metaPage';

const secret = 'k'.repeat(32);
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
async function encrypted(token: string) {
  const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { page_access_token_ciphertext: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token)))), page_token_iv: b64(iv) };
}

const db = (status: string, rows: unknown[]) => ({
  from: (table: string) => {
    const result = table === 'meta_connections' ? { data: { status } } : { data: rows };
    const chain: any = { select: () => chain, eq: () => chain, maybeSingle: async () => result, then: (r: any) => r(result) };
    return chain;
  },
});

afterEach(() => vi.unstubAllGlobals());

describe('the Page that answers for an account', () => {
  it('finds the right Page for Instagram when the company has several (INT-5)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json({ instagram_business_account: { id: url.includes('/p2?') ? 'ig-2' : 'ig-1' } })));
    const rows = [{ page_id: 'p1', ...await encrypted('t1') }, { page_id: 'p2', ...await encrypted('t2') }];
    expect(await pageForAccount(db('connected', rows), 'co', 'instagram', 'ig-2', 'v26.0', secret)).toMatchObject({ pageId: 'p2', token: 't2' });
  });

  it('answers for nobody once disconnected, even with a leftover row (INT-2)', async () => {
    const rows = [{ page_id: 'p1', ...await encrypted('t1') }];
    await expect(pageForAccount(db('disconnected', rows), 'co', 'facebook', 'p1', 'v26.0', secret)).rejects.toThrow('No connected Page');
  });

  it('is what the sales worker uses', () => {
    expect(readFileSync('growth-os/conductor/ports.ts', 'utf8')).toContain('pageForAccount(db, companyId, platform, accountId');
  });
});
