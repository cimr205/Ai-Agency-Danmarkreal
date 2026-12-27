// Access rules for telephony that can spend the platform's Twilio money or
// show what is on the platform's Twilio account. No URL imports (testable).

// deno-lint-ignore no-explicit-any
type Db = any;

/** Outbound calls per company per 24 hours on the platform account. */
export const PLATFORM_DAILY_CALL_LIMIT = 100;

const E164 = /^\+[1-9][0-9]{7,14}$/;
export const isE164 = (value: unknown): value is string => typeof value === "string" && E164.test(value);

export const isPlatformAccount = (accountSid: string | null | undefined, platformSid: string | null | undefined) =>
  !!accountSid && !!platformSid && accountSid === platformSid;

/** Owner or admin of the caller's company. A failed lookup denies. */
export async function isTelephonyManager(db: Db, userId: string): Promise<boolean> {
  const [admin, owner] = await Promise.all([
    db.rpc("is_company_admin", { _user_id: userId }),
    db.rpc("has_role", { _user_id: userId, _role: "owner" }),
  ]);
  return admin.data === true || owner.data === true;
}

/** Everyone but read-only members may place calls. A failed lookup denies. */
export async function mayPlaceCalls(db: Db, userId: string): Promise<boolean> {
  const { data, error } = await db.rpc("is_readonly", { _user_id: userId });
  return !error && data === false;
}

/** Numbers of the account that this company owns, per its provision records. */
export function ownNumbers<T extends { sid?: string }>(numbers: T[], provisionedSids: (string | null)[]): T[] {
  const own = new Set(provisionedSids.filter(Boolean));
  return numbers.filter((n) => !!n.sid && own.has(n.sid));
}
