import { describe, expect, it } from 'vitest';
import { codeLimit, parseCodeHashes } from '../../supabase/functions/_shared/accessCode';

const plain = 'a'.repeat(64);
const capped = 'b'.repeat(64);
const dated = 'c'.repeat(64);

describe('access code limits', () => {
  const secret = `${plain}, ${capped}:3\n${dated}::2027-01-31, not-a-hash`;

  it('keeps plain codes valid and unlimited', () => {
    expect(parseCodeHashes(secret)).toEqual([plain, capped, dated]);
    expect(codeLimit(secret, plain)).toEqual({ maxCompanies: null, expiresAt: null });
  });

  it('reads an optional company cap and expiry date', () => {
    expect(codeLimit(secret, capped)).toEqual({ maxCompanies: 3, expiresAt: null });
    expect(codeLimit(secret, dated)).toEqual({ maxCompanies: null, expiresAt: Date.parse('2027-01-31T23:59:59.999Z') });
  });
});
