// The one Gmail access-token refresh, so a revoked connection is noticed the
// same way everywhere. No URL imports (Deno, Node and vitest).

// deno-lint-ignore no-explicit-any
type Db = any;

export interface GmailTokenAccount {
  id: string;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
}

/** Google no longer accepts the refresh token; only the user can fix that. */
export class GmailReconnectRequired extends Error {
  constructor() {
    super("GMAIL_RECONNECT_REQUIRED");
    this.name = "GmailReconnectRequired";
  }
}

/**
 * A usable access token, refreshed when it is about to run out (or when
 * `force` says Gmail just refused it). `invalid_grant` marks the mailbox
 * reconnect_required; any other failure is left to be retried.
 */
export async function gmailAccessToken(
  db: Db,
  acc: GmailTokenAccount,
  google: { clientId: string; clientSecret: string },
  fetchFn: typeof fetch = fetch,
  force = false,
): Promise<string> {
  const expires = acc.token_expires_at ? new Date(acc.token_expires_at).getTime() : null;
  if (!force && acc.access_token && expires !== null && expires > Date.now() + 60_000) return acc.access_token;
  if (!acc.refresh_token) {
    // With no expiry on record the stored token is all there is to try.
    if (!force && acc.access_token && expires === null) return acc.access_token;
    throw await markReconnect(db, acc.id);
  }
  const res = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: google.clientId, client_secret: google.clientSecret, refresh_token: acc.refresh_token, grant_type: "refresh_token" }),
  });
  const body = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string };
  if (body.error === "invalid_grant") throw await markReconnect(db, acc.id);
  if (!res.ok || !body.access_token) throw new Error(`Gmail token refresh failed: ${res.status}`);
  acc.access_token = body.access_token;
  acc.token_expires_at = new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString();
  await db.from("email_accounts").update({ access_token: acc.access_token, token_expires_at: acc.token_expires_at }).eq("id", acc.id);
  return acc.access_token;
}

async function markReconnect(db: Db, id: string): Promise<GmailReconnectRequired> {
  await db.from("email_accounts").update({ status: "reconnect_required" }).eq("id", id);
  return new GmailReconnectRequired();
}
