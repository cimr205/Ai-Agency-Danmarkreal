// One-time codes for Flexii phone-number verification.
//
// The code is generated with a CSPRNG and stored only as
// HMAC-SHA256(pepper, "<request id>:<code>"). The pepper lives in the edge
// function environment (PHONE_VERIFICATION_CODE_PEPPER), never in the
// database, so a leaked row cannot be brute forced offline against the small
// numeric code space. Binding the request id into the MAC stops a hash from one
// request being replayed against another.

export const PHONE_VERIFICATION_CODE_LENGTH = 6;
export const MIN_PEPPER_LENGTH = 32;

/** Uniform 6-digit code via rejection sampling (no modulo bias). */
export function generateVerificationCode(
  getRandomValues: (array: Uint32Array) => Uint32Array = (array) => crypto.getRandomValues(array),
): string {
  const space = 10 ** PHONE_VERIFICATION_CODE_LENGTH;
  const limit = Math.floor(0x1_0000_0000 / space) * space;
  const buffer = new Uint32Array(1);
  for (;;) {
    getRandomValues(buffer);
    if (buffer[0] < limit) return String(buffer[0] % space).padStart(PHONE_VERIFICATION_CODE_LENGTH, '0');
  }
}

export function normalizeSubmittedCode(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  const digits = code.replace(/\s|-/g, '');
  return new RegExp(`^[0-9]{${PHONE_VERIFICATION_CODE_LENGTH}}$`).test(digits) ? digits : null;
}

export function isUsablePepper(pepper: string | undefined | null): pepper is string {
  return typeof pepper === 'string' && pepper.length >= MIN_PEPPER_LENGTH;
}

export async function hashVerificationCode(pepper: string, requestId: string, code: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${requestId}:${code}`));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Reads the session_id claim from an already-verified Supabase access token. */
export function sessionIdFromJwt(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=');
    const claims = JSON.parse(atob(base64)) as { session_id?: unknown };
    return typeof claims.session_id === 'string' && claims.session_id ? claims.session_id : null;
  } catch {
    return null;
  }
}
