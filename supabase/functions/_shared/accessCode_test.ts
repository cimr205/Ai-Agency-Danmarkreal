import { assertEquals } from "jsr:@std/assert@1";
import { matchAccessCode, parseCodeHashes, sha256Hex } from "./accessCode.ts";

Deno.test("matches a code case- and whitespace-insensitively", async () => {
  const h = await sha256Hex("test-code-123");
  const hashes = parseCodeHashes(`  ${h.toUpperCase()} , not-a-hash `);
  assertEquals(hashes, [h]);
  assertEquals(await matchAccessCode("  TEST-code-123 ", hashes), h);
});

Deno.test("rejects wrong, empty and oversized codes, and an empty secret", async () => {
  const hashes = [await sha256Hex("right")];
  assertEquals(await matchAccessCode("wrong", hashes), null);
  assertEquals(await matchAccessCode("   ", hashes), null);
  assertEquals(await matchAccessCode("x".repeat(500), hashes), null);
  assertEquals(await matchAccessCode("right", parseCodeHashes(undefined)), null);
});
