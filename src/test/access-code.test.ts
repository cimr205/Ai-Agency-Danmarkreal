import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.fn();
vi.mock('@/lib/functions', async (orig) => {
  const actual = await orig<typeof import('@/lib/functions')>();
  return { ...actual, invokeFunction: (...a: unknown[]) => invoke(...a) };
});

import { AppError } from '@/lib/functions';
import { redeemAccessCode } from '@/lib/accessCode';

describe('redeemAccessCode', () => {
  beforeEach(() => { invoke.mockReset(); });

  it('sends the code to the edge function and returns null on success', async () => {
    invoke.mockResolvedValue({ ok: true });
    expect(await redeemAccessCode(' Some-Code ')).toBeNull();
    expect(invoke).toHaveBeenCalledWith('redeem-access-code', { body: { code: ' Some-Code ' } });
  });

  it.each([
    ['invalid_code', 'invalid'],
    ['rate_limited', 'rateLimited'],
    ['not_admin', 'notAdmin'],
    ['already_subscribed', 'alreadySubscribed'],
  ])('maps server code %s to %s', async (code, key) => {
    invoke.mockRejectedValue(new AppError({ functionName: 'redeem-access-code', kind: 'http', code }));
    expect(await redeemAccessCode('x')).toBe(key);
  });

  it('falls back to a generic failure', async () => {
    invoke.mockRejectedValue(new Error('network'));
    expect(await redeemAccessCode('x')).toBe('failed');
  });
});
