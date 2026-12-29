// Which mailbox a person may send from. A mailbox row follows the person when
// they reconnect it at another company, so it is only ever used for the company
// that owns it and while its owner is still a member there. No URL imports.

// deno-lint-ignore no-explicit-any
type Db = any;

/**
 * The connected Gmail account of `userId` in `companyId` (by default the company
 * they belong to now), or null. Throws when it cannot be told.
 */
export async function memberGmailAccount(db: Db, userId: string, companyId?: string) {
  const { data: profile, error: profileError } = await db.from("profiles").select("company_id").eq("user_id", userId).maybeSingle();
  if (profileError) throw new Error(`membership check: ${profileError.message}`);
  const company = profile?.company_id;
  if (!company || (companyId && company !== companyId)) return null;
  const { data: deactivated, error: staffError } = await db.rpc("user_is_deactivated", { _user_id: userId });
  if (staffError) throw new Error(`membership check: ${staffError.message}`);
  if (deactivated !== false) return null;
  const { data: account, error } = await db.from("email_accounts").select("*")
    .eq("company_id", company).eq("user_id", userId).eq("provider", "gmail").eq("status", "connected").maybeSingle();
  if (error) throw new Error(`mailbox lookup: ${error.message}`);
  return account ?? null;
}

/** One lookup per company and user for the length of a run. */
export function memberMailboxCache<T>(load: (companyId: string, userId: string) => Promise<T>) {
  const cache = new Map<string, Promise<T>>();
  return (companyId: string, userId: string): Promise<T> => {
    const key = `${companyId}:${userId}`;
    let pending = cache.get(key);
    if (!pending) cache.set(key, pending = load(companyId, userId));
    return pending;
  };
}
