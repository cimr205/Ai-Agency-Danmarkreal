// Gmail push notifications via Google Cloud Pub/Sub (push subscription with
// OIDC authentication). Docs: developers.google.com/workspace/gmail/api/guides/push
// A push carries {emailAddress, historyId}; it is a hint to sync, never the
// mail itself. Pub/Sub delivers at least once, so every message id is
// deduplicated before anything happens.

export interface PushEnvelope {
  messageId: string;
  emailAddress: string;
  historyId: string;
  publishTime: string | null;
  subscription: string | null;
}

export type ParsePush = { ok: true; value: PushEnvelope } | { ok: false; error: string };

function b64decode(s: string): string {
  const norm = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  return new TextDecoder().decode(Uint8Array.from(atob(pad), (c) => c.charCodeAt(0)));
}

export function parsePushBody(raw: unknown): ParsePush {
  const body = raw as { message?: { data?: unknown; messageId?: unknown; message_id?: unknown; publishTime?: unknown }; subscription?: unknown };
  const msg = body?.message;
  const id = typeof msg?.messageId === "string" ? msg.messageId : typeof msg?.message_id === "string" ? msg.message_id : null;
  if (!msg || !id || !/^[0-9A-Za-z_-]{1,100}$/.test(id) || typeof msg.data !== "string") return { ok: false, error: "invalid_envelope" };
  let data: { emailAddress?: unknown; historyId?: unknown };
  try { data = JSON.parse(b64decode(msg.data)); } catch { return { ok: false, error: "invalid_data" }; }
  const email = typeof data.emailAddress === "string" ? data.emailAddress.trim().toLowerCase() : "";
  const history = typeof data.historyId === "number" ? String(data.historyId) : typeof data.historyId === "string" ? data.historyId : "";
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || !/^\d{1,20}$/.test(history)) return { ok: false, error: "invalid_data" };
  return {
    ok: true,
    value: {
      messageId: id, emailAddress: email, historyId: history,
      publishTime: typeof msg.publishTime === "string" ? msg.publishTime : null,
      subscription: typeof body.subscription === "string" ? body.subscription : null,
    },
  };
}

export interface OidcExpectations {
  audience: string;
  serviceAccountEmail: string;
  nowSeconds?: number;
}

export interface Jwk { kid: string; n: string; e: string; kty: string; alg?: string }

function b64urlBytes(s: string): Uint8Array {
  const norm = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
}

export type VerifyResult = { ok: true } | { ok: false; error: string };

/**
 * Verifies the Google-signed OIDC token Pub/Sub sends: RS256 signature from
 * Google's published keys, issuer, audience (our endpoint), expiry, and the
 * service account configured on the subscription.
 */
export async function verifyPubSubToken(token: string, keys: Jwk[], expect: OidcExpectations): Promise<VerifyResult> {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, error: "malformed" };
  let header: { alg?: string; kid?: string }, claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[1])));
  } catch {
    return { ok: false, error: "malformed" };
  }
  if (header.alg !== "RS256") return { ok: false, error: "bad_alg" };
  const jwk = keys.find((k) => k.kid === header.kid && k.kty === "RSA");
  if (!jwk) return { ok: false, error: "unknown_key" };
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]) as BufferSource,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`) as BufferSource);
  if (!valid) return { ok: false, error: "bad_signature" };
  const now = expect.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!["https://accounts.google.com", "accounts.google.com"].includes(String(claims.iss))) return { ok: false, error: "bad_issuer" };
  if (claims.aud !== expect.audience) return { ok: false, error: "bad_audience" };
  if (typeof claims.exp !== "number" || claims.exp < now - 60) return { ok: false, error: "expired" };
  if (claims.email !== expect.serviceAccountEmail || claims.email_verified !== true) return { ok: false, error: "bad_sender" };
  return { ok: true };
}

/** Gmail watches expire after at most 7 days; renew a day before. */
export function watchNeedsRenewal(expiration: string | null, now = new Date()): boolean {
  if (!expiration) return true;
  return new Date(expiration).getTime() - now.getTime() < 24 * 3600_000;
}

export interface WatchRequest {
  topicName: string;
  labelIds: string[];
  labelFilterBehavior: "include";
}

export function watchRequest(topic: string): WatchRequest | null {
  if (!/^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}$/.test(topic)) return null;
  return { topicName: topic, labelIds: ["INBOX"], labelFilterBehavior: "include" };
}
