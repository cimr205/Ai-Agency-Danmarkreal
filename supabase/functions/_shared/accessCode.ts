/** Normalises a typed access code: trims and lower-cases it. */
export function normalizeAccessCode(code: string): string {
  return code.trim().toLowerCase();
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Parses the ACCESS_CODE_SHA256 secret: comma/whitespace separated hex hashes. */
export function parseCodeHashes(secret: string | undefined): string[] {
  return (secret ?? "")
    .split(/[\s,]+/)
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^[0-9a-f]{64}$/.test(h));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Returns the matching hash, or null. Compares every hash so timing does not leak which. */
export async function matchAccessCode(code: string, hashes: string[]): Promise<string | null> {
  const normalized = normalizeAccessCode(code);
  if (!normalized || normalized.length > 200) return null;
  const hash = await sha256Hex(normalized);
  let match: string | null = null;
  for (const h of hashes) if (constantTimeEqual(hash, h)) match = h;
  return match;
}

export const MAX_FAILED_ATTEMPTS_PER_HOUR = 5;
