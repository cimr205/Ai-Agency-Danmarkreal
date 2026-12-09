// Unsubscribe flow of email-track. Kept free of URL imports so it can be tested.
//
// The suppression list is what stops future campaigns (each campaign makes
// new recipient rows, so unsubscribed_at only covers one campaign). It is
// therefore written FIRST and its error is checked; unsubscribed_at and the
// campaign counter follow. A repeated click re-applies the suppression, so an
// earlier half-finished attempt is completed instead of skipped.

// deno-lint-ignore no-explicit-any
type Db = { from(table: string): any; rpc(fn: string, args: Record<string, unknown>): any };

export type UnsubscribeResult = "unsubscribed" | "not_found";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function unsubscribeRecipient(db: Db, recipientId: string, now = new Date()): Promise<UnsubscribeResult> {
  // A malformed link is an unknown link (404), not a server error.
  if (!UUID.test(recipientId)) return "not_found";
  const { data: recipient, error: lookupError } = await db.from("bulk_email_recipients")
    .select("id,campaign_id,company_id,email,unsubscribed_at").eq("id", recipientId).maybeSingle();
  if (lookupError) throw new Error(`Recipient lookup failed: ${lookupError.message}`);
  if (!recipient) return "not_found";

  const at = now.toISOString();
  // ignoreDuplicates keeps an existing suppression (and its original reason,
  // e.g. a hard bounce) instead of overwriting it.
  const { error: suppressionError } = await db.from("email_suppression_list").upsert({
    company_id: recipient.company_id,
    email: recipient.email,
    reason: "unsubscribe",
    source: "campaign_unsubscribe",
    source_event_id: recipient.id,
    suppressed_at: at,
  }, { onConflict: "company_id,normalized_email", ignoreDuplicates: true });
  if (suppressionError) throw new Error(`Suppression failed: ${suppressionError.message}`);

  if (!recipient.unsubscribed_at) {
    // Conditional, so two concurrent clicks count one unsubscribe.
    const { data: marked, error: markError } = await db.from("bulk_email_recipients")
      .update({ unsubscribed_at: at }).eq("id", recipient.id).is("unsubscribed_at", null).select("id");
    if (markError) throw new Error(`Unsubscribe mark failed: ${markError.message}`);
    if (Array.isArray(marked) && marked.length > 0) {
      const { error: countError } = await db.rpc("increment_campaign_unsubs", { p_campaign_id: recipient.campaign_id });
      if (countError) console.error("Unsubscribe counter not incremented", countError.message);
    }
  }
  return "unsubscribed";
}
