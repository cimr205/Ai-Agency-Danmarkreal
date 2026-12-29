import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { memberGmailAccount, memberMailboxCache } from "./memberMailbox.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
function db(tables: Record<string, Any[]>, deactivated = false) {
  const from = (table: string) => {
    let rows = tables[table] ?? [];
    const q: Any = {
      select: () => q,
      eq: (k: string, v: unknown) => (rows = rows.filter((r) => r[k] === v), q),
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
    };
    return q;
  };
  return { from, rpc: () => Promise.resolve({ data: deactivated, error: null }) };
}
const account = (company_id: string) => ({ id: `mail-${company_id}`, company_id, user_id: "u", provider: "gmail", status: "connected" });

Deno.test("a mailbox that moved to another company cannot send for the old one", async () => {
  const moved = db({ profiles: [{ user_id: "u", company_id: "b" }], email_accounts: [account("b")] });
  assertEquals(await memberGmailAccount(moved, "u", "a"), null);
  assertEquals((await memberGmailAccount(moved, "u", "b"))?.id, "mail-b");
});

Deno.test("a former member's mailbox still linked to the company is not used", async () => {
  const left = db({ profiles: [{ user_id: "u", company_id: "b" }], email_accounts: [account("a")] });
  assertEquals(await memberGmailAccount(left, "u", "a"), null);
  assertEquals(await memberGmailAccount(left, "u"), null);
  const deactivated = db({ profiles: [{ user_id: "u", company_id: "a" }], email_accounts: [account("a")] }, true);
  assertEquals(await memberGmailAccount(deactivated, "u", "a"), null);
});

Deno.test("the run cache keeps companies apart", async () => {
  const get = memberMailboxCache((companyId, userId) => Promise.resolve(`${companyId}/${userId}`));
  assertEquals([await get("a", "u"), await get("b", "u")], ["a/u", "b/u"]);
});
