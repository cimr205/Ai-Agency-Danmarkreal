// Automatic public replies to YouTube comments on publications made through
// OpenPost. At most once per person per campaign: the database claims the
// answer before it is queued, and a failed or unclear send is never repeated.

import { commentIntent } from "../socialComments.ts";
import type { OpenPostComment } from "./openpost.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface CommentPublisher {
  listComments(workspaceId: string, publicationId: string, resume: string | null): Promise<{ items: OpenPostComment[]; cursor: string | null }>;
  replyToComment(commentId: string, workspaceId: string, message: string, operationId: string): Promise<void>;
}

interface Rule { id: string; company_id: string; post_id: string; keywords: string[]; public_reply: string | null; activated_at: string; poll_cursor: string | null }

export interface EngagementResult { rules: number; queued: number; failed: number }

async function handle(db: Db, publisher: CommentPublisher, rule: Rule, workspaceId: string, c: OpenPostComment, out: EngagementResult) {
  if (c.platform !== "youtube" || c.is_ours || !c.id || !c.author_remote_id) return;
  const at = c.remote_created_at ?? c.created_at ?? null;
  // Only comments written while the reply has been on.
  if (!at || Date.parse(at) < Date.parse(rule.activated_at)) return;

  const { data: known } = await db.from("social_comment_events").select("id,intent,reply_queued_at,public_reply_sent_at,reply_error")
    .eq("company_id", rule.company_id).eq("platform", "youtube").eq("comment_id", c.id).maybeSingle();
  if (known?.reply_queued_at) {
    if (known.public_reply_sent_at || known.reply_error) return;
    if (c.replied_at) {
      await db.from("social_comment_events").update({ public_reply_sent_at: c.replied_at }).eq("id", known.id).eq("company_id", rule.company_id);
    } else if (/fail/i.test(c.reply_operation_state ?? "")) {
      await db.from("social_comment_events").update({ reply_error: "OpenPost could not send the reply" }).eq("id", known.id).eq("company_id", rule.company_id);
    }
    return;
  }
  // A stored comment without a queued reply is offered to the claim again: an
  // earlier claim call may have failed. A committed claim still refuses it.
  if (known && (known.reply_error || known.intent !== "wants_offer")) return;

  const text = c.body ?? "";
  let eventId: string | undefined = known?.id;
  if (!eventId) {
    const { data: event, error } = await db.rpc("ingest_openpost_comment", {
      _rule_id: rule.id, _intent: commentIntent(text, rule.keywords),
      _event: { commentId: c.id, fromId: c.author_remote_id, fromName: c.author_name ?? null, text, createdAt: at },
    });
    if (error) throw new Error(error.message);
    if (event?.outcome !== "lead") return;
    eventId = event.event_id;
  }
  // Someone may already have answered by hand; a generic word without the keyword gets no automatic reply.
  if (!rule.public_reply || !c.can_reply || c.replied_at) return;
  if (!rule.keywords.some((k) => text.toLowerCase().includes(k.toLowerCase()))) return;

  const claim = await db.rpc("claim_comment_reply", { _event_id: eventId, _company_id: rule.company_id });
  if (claim.error) return;
  if (claim.data === "emergency_stop") {
    // Stopped means stopped: not sent later either, the owner answers by hand.
    await db.from("social_comment_events").update({ reply_error: "emergency_stop" }).eq("id", eventId).eq("company_id", rule.company_id);
  }
  if (claim.data !== "claimed") return;
  try {
    await publisher.replyToComment(c.id, workspaceId, rule.public_reply, eventId!);
    await db.from("social_comment_events").update({ reply_queued_at: new Date().toISOString() }).eq("id", eventId).eq("company_id", rule.company_id);
    out.queued++;
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    console.error("youtube comment reply failed", message);
    await db.from("social_comment_events").update({ reply_error: message }).eq("id", eventId).eq("company_id", rule.company_id);
    out.failed++;
  }
}

export async function syncCommentReplies(db: Db, publisher: CommentPublisher, limit = 25): Promise<EngagementResult> {
  const out: EngagementResult = { rules: 0, queued: 0, failed: 0 };
  const { data: rules, error } = await db.from("social_comment_campaigns").select("id,company_id,post_id,keywords,public_reply,activated_at,poll_cursor")
    .eq("platform", "youtube").eq("active", true).order("last_polled_at", { ascending: true, nullsFirst: true }).limit(limit);
  if (error) throw new Error(error.message);
  for (const rule of (rules ?? []) as Rule[]) {
    out.rules++;
    // Stamped first, so one broken workspace cannot starve the other rules.
    await db.from("social_comment_campaigns").update({ last_polled_at: new Date().toISOString() }).eq("id", rule.id);
    try {
      const { data: ws } = await db.from("social_openpost_workspaces").select("openpost_workspace_id").eq("company_id", rule.company_id).maybeSingle();
      if (!ws) continue;
      const page = await publisher.listComments(ws.openpost_workspace_id, rule.post_id, rule.poll_cursor);
      for (const c of page.items) await handle(db, publisher, rule, ws.openpost_workspace_id, c, out);
      // Moved on only after the pages were handled.
      await db.from("social_comment_campaigns").update({ poll_cursor: page.cursor }).eq("id", rule.id);
    } catch (e) {
      // A cursor the provider no longer accepts must not block the rule for good.
      await db.from("social_comment_campaigns").update({ poll_cursor: null }).eq("id", rule.id);
      console.error("comment sync failed", rule.id, e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}
