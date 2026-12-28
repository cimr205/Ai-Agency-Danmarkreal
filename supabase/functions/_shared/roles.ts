// deno-lint-ignore no-explicit-any
type Db = any;

/** Owner or company admin. A failed lookup denies. */
export async function isCompanyManager(db: Db, userId: string): Promise<boolean> {
  const [admin, owner] = await Promise.all([
    db.rpc("is_company_admin", { _user_id: userId }),
    db.rpc("has_role", { _user_id: userId, _role: "owner" }),
  ]);
  return admin.data === true || owner.data === true;
}
