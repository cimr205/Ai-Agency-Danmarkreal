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

// Made up by our own code because customers.email is required: the old lead
// import, and the Dinero and e-conomic syncs.
const GENERATED_ADDRESS = /^noemail-[^@]*@placeholder\.local$|@ukendt\.dk$/;

/** The address you can write to, or null if there is none. */
export function contactEmail(email: string | null | undefined): string | null {
  const address = parseAddress(email);
  return address && !GENERATED_ADDRESS.test(address) ? address : null;
}
