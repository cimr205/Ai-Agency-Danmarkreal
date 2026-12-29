import { assert, assertEquals } from "jsr:@std/assert@1";
import { signedUrlCandidates, verifyTwilioRequest } from "./twilioSignature.ts";

const TOKEN = "fixture-token";
const PUBLIC = "https://ref.supabase.co/functions/v1/voice-agent-inbound";
const INTERNAL = "http://ref.supabase.co/voice-agent-inbound";
const params = { To: "+4589000001", CallSid: "CA1" };

async function sign(url: string, p: Record<string, string>) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(TOKEN), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const data = url + Object.keys(p).sort().map((k) => k + p[k]).join("");
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)))));
}
const verify = async (url: string, p: Record<string, string>, signature: string) =>
  (await verifyTwilioRequest(new Request(url, { method: "POST", headers: { "X-Twilio-Signature": signature }, body: new URLSearchParams(p) }))).valid;

Deno.test("Twilio signature: accepts the public URL behind the gateway, refuses anything else", async () => {
  Deno.env.set("TWILIO_TOKEN", TOKEN);
  Deno.env.set("SUPABASE_URL", "https://ref.supabase.co");
  const good = await sign(PUBLIC, params);
  assert(await verify(INTERNAL, params, good));
  assert(await verify(PUBLIC, params, good));
  assertEquals(await verify(INTERNAL, { ...params, To: "+4589000002" }, good), false);
  assertEquals(await verify(INTERNAL, params, await sign("https://evil.test/voice-agent-inbound", params)), false);
  assertEquals(await verify(INTERNAL, params, ""), false);
  Deno.env.delete("TWILIO_TOKEN");
  assertEquals(await verify(PUBLIC, params, good), false);
});

Deno.test("Twilio signature: keeps function name and query in the rebuilt URL", () => {
  assert(signedUrlCandidates("http://x/voice-agent-respond?call_id=1", "https://ref.supabase.co")
    .includes("https://ref.supabase.co/functions/v1/voice-agent-respond?call_id=1"));
});
