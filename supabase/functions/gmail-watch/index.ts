// Starts or renews Gmail watches (users.watch) for connected mailboxes.
// Scheduler call: POST { action: "renew" } with Bearer WORKFLOW_DRAIN_SECRET.
// Needs GMAIL_PUBSUB_TOPIC (projects/<project>/topics/<topic>); the topic must
// grant gmail-api-push@system.gserviceaccount.com the Publisher role.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { watchNeedsRenewal, watchRequest } from "../_shared/gmailPush.ts";
import { gmailAccessToken, type GmailTokenAccount } from "../_shared/gmailToken.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Db = any;

const accessToken = (db: Db, acc: GmailTokenAccount) =>
  // Null is reported as token_unavailable; a revoked token also marks the mailbox.
  gmailAccessToken(db, acc, { clientId: Deno.env.get("GOOGLE_CLIENT_ID")!, clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET")! }).catch(() => null);

Deno.serve(withSentry("gmail-watch", async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = Deno.env.get("WORKFLOW_DRAIN_SECRET");
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || token !== secret) return json({ error: "Internal scheduler secret required" }, 403);
  const topic = watchRequest(Deno.env.get("GMAIL_PUBSUB_TOPIC") ?? "");
  if (!topic) return json({ status: "not_configured" });
  const db: Db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: accounts, error } = await db.from("email_accounts")
    .select("id,access_token,refresh_token,token_expires_at,gmail_watch_expires_at")
    .eq("provider", "gmail").eq("status", "connected").limit(200);
  if (error) return json({ error: error.message }, 500);
  const results: Array<{ id: string; status: string }> = [];
  for (const acc of accounts ?? []) {
    if (!watchNeedsRenewal(acc.gmail_watch_expires_at)) continue;
    const at = await accessToken(db, acc);
    if (!at) { results.push({ id: acc.id, status: "token_unavailable" }); continue; }
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/watch", {
      method: "POST", headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" }, body: JSON.stringify(topic),
    });
    if (!res.ok) {
      await db.rpc("save_gmail_watch", { _account_id: acc.id, _history_id: null, _expires_at: null, _status: "failed" });
      results.push({ id: acc.id, status: `failed_${res.status}` });
      continue;
    }
    const w = await res.json() as { historyId?: string; expiration?: string };
    await db.rpc("save_gmail_watch", {
      _account_id: acc.id, _history_id: w.historyId ?? null,
      _expires_at: w.expiration ? new Date(Number(w.expiration)).toISOString() : null, _status: "active",
    });
    results.push({ id: acc.id, status: "active" });
  }
  return json({ renewed: results.filter((r) => r.status === "active").length, results });
}));
