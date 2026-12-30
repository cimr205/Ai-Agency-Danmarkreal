/** Normalises a typed access code: trims and lower-cases it. */
export function normalizeAccessCode(code: string): string {
  return code.trim().toLowerCase();
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface CodeLimit { maxCompanies: number | null; expiresAt: number | null }

// "hash", "hash:maxCompanies" or "hash:maxCompanies:YYYY-MM-DD" (either part may
// be empty). A plain hash has no limit.
const ENTRY = /^([0-9a-f]{64})(?::([0-9]*))?(?::(\d{4}-\d{2}-\d{2}))?$/;
const entries = (secret: string | undefined) =>
  (secret ?? "").split(/[\s,]+/).map((e) => ENTRY.exec(e.trim().toLowerCase())).filter((m): m is RegExpExecArray => !!m);

/** Parses the ACCESS_CODE_SHA256 secret: comma/whitespace separated entries. */
export function parseCodeHashes(secret: string | undefined): string[] {
  return entries(secret).map((m) => m[1]);
}

/** The limit of one matched code. It expires at the end of its date (UTC). */
export function codeLimit(secret: string | undefined, hash: string): CodeLimit {
  const m = entries(secret).find((e) => e[1] === hash);
  return {
    maxCompanies: m?.[2] ? Number(m[2]) : null,
    expiresAt: m?.[3] ? Date.parse(`${m[3]}T23:59:59.999Z`) : null,
  };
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
