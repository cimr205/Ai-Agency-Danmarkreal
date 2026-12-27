// Starts or renews Gmail watches (users.watch) for connected mailboxes.
// Scheduler call: POST { action: "renew" } with Bearer WORKFLOW_DRAIN_SECRET.
// Needs GMAIL_PUBSUB_TOPIC (projects/<project>/topics/<topic>); the topic must
// grant gmail-api-push@system.gserviceaccount.com the Publisher role.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { watchNeedsRenewal, watchRequest } from "../_shared/gmailPush.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Db = any;

async function accessToken(db: Db, acc: { id: string; access_token: string; refresh_token: string | null; token_expires_at: string | null }) {
  if (acc.token_expires_at && new Date(acc.token_expires_at).getTime() > Date.now() + 60_000) return acc.access_token;
  if (!acc.refresh_token) return null;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
      refresh_token: acc.refresh_token, grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    if (res.status === 400 || res.status === 401) await db.from("email_accounts").update({ status: "reconnect_required" }).eq("id", acc.id);
    return null;
  }
  const t = await res.json() as { access_token: string; expires_in: number };
  await db.from("email_accounts").update({ access_token: t.access_token, token_expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString() }).eq("id", acc.id);
  return t.access_token;
}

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
