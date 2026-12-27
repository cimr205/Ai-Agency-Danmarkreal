/**
 * Claim a provider webhook delivery in provider_webhook_receipts.
 *
 * The receipt row is the idempotency key for a provider event (unique on
 * provider + external_event_id). It is written BEFORE the business effect
 * runs, so a duplicate-key error must not be read as "already done": the
 * earlier attempt may have failed or died half-way. Only a receipt whose
 * outcome is final (processed / unresolved / ignored) is a true duplicate.
 *
 *  - status "failed"                       → re-claimed and processed again
 *  - status "received" older than the lease → the earlier worker died; re-claimed
 *  - status "received" inside the lease     → another delivery is running now;
 *                                             the caller answers non-2xx so the
 *                                             provider retries later
 *
 * Re-claiming is one conditional UPDATE: Postgres re-checks the WHERE clause
 * after taking the row lock, so two concurrent retries cannot both win.
 * Re-processing is only safe because every effect behind these receipts is
 * idempotent on the provider event (register_invoice_payment's idempotency
 * key, ingest_meta_lead's external lead id, subscription state re-fetched
 * live from Stripe).
 *
 * received_at is the lease start: it is moved to the time of the latest
 * claim. The lease is longer than the edge wall-clock limit (400 s on paid
 * plans). Settling is bound to the claim (same received_at), so a worker that
 * somehow outlived its lease cannot overwrite the outcome of the one that
 * took over.
 */

export const RECEIPT_LEASE_MS = 10 * 60_000;

export const FINAL_RECEIPT_STATUSES = ["processed", "unresolved", "ignored"] as const;

export type ReceiptClaim =
  | { kind: "claimed"; id: string; retry: boolean; claimedAt: string }
  | { kind: "duplicate"; status: string }
  | { kind: "in_progress" };

interface DbError { code?: string; message: string }
interface DbResult<T> { data: T | null; error: DbError | null }

/** The slice of the supabase-js query builder this module uses. */
// deno-lint-ignore no-explicit-any
export type ReceiptDb = { from(table: "provider_webhook_receipts"): any };

export interface ClaimInput {
  provider: string;
  externalEventId: string;
  payload: unknown;
  companyId?: string | null;
  now?: Date;
}

export async function claimWebhookReceipt(db: ReceiptDb, input: ClaimInput): Promise<ReceiptClaim> {
  const now = input.now ?? new Date();
  const claimedAt = now.toISOString();
  const inserted: DbResult<{ id: string }> = await db.from("provider_webhook_receipts")
    .insert({
      provider: input.provider,
      external_event_id: input.externalEventId,
      status: "received",
      payload: input.payload,
      ...(input.companyId ? { company_id: input.companyId } : {}),
      received_at: claimedAt,
    })
    .select("id")
    .maybeSingle();
  if (inserted.data && !inserted.error) return { kind: "claimed", id: inserted.data.id, retry: false, claimedAt };
  if (inserted.error?.code !== "23505") {
    throw new Error(`Receipt persistence failed: ${inserted.error?.message ?? "no row returned"}`);
  }

  const leaseStart = new Date(now.getTime() - RECEIPT_LEASE_MS).toISOString();
  const reclaimed: DbResult<{ id: string }> = await db.from("provider_webhook_receipts")
    .update({ status: "received", error: null, processed_at: null, received_at: claimedAt })
    .eq("provider", input.provider)
    .eq("external_event_id", input.externalEventId)
    .or(`status.eq.failed,and(status.eq.received,received_at.lt.${leaseStart})`)
    .select("id")
    .maybeSingle();
  if (reclaimed.error) throw new Error(`Receipt re-claim failed: ${reclaimed.error.message}`);
  if (reclaimed.data) return { kind: "claimed", id: reclaimed.data.id, retry: true, claimedAt };

  const existing: DbResult<{ status: string }> = await db.from("provider_webhook_receipts")
    .select("status")
    .eq("provider", input.provider)
    .eq("external_event_id", input.externalEventId)
    .maybeSingle();
  if (existing.error) throw new Error(`Receipt lookup failed: ${existing.error.message}`);
  const status = existing.data?.status ?? "received";
  if (status === "received" || status === "failed") return { kind: "in_progress" };
  return { kind: "duplicate", status };
}

export type ReceiptOutcome = "processed" | "unresolved" | "failed" | "ignored";

/**
 * Record the final outcome of a claim. Returns false when the claim was
 * taken over by another delivery in the meantime (nothing is written then).
 */
export async function settleWebhookReceipt(
  db: ReceiptDb,
  claim: { id: string; claimedAt: string },
  status: ReceiptOutcome,
  extra: { error?: string | null; companyId?: string | null } = {},
): Promise<boolean> {
  const update: Record<string, unknown> = {
    status,
    error: extra.error ?? null,
    processed_at: new Date().toISOString(),
  };
  if (extra.companyId) update.company_id = extra.companyId;
  const { data, error } = await db.from("provider_webhook_receipts").update(update)
    .eq("id", claim.id).eq("received_at", claim.claimedAt).select("id");
  if (error) throw new Error(`Receipt settle failed: ${error.message}`);
  const settled = Array.isArray(data) && data.length > 0;
  if (!settled) console.warn("Receipt was re-claimed by another delivery; outcome not recorded", { id: claim.id, status });
  return settled;
}
