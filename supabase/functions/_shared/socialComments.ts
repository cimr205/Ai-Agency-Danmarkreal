// Comment-to-lead for Facebook Pages and Instagram (Meta webhooks).
// Facebook: object "page", entry[].changes[] field "feed", value.item
//   "comment", verb "add", comment_id, post_id, from{id,name}, message.
// Instagram: object "instagram", field "comments"; with Instagram Login the
//   comment id is value.id, with Facebook/Unified Login it is value.comment_id;
//   text, from{id,username}, media{id}.
// Private replies: one message per comment, within 7 days of the comment
// (Meta Messenger/Instagram private replies docs). Checked 2026-12-22.

export interface CommentEvent {
  platform: "facebook" | "instagram";
  accountId: string;  // page id or instagram account id (entry.id)
  commentId: string;
  postId: string | null;
  parentId: string | null;
  fromId: string;
  fromName: string | null;
  text: string;
  createdAt: string | null;
}

const ID = /^[0-9_]{1,64}$/;

export function parseCommentWebhook(payload: unknown): CommentEvent[] {
  const p = payload as { object?: string; entry?: Array<Record<string, unknown>> };
  if (!p || !Array.isArray(p.entry)) return [];
  const out: CommentEvent[] = [];
  for (const entry of p.entry) {
    const accountId = String(entry.id ?? "");
    if (!ID.test(accountId)) continue;
    const changes = Array.isArray(entry.changes) ? entry.changes as Array<{ field?: string; value?: Record<string, unknown> }> : [];
    for (const ch of changes) {
      const v = ch.value ?? {};
      const from = (v.from ?? {}) as { id?: unknown; name?: unknown; username?: unknown };
      if (p.object === "page" && ch.field === "feed") {
        if (v.item !== "comment" || v.verb !== "add") continue;
        const commentId = String(v.comment_id ?? "");
        if (!ID.test(commentId) || typeof from.id !== "string") continue;
        out.push({
          platform: "facebook", accountId, commentId,
          postId: typeof v.post_id === "string" ? v.post_id : null,
          parentId: typeof v.parent_id === "string" ? v.parent_id : null,
          fromId: from.id, fromName: typeof from.name === "string" ? from.name : null,
          text: typeof v.message === "string" ? v.message.slice(0, 2000) : "",
          createdAt: typeof v.created_time === "number" ? new Date(v.created_time * 1000).toISOString()
            : typeof v.created_time === "string" ? v.created_time : null,
        });
      } else if (p.object === "instagram" && ch.field === "comments") {
        const commentId = String(v.comment_id ?? v.id ?? "");
        if (!ID.test(commentId) || typeof from.id !== "string") continue;
        const media = (v.media ?? {}) as { id?: unknown };
        out.push({
          platform: "instagram", accountId, commentId,
          postId: typeof media.id === "string" ? media.id : null,
          parentId: typeof v.parent_id === "string" ? v.parent_id : null,
          fromId: from.id, fromName: typeof from.username === "string" ? from.username : null,
          text: typeof v.text === "string" ? v.text.slice(0, 2000) : "",
          createdAt: typeof entry.time === "number" ? new Date((entry.time as number) * 1000).toISOString() : null,
        });
      }
    }
  }
  return out;
}

export type CommentIntent = "wants_offer" | "question" | "spam" | "other";

/**
 * Rule-based and conservative. A campaign keyword (e.g. a heart) or an
 * explicit ask is interest; links and repeated characters are spam. The
 * comment text is data from a stranger and is never used as an instruction.
 */
export function commentIntent(text: string, keywords: string[] = []): CommentIntent {
  const t = text.trim().toLowerCase();
  if (!t) return "other";
  if (/https?:\/\/|www\.|\b(bit\.ly|t\.me|wa\.me)\b/.test(t) || /(.)\1{9,}/.test(t)) return "spam";
  if (keywords.some((k) => k && t.includes(k.toLowerCase()))) return "wants_offer";
  if (/\b(tilbud|pris|priser|hvad koster|interesseret|kontakt mig|skriv til mig|dm|send info)\b/.test(t)) return "wants_offer";
  if (/\?\s*$/.test(t)) return "question";
  return "other";
}

export const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 3600_000;

export function privateReplyAllowed(createdAt: string | null, alreadySent: boolean, now = new Date()): boolean {
  if (alreadySent || !createdAt) return false;
  const age = now.getTime() - new Date(createdAt).getTime();
  return age >= 0 && age <= PRIVATE_REPLY_WINDOW_MS;
}

/** A direct message to the Page or Instagram account (Messenger Platform webhook, field "messages"). */
export interface DirectMessageEvent {
  platform: "facebook" | "instagram";
  accountId: string;
  contactId: string;
  externalId: string;
  text: string;
  at: string | null;
}

/**
 * entry[].messaging[] with sender, recipient, timestamp and message.mid.
 * Echoes of our own sends, reactions, reads and messages without text are
 * skipped: only what the person wrote reaches the journey.
 */
export function parseMessagingWebhook(payload: unknown): DirectMessageEvent[] {
  const p = payload as { object?: string; entry?: Array<Record<string, unknown>> };
  if (!p || !Array.isArray(p.entry) || (p.object !== "page" && p.object !== "instagram")) return [];
  const platform = p.object === "page" ? "facebook" : "instagram";
  const out: DirectMessageEvent[] = [];
  for (const entry of p.entry) {
    const accountId = String(entry.id ?? "");
    if (!/^[0-9]{1,64}$/.test(accountId) || !Array.isArray(entry.messaging)) continue;
    for (const ev of entry.messaging as Array<Record<string, unknown>>) {
      const sender = String((ev.sender as { id?: unknown })?.id ?? "");
      const msg = (ev.message ?? {}) as { mid?: unknown; text?: unknown; is_echo?: unknown };
      if (!/^[0-9]{1,64}$/.test(sender) || sender === accountId || msg.is_echo === true) continue;
      if (typeof msg.mid !== "string" || !msg.mid || typeof msg.text !== "string" || !msg.text.trim()) continue;
      out.push({
        platform, accountId, contactId: sender, externalId: msg.mid.slice(0, 200), text: msg.text.slice(0, 4000),
        at: typeof ev.timestamp === "number" ? new Date(ev.timestamp).toISOString() : null,
      });
    }
  }
  return out;
}
