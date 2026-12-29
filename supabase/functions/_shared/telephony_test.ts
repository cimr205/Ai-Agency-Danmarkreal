import { assertEquals } from "jsr:@std/assert@1";
import { isE164, isPlatformAccount, isTelephonyManager, mayPlaceCalls, ownNumbers } from "./telephony.ts";

const db = (answers: Record<string, { data?: unknown; error?: unknown }>) => ({
  rpc: (name: string) => Promise.resolve(answers[name] ?? { data: null, error: { message: "no answer" } }),
});

Deno.test("only owners and admins manage telephony", async () => {
  assertEquals(await isTelephonyManager(db({ is_company_admin: { data: true }, has_role: { data: false } }), "u"), true);
  assertEquals(await isTelephonyManager(db({ is_company_admin: { data: false }, has_role: { data: true } }), "u"), true);
  assertEquals(await isTelephonyManager(db({ is_company_admin: { data: false }, has_role: { data: false } }), "u"), false);
  assertEquals(await isTelephonyManager(db({}), "u"), false);
});

Deno.test("read-only members and failed lookups cannot place calls", async () => {
  assertEquals(await mayPlaceCalls(db({ is_readonly: { data: false } }), "u"), true);
  assertEquals(await mayPlaceCalls(db({ is_readonly: { data: true } }), "u"), false);
  assertEquals(await mayPlaceCalls(db({}), "u"), false);
});

Deno.test("a company sees only its own numbers on the platform account", () => {
  const all = [{ sid: "PN1" }, { sid: "PN2" }, {}];
  assertEquals(ownNumbers(all, ["PN2", null]), [{ sid: "PN2" }]);
  assertEquals(ownNumbers(all, []), []);
});

Deno.test("platform account and number format checks", () => {
  assertEquals(isPlatformAccount("AC1", "AC1"), true);
  assertEquals(isPlatformAccount("AC1", "AC2"), false);
  assertEquals(isPlatformAccount(undefined, undefined), false);
  assertEquals(isE164("+4512345678"), true);
  for (const bad of ["12345678", "+45 12 34 56 78", "+0451234567", "client:abc", "", null]) assertEquals(isE164(bad), false);
});
