/* eslint-disable @typescript-eslint/no-explicit-any -- hand-written fakes for the database client */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { GmailReconnectRequired, gmailAccessToken } from '../../supabase/functions/_shared/gmailToken';
import { ownerAndAccount } from '../../supabase/functions/_shared/journey/providers';

const google = { clientId: 'c', clientSecret: 's' };
const account = () => ({ id: 'a1', access_token: 'old', refresh_token: 'r', token_expires_at: '2020-01-01T00:00:00Z' });
const recorder = () => {
  const updates: unknown[] = [];
  return { updates, db: { from: () => ({ update: (v: unknown) => ({ eq: async () => { updates.push(v); return { error: null }; } }) }) } };
};
const answers = (status: number, body: unknown) => vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch;

describe('Gmail token refresh (INT-3)', () => {
  it('marks a revoked mailbox reconnect_required', async () => {
    const w = recorder();
    await expect(gmailAccessToken(w.db, account(), google, answers(400, { error: 'invalid_grant' }))).rejects.toBeInstanceOf(GmailReconnectRequired);
    expect(w.updates).toEqual([{ status: 'reconnect_required' }]);
  });

  it('keeps the mailbox connected when the failure is not about the grant', async () => {
    const w = recorder();
    await expect(gmailAccessToken(w.db, account(), google, answers(400, { error: 'invalid_client' }))).rejects.toThrow('refresh failed');
    expect(w.updates).toEqual([]);
  });

  it('is the only refresher of mailbox tokens in the sending functions', () => {
    for (const f of ['gmail-send/index.ts', 'gmail-sync/index.ts', 'gmail-watch/index.ts', 'process-campaign-email-jobs/index.ts', '_shared/journey/providers.ts']) {
      const source = readFileSync(`supabase/functions/${f}`, 'utf8');
      expect(source, f).not.toContain('oauth2.googleapis.com/token');
      expect(source, f).toContain('gmailAccessToken(');
    }
  });

  it('does not send from the mailbox of someone who is no longer in the company', async () => {
    const tables: Record<string, unknown[]> = {
      email_accounts: [{ id: 'gone', user_id: 'u-left' }, { id: 'here', user_id: 'u-staff' }],
      profiles: [{ user_id: 'u-staff' }],
    };
    const db = { from: (t: string) => { const c: any = { select: () => c, eq: () => c, in: () => c, order: () => c, then: (r: any) => r({ data: tables[t], error: null }) }; return c; } };
    expect((await ownerAndAccount(db as never, 'co')).id).toBe('here');
  });
});
