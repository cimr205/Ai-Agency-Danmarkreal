// Scheduled status sync + retry worker for social posts (OpenPost does not
// document outgoing webhooks, so we poll). Server-to-server only: the caller
// must present SOCIAL_CRON_SECRET. Every post is processed in its own
// company's scope.
//
//   POST { limit?: number }   Authorization: Bearer <SOCIAL_CRON_SECRET>

import { createClient } from "npm:@supabase/supabase-js@2";
import { constantTimeEqual } from "../_shared/providerSignatures.ts";
import { publishPost, syncPostStatus } from "../_shared/social/worker.ts";
import { json, workerDeps } from "../_shared/socialEdge.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const secret = Deno.env.get("SOCIAL_CRON_SECRET") ?? "";
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (secret.length < 32 || !token || !constantTimeEqual(token, secret)) return json({ error: "Unauthorized" }, 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const deps = workerDeps(db, { kind: "system", userId: null });
  if (!deps) return json({ status: "BLOCKED", blocked: [{ code: "openpost_not_configured" }] }, 409);
  const body = await req.json().catch(() => ({})) as { limit?: number };
  const limit = Math.min(Math.max(Number(body.limit) || 25, 1), 100);
  const nowIso = new Date().toISOString();

  // An approval that was never sent within 30 minutes (refused by a limit or stop, or the sender
  // was down) is shown to a person again instead of being sent late or left unseen.
  const { error: expireError } = await db.from("social_posts").update({ status: "blocked", last_error_code: "not_sent_in_time" })
    .eq("status", "approved").lt("updated_at", new Date(Date.now() - 30 * 60_000).toISOString());
  if (expireError) console.error("social-status-sync expire", expireError.message);

  const staleBefore = new Date(Date.now() - 11 * 60_000).toISOString();
  const [{ data: scheduled }, { data: due }, { data: stale }, { data: unsent }] = await Promise.all([
    // Only posts whose time has come; least recently synced first so none starve.
    db.from("social_posts").select("id,company_id").eq("status", "scheduled").not("openpost_publication_id", "is", null)
      .or(`scheduled_for.is.null,scheduled_for.lte.${new Date(Date.now() + 5 * 60_000).toISOString()}`)
      .order("last_synced_at", { ascending: true, nullsFirst: true }).limit(limit),
    db.from("social_posts").select("id,company_id").eq("status", "failed").not("next_attempt_at", "is", null).lte("next_attempt_at", nowIso).lt("attempt_count", 5).order("next_attempt_at").limit(limit),
    // A worker that died mid-publish leaves 'scheduling'; the claim re-takes it after 10 min and
    // the worker re-reads the stored publication instead of creating a second one.
    db.from("social_posts").select("id,company_id").eq("status", "scheduling").lt("updated_at", staleBefore).order("updated_at").limit(limit),
    // Approved but never sent (the approving request died).
    db.from("social_posts").select("id,company_id").eq("status", "approved")
      .lt("updated_at", new Date(Date.now() - 2 * 60_000).toISOString())
      .order("updated_at").limit(limit),
  ]);

  const results: Array<{ post_id: string; outcome: string }> = [];
  for (const p of (scheduled ?? []) as Array<{ id: string; company_id: string }>) {
    try {
      results.push(await syncPostStatus(p.company_id, p.id, deps));
    } catch (e) {
      results.push({ post_id: p.id, outcome: `error:${e instanceof Error ? e.message.slice(0, 80) : "unknown"}` });
    }
  }
  for (const p of [...(due ?? []), ...(stale ?? []), ...(unsent ?? [])] as Array<{ id: string; company_id: string }>) {
    try {
      results.push(await publishPost(p.company_id, p.id, deps));
    } catch (e) {
      results.push({ post_id: p.id, outcome: `error:${e instanceof Error ? e.message.slice(0, 80) : "unknown"}` });
    }
  }
  return json({ processed: results.length, results });
});
