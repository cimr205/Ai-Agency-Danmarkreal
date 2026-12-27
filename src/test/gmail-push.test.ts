// MOCK TESTED: a locally generated RSA key stands in for Google's keys. This
// proves the verification rules, not a live Pub/Sub delivery.
import { describe, expect, it } from "vitest";
import { type Jwk, parsePushBody, verifyPubSubToken, watchNeedsRenewal, watchRequest } from "../../supabase/functions/_shared/gmailPush";

const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b as ArrayBuffer);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

async function makeKey() {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey) as JsonWebKey;
  return { pair, jwk: { kid: "k1", kty: "RSA", n: jwk.n!, e: jwk.e! } as Jwk };
}

async function sign(pair: CryptoKeyPair, claims: Record<string, unknown>, kid = "k1", alg = "RS256") {
  const head = b64url(JSON.stringify({ alg, kid, typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

const expect_ = { audience: "https://x.supabase.co/functions/v1/gmail-push", serviceAccountEmail: "push@proj.iam.gserviceaccount.com", nowSeconds: 1_000 };
const good = { iss: "https://accounts.google.com", aud: expect_.audience, exp: 2_000, email: expect_.serviceAccountEmail, email_verified: true };

describe("verifyPubSubToken", () => {
  it("accepts a correctly signed token for our endpoint and service account", async () => {
    const { pair, jwk } = await makeKey();
    expect(await verifyPubSubToken(await sign(pair, good), [jwk], expect_)).toEqual({ ok: true });
  });

  it("rejects wrong audience, sender, expiry, algorithm, key and signature", async () => {
    const { pair, jwk } = await makeKey();
    const other = await makeKey();
    expect(await verifyPubSubToken(await sign(pair, { ...good, aud: "https://evil" }), [jwk], expect_)).toMatchObject({ error: "bad_audience" });
    expect(await verifyPubSubToken(await sign(pair, { ...good, email: "x@y" }), [jwk], expect_)).toMatchObject({ error: "bad_sender" });
    expect(await verifyPubSubToken(await sign(pair, { ...good, exp: 100 }), [jwk], expect_)).toMatchObject({ error: "expired" });
    expect(await verifyPubSubToken(await sign(pair, good, "k1", "none"), [jwk], expect_)).toMatchObject({ error: "bad_alg" });
    expect(await verifyPubSubToken(await sign(pair, good, "k2"), [jwk], expect_)).toMatchObject({ error: "unknown_key" });
    expect(await verifyPubSubToken(await sign(other.pair, good), [jwk], expect_)).toMatchObject({ error: "bad_signature" });
    expect(await verifyPubSubToken("a.b", [jwk], expect_)).toMatchObject({ error: "malformed" });
  });
});

describe("parsePushBody", () => {
  const data = (o: unknown) => btoa(JSON.stringify(o));
  it("reads the email address and history id", () => {
    expect(parsePushBody({ message: { data: data({ emailAddress: "Info@Firma.dk", historyId: 9876 }), messageId: "123" }, subscription: "s" }))
      .toEqual({ ok: true, value: { messageId: "123", emailAddress: "info@firma.dk", historyId: "9876", publishTime: null, subscription: "s" } });
  });
  it("rejects malformed envelopes and data", () => {
    expect(parsePushBody({})).toMatchObject({ ok: false });
    expect(parsePushBody({ message: { data: "!!", messageId: "1" } })).toMatchObject({ ok: false, error: "invalid_data" });
    expect(parsePushBody({ message: { data: data({ emailAddress: "x", historyId: "1" }), messageId: "1" } })).toMatchObject({ ok: false });
  });
});

describe("watch", () => {
  it("renews a day before expiry", () => {
    const now = new Date("2026-12-22T00:00:00Z");
    expect(watchNeedsRenewal(null, now)).toBe(true);
    expect(watchNeedsRenewal("2026-12-22T12:00:00Z", now)).toBe(true);
    expect(watchNeedsRenewal("2026-12-25T00:00:00Z", now)).toBe(false);
  });
  it("only accepts a well-formed topic name", () => {
    expect(watchRequest("projects/my-project/topics/gmail-push")).toMatchObject({ labelIds: ["INBOX"] });
    expect(watchRequest("gmail-push")).toBeNull();
  });
});
