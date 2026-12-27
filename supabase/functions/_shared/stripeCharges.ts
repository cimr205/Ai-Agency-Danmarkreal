export interface StripeCharge {
  id: string; amount: number; currency: string; status: string; created: number;
  captured?: boolean; amount_captured?: number; refunded?: boolean; amount_refunded?: number; payment_intent?: string | null;
  metadata?: Record<string, string> | null;
  billing_details?: { email?: string }; receipt_email?: string;
}

/**
 * The invoice number a synced charge may settle, or null for manual handling.
 * E-mail and amount alone never decide: an earlier payment for one invoice
 * looks exactly like a payment for the next one. Charges from our own payment
 * links are registered by the Stripe webhook, not by this sync.
 */
export function namedInvoice(c: StripeCharge): string | null {
  const meta = c.metadata ?? {};
  if (c.status !== "succeeded" || c.currency.toLowerCase() !== "dkk") return null;
  // An authorisation is not money: the whole amount must have been captured.
  if (c.captured !== true || c.amount_captured !== c.amount) return null;
  if (c.refunded || (c.amount_refunded ?? 0) > 0) return null;
  if (meta.invoice_id || meta.invoice_payment_reference) return null;
  return meta.invoice_number?.trim() || null;
}
