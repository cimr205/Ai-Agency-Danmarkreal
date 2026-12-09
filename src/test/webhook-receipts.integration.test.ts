/**
 * provider_webhook_receipts claim semantics against a real Supabase
 * (Postgres row locks + PostgREST filter parsing), not the in-memory fake.
 * Runs in qa-release.yml against the isolated local stack. Self-skips
 * without SUPABASE_SERVICE_ROLE_KEY. Never point it at production.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { claimWebhookReceipt, settleWebhookReceipt, RECEIPT_LEASE_MS } from '../../supabase/functions/_shared/webhookReceipt.ts';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(SUPABASE_URL ?? '');
const describeIfLocal = SERVICE_ROLE_KEY && isLocal ? describe : describe.skip;

describeIfLocal('webhook receipts on real Postgres', () => {
  let admin: SupabaseClient;
  const provider = `qa-test-${Date.now()}`;

  beforeAll(() => { admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY as string, { auth: { persistSession: false } }); });
  afterAll(async () => { await admin.from('provider_webhook_receipts').delete().eq('provider', provider); });

  it('re-claims a failed receipt for exactly one of many concurrent retries', async () => {
    const first = await claimWebhookReceipt(admin, { provider, externalEventId: 'evt-race', payload: {} });
    expect(first.kind).toBe('claimed');
    if (first.kind !== 'claimed') return;
    await settleWebhookReceipt(admin, first.id, 'failed', { error: 'simulated' });

    const claims = await Promise.all(Array.from({ length: 8 }, () =>
      claimWebhookReceipt(admin, { provider, externalEventId: 'evt-race', payload: {} })));
    expect(claims.filter((c) => c.kind === 'claimed')).toHaveLength(1);
    expect(claims.filter((c) => c.kind === 'in_progress')).toHaveLength(7);
  });

  it('takes over only an expired "received" lease and treats processed as duplicate', async () => {
    const { data: row } = await admin.from('provider_webhook_receipts')
      .insert({ provider, external_event_id: 'evt-lease', status: 'received', received_at: new Date(Date.now() - RECEIPT_LEASE_MS - 60_000).toISOString() })
      .select('id').single();
    expect(row).toBeTruthy();

    const takeover = await claimWebhookReceipt(admin, { provider, externalEventId: 'evt-lease', payload: {} });
    expect(takeover.kind).toBe('claimed');
    expect(await claimWebhookReceipt(admin, { provider, externalEventId: 'evt-lease', payload: {} })).toEqual({ kind: 'in_progress' });

    if (takeover.kind === 'claimed') await settleWebhookReceipt(admin, takeover.id, 'processed');
    expect(await claimWebhookReceipt(admin, { provider, externalEventId: 'evt-lease', payload: {} })).toEqual({ kind: 'duplicate', status: 'processed' });
  });
});
