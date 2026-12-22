// Pub/Sub push endpoint for Gmail (verify_jwt = false; Google signs an OIDC
// token instead). Needs GMAIL_PUSH_AUDIENCE (this function's URL) and
// GMAIL_PUSH_SERVICE_ACCOUNT (the subscription's service account email).
// Answers 204 for anything handled or deliberately ignored so Pub/Sub stops
// retrying; 5xx only when storing failed and a retry can help.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { type Jwk, parsePushBody, verifyPubSubToken } from "../_shared/gmailPush.ts";
import { claimWebhookReceipt, settleWebhookReceipt } from "../_shared/webhookReceipt.ts";

let cachedKeys: { keys: Jwk[]; until: number } | null = null;
async function googleKeys(): Promise<Jwk[]> {
  if (cachedKeys && cachedKeys.until > Date.now()) return cachedKeys.keys;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new Error(`Google keys unavailable: ${res.status}`);
  const body = await res.json() as { keys: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 3600);
  cachedKeys = { keys: body.keys, until: Date.now() + Math.min(maxAge, 86_400) * 1000 };
  return body.keys;
}

const empty = (status: number) => new Response(null, { status });

Deno.serve(withSentry("gmail-push", async (req) => {
  if (req.method !== "POST") return empty(405);
  const audience = Deno.env.get("GMAIL_PUSH_AUDIENCE");
  const sender = Deno.env.get("GMAIL_PUSH_SERVICE_ACCOUNT");
  if (!audience || !sender) return empty(503);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const verified = await verifyPubSubToken(token, await googleKeys(), { audience, serviceAccountEmail: sender });
  if (!verified.ok) { console.warn("gmail-push rejected", verified.error); return empty(401); }

  let raw: unknown;
  try { raw = await req.json(); } catch { return empty(204); }
  const parsed = parsePushBody(raw);
  if (!parsed.ok) { console.warn("gmail-push ignored", parsed.error); return empty(204); }
  const push = parsed.value;

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const claim = await claimWebhookReceipt(db, { provider: "gmail", externalEventId: push.messageId, payload: { historyId: push.historyId } });
  if (claim.kind !== "claimed") return empty(204);
  const { data, error } = await db.rpc("record_gmail_push", { _email: push.emailAddress, _history_id: push.historyId, _message_id: push.messageId });
  if (error) {
    await settleWebhookReceipt(db, claim, "failed", { error: error.message });
    return empty(500);
  }
  await settleWebhookReceipt(db, claim, data ? "processed" : "unresolved", { companyId: (data as { company_id?: string })?.company_id ?? null });
  return empty(204);
}));
