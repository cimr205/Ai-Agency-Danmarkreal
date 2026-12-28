// The one way a Stripe Checkout link for an invoice is made and closed, used by
// the app (create-invoice-checkout) and the sales engine. Dependency-free so
// Deno, Node and vitest can all load it.

// deno-lint-ignore no-explicit-any
type Db = any;

export interface StripeSessions {
  create(account: string, session: { amount: number; expiresAt: number; idempotencyKey: string }): Promise<{ id: string; url: string }>;
  /** Expires the session. Returns false when it can still take money. */
  close(account: string, sessionId: string): Promise<boolean>;
}

export interface CheckoutLink { sessionId: string; url: string; account: string; amount: number; expiresAt: string }

export const OPEN_LINK_MESSAGE = "An earlier payment link for this invoice is still open or paid";

async function rpc<T>(db: Db, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

/** A session that is expired, or completed and paid, cannot collect anything more. */
export async function closeStripeSession(fetchFn: typeof fetch, secretKey: string, account: string, sessionId: string): Promise<boolean> {
  const url = `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`;
  const headers = { authorization: `Bearer ${secretKey}`, "Stripe-Account": account };
  const res = await fetchFn(`${url}/expire`, { method: "POST", headers });
  if (res.ok) return true;
  const state = await fetchFn(url, { headers });
  if (!state.ok) return false;
  const body = await state.json().catch(() => ({})) as { status?: string; payment_status?: string };
  // Complete but unpaid is a bank debit under way: a second link could collect twice.
  return body.status === "expired" || (body.status === "complete" && body.payment_status === "paid");
}

async function closeOne(db: Db, stripe: Pick<StripeSessions, "close">, row: { id: string; account: string; session_id: string }): Promise<boolean> {
  let closed = false;
  let error: string | null = null;
  try {
    closed = await stripe.close(row.account, row.session_id);
    if (!closed) error = "session can still take money";
  } catch (e) {
    error = (e as Error).message;
  }
  await rpc(db, "finish_checkout_closure", { _id: row.id, _closed: closed, _error: error });
  return closed;
}

/** Works off the queue of links that no longer match their invoice. */
export async function drainCheckoutClosures(db: Db, stripe: Pick<StripeSessions, "close">, opts: { limit?: number; invoiceId?: string } = {}) {
  const rows = await rpc<Array<{ id: string; account: string; session_id: string }>>(db, "claim_checkout_closures",
    { _limit: opts.limit ?? 20, _invoice_id: opts.invoiceId ?? null }) ?? [];
  let closed = 0;
  for (const row of rows) if (await closeOne(db, stripe, row)) closed++;
  return { claimed: rows.length, closed, failed: rows.length - closed };
}

export async function ensureCheckout(db: Db, stripe: StripeSessions,
  i: { companyId: string; invoiceId: string; origin: "app" | "engine"; account: string }): Promise<CheckoutLink> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await rpc<{ status: string; id: string; session_id: string; url: string; account: string; amount: number; expires_at: string }>(
      db, "reserve_invoice_checkout", { _company_id: i.companyId, _invoice_id: i.invoiceId, _origin: i.origin, _account: i.account });
    if (r.status === "unpayable") throw new Error("Invoice is not payable");
    if (r.status === "busy") throw new Error("A payment link for this invoice is being created; try again shortly");
    if (r.status === "reuse") return { sessionId: r.session_id, url: r.url, account: r.account, amount: Number(r.amount), expiresAt: r.expires_at };
    if (r.status === "close") {
      if (!await closeOne(db, stripe, r)) throw new Error(OPEN_LINK_MESSAGE);
      continue;
    }
    const session = await stripe.create(r.account, {
      amount: Number(r.amount), expiresAt: Math.floor(new Date(r.expires_at).getTime() / 1000), idempotencyKey: `invoice-checkout:${r.id}`,
    });
    const ok = await rpc<boolean>(db, "attach_invoice_checkout", { _id: r.id, _session_id: session.id, _url: session.url });
    if (ok) return { sessionId: session.id, url: session.url, account: r.account, amount: Number(r.amount), expiresAt: r.expires_at };
    // The invoice changed meanwhile: close what was just made and start over.
    await closeOne(db, stripe, { id: r.id, account: r.account, session_id: session.id });
  }
  throw new Error("The invoice kept changing while the payment link was made");
}
