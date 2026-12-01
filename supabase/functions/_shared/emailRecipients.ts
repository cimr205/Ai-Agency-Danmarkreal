/** Pure module (no Deno or URL imports), so vitest can run it. */

/** The plain, lower-case address from "a@b.dk" or "Name <a@b.dk>". */
export function parseAddress(recipient: unknown): string | null {
  if (typeof recipient !== "string") return null;
  const address = (/<([^<>]*)>\s*$/.exec(recipient)?.[1] ?? recipient).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+$/.test(address) ? address : null;
}

/**
 * Whether exactly this address is among the recipients. Never a substring
 * match: an empty address would match every email, and "o@b.dk" would match
 * "bo@b.dk".
 */
export function isRecipient(recipients: unknown, email: string | null | undefined): boolean {
  const address = parseAddress(email);
  return address !== null && Array.isArray(recipients) && recipients.some((r) => parseAddress(r) === address);
}
