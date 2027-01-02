import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isSchedulerToken } from "./schedulerAuth.ts";

const vaultSecret = "a".repeat(64);
const calls: string[] = [];
const db = (error: unknown = null) => () => ({
  rpc: (_fn: string, args: Record<string, unknown>) => {
    calls.push(String(args.candidate));
    return Promise.resolve({ data: args.candidate === vaultSecret, error });
  },
});

Deno.test("accepts the env secret without asking the database", async () => {
  calls.length = 0;
  assertEquals(await isSchedulerToken("env-secret-value", db(), "env-secret-value"), true);
  assertEquals(calls, []);
});

Deno.test("accepts the database secret, also when no env secret is set", async () => {
  assertEquals(await isSchedulerToken(vaultSecret, db(), "env-secret-value"), true);
  assertEquals(await isSchedulerToken(vaultSecret, db(), ""), true);
});

Deno.test("rejects wrong, empty and user tokens", async () => {
  calls.length = 0;
  assertEquals(await isSchedulerToken("b".repeat(64), db(), "env-secret-value"), false);
  assertEquals(await isSchedulerToken("", db(), ""), false);
  assertEquals(await isSchedulerToken("eyJhbGciOi.payload.sig", db(), "env-secret-value"), false);
  assertEquals(calls, ["b".repeat(64)]);
});

Deno.test("ignores an env secret too short to be one", async () => {
  assertEquals(await isSchedulerToken("short", db(), "short"), false);
});

Deno.test("fails closed when the check errors", async () => {
  assertEquals(await isSchedulerToken(vaultSecret, db({ message: "down" }), ""), false);
});
