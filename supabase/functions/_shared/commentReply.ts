// Sends the owner-approved replies to a comment that became a lead.
// At most once: the answer is claimed in the database first and a failed send
// is never retried automatically, only recorded for the owner to see.

import { MetaSocialProvider } from "./journey/providers.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
export type PageFor = (companyId: string, platform: string, accountId: string) => Promise<{ pageId: string; token: string }>;

export interface CommentLead {
  event_id: string;
  company_id: string;
  customer_id: string;
  campaign_id: string | null;
  public_reply: string | null;
  private_message: string | null;
}

export interface CommentRef { platform: "facebook" | "instagram"; accountId: string; commentId: string; fromId: string }

export type ReplyOutcome = "sent" | "skipped" | "failed";

export async function sendCommentReplies(
  db: Db, lead: CommentLead, c: CommentRef, pageFor: PageFor, version = "v26.0", fetchFn: typeof fetch = fetch,
): Promise<ReplyOutcome> {
  if (!lead.campaign_id || (!lead.public_reply && !lead.private_message)) return "skipped";

  // The database decides, once per person per campaign: stop switch, opt-out, Meta's window and rate.
  const { data: claim, error } = await db.rpc("claim_comment_reply", { _event_id: lead.event_id, _company_id: lead.company_id });
  if (error) console.error("comment reply claim failed", error.message);
  if (error || claim !== "claimed") return "skipped";

  try {
    // Private first: a public "we sent you a message" must not appear if the message failed.
    if (lead.private_message) {
      await new MetaSocialProvider(db, pageFor, version, fetchFn).send({
        companyId: lead.company_id, customerId: lead.customer_id, platform: c.platform, accountId: c.accountId,
        recipientId: c.fromId, mode: "private_reply", commentId: c.commentId, commentEventId: lead.event_id,
        text: lead.private_message, actionId: "",
      });
    }
    if (lead.public_reply) {
      const { token } = await pageFor(lead.company_id, c.platform, c.accountId);
      const edge = c.platform === "instagram" ? "replies" : "comments";
      const res = await fetchFn(`https://graph.facebook.com/${version}/${encodeURIComponent(c.commentId)}/${edge}`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ message: lead.public_reply }),
      });
      if (!res.ok) throw new Error(`Meta comment reply failed: ${res.status}`);
      await db.from("social_comment_events").update({ public_reply_sent_at: new Date().toISOString() }).eq("id", lead.event_id).eq("company_id", lead.company_id);
    }
    return "sent";
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    console.error("comment reply failed", message);
    await db.from("social_comment_events").update({ reply_error: message }).eq("id", lead.event_id).eq("company_id", lead.company_id);
    return "failed";
  }
}
