import { describe, expect, it } from 'vitest';
import {
  buildVerificationSms,
  decryptSmsBody,
  encryptSmsBody,
  generateVerificationCode,
  hashVerificationCode,
  isUsablePepper,
  normalizePairingCode,
  normalizeSubmittedCode,
  sessionIdFromJwt,
} from '../../supabase/functions/_shared/phoneVerificationCode';

describe('phone verification one-time codes', () => {
  it('generates six-digit codes from a CSPRNG without modulo bias', () => {
    for (let i = 0; i < 200; i++) expect(generateVerificationCode()).toMatch(/^\d{6}$/);
    // A value above the unbiased limit is rejected and redrawn.
    const values = [0xffff_ffff, 42];
    const code = generateVerificationCode((array) => { array[0] = values.shift() as number; return array; });
    expect(code).toBe('000042');
  });

  it('peppers the hash and binds it to the request', async () => {
    const pepper = 'p'.repeat(32);
    const hash = await hashVerificationCode(pepper, 'request-1', '123456');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashVerificationCode(pepper, 'request-1', '123456')).toBe(hash);
    expect(await hashVerificationCode(pepper, 'request-2', '123456')).not.toBe(hash);
    expect(await hashVerificationCode('q'.repeat(32), 'request-1', '123456')).not.toBe(hash);
  });

  it('validates input and configuration', () => {
    expect(normalizeSubmittedCode(' 123 456 ')).toBe('123456');
    expect(normalizeSubmittedCode('12345')).toBeNull();
    expect(normalizeSubmittedCode(123456)).toBeNull();
    expect(isUsablePepper('short')).toBe(false);
    expect(isUsablePepper(undefined)).toBe(false);
    expect(isUsablePepper('x'.repeat(32))).toBe(true);
  });

  it('reads the session id claim from a verified access token', () => {
    const payload = btoa(JSON.stringify({ sub: 'u', session_id: 'sess-1' })).replace(/=+$/, '');
    expect(sessionIdFromJwt(`h.${payload}.s`)).toBe('sess-1');
    expect(sessionIdFromJwt('garbage')).toBeNull();
  });

  it('encrypts queued SMS so the code is never stored in plaintext', async () => {
    const pepper = 'p'.repeat(32);
    const body = buildVerificationSms('123456');
    const sealed = await encryptSmsBody(pepper, body);
    expect(sealed.ciphertext).not.toContain('123456');
    expect(await decryptSmsBody(pepper, sealed.ciphertext, sealed.iv)).toBe(body);
    await expect(decryptSmsBody('q'.repeat(32), sealed.ciphertext, sealed.iv)).rejects.toThrow();
  });

  it('keeps the SMS within one GSM-7 message', () => {
    const body = buildVerificationSms('123456');
    expect(body.length).toBeLessThanOrEqual(160);
    // GSM-7 basic set covers Danish letters; nothing else outside ASCII.
    expect(/^[\x20-\x7EæøåÆØÅ]+$/.test(body)).toBe(true);
  });

  it('normalizes gateway pairing codes', () => {
    expect(normalizePairingCode('abcd-efgh-23')).toBe('ABCDEFGH23');
    expect(normalizePairingCode('ABCDEFGHI0')).toBeNull();
    expect(normalizePairingCode('short')).toBeNull();
  });
});
