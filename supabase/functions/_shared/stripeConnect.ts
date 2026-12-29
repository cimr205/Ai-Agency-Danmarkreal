// Stripe Connect routing: a customer's payment goes to the tenant's own
// connected Stripe account, never to the platform's account.
//
// The tenant link is verified twice:
// - the connected account is created by us with the company id in its
//   metadata, and only a signed `account.updated` event from Stripe whose
//   metadata names the same company activates it;
// - a payment is only registered when the signed event comes from the
//   connected account that is active for the invoice's company, and the
//   amount and currency equal the invoice.
// No URL imports: used by edge functions and by tests.

// deno-lint-ignore no-explicit-any
type Db = any;

export interface MerchantAccount { stripe_account_id: string; status: string; charges_enabled: boolean }

export async function merchantForCompany(db: Db, companyId: string): Promise<MerchantAccount | null> {
  const { data, error } = await db.from("payment_merchant_accounts").select("stripe_account_id,status,charges_enabled").eq("company_id", companyId).maybeSingle();
  if (error) throw new Error(`Merchant lookup failed: ${error.message}`);
  return data ?? null;
}

export type Routing = { ok: true; account: string } | { ok: false; reason: "merchant_not_connected" | "merchant_not_active" | "charges_disabled" };

/** Where a payment for this company may be taken. There is no platform fallback. */
export async function checkoutRouting(db: Db, companyId: string): Promise<Routing> {
  const m = await merchantForCompany(db, companyId);
  if (!m) return { ok: false, reason: "merchant_not_connected" };
  if (m.status !== "active") return { ok: false, reason: "merchant_not_active" };
  if (!m.charges_enabled) return { ok: false, reason: "charges_disabled" };
  return { ok: true, account: m.stripe_account_id };
}

/** Null when the event's account is the company's active merchant account; otherwise why not. */
export async function paymentAccountProblem(db: Db, companyId: string, eventAccount: string | null | undefined): Promise<string | null> {
  if (!eventAccount) return "Payment was taken on the platform account, not on the company's connected account";
  const m = await merchantForCompany(db, companyId);
  if (!m) return "Company has no connected Stripe account";
  if (m.stripe_account_id !== eventAccount) return "Payment came from a Stripe account that is not the company's";
  return null;
}

// Stripe's currencies without minor units, and with three decimals.
const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THREE_DECIMAL = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

const minorFactor = (currency: string) => {
  const code = currency.toUpperCase();
  return ZERO_DECIMAL.has(code) ? 1 : THREE_DECIMAL.has(code) ? 1000 : 100;
};

/** An amount as Stripe expects it for that currency. Throws rather than round:
 *  the customer must be charged exactly what is then booked on the invoice. */
export function minorUnits(amount: number, currency: string): number {
  const scaled = amount * minorFactor(currency);
  const units = Math.round(scaled);
  if (Math.abs(scaled - units) > 1e-6) throw new Error(`Amount ${amount} cannot be charged exactly in ${currency.toUpperCase()}`);
  return units;
}

/** Stripe's minor units back to an amount in that currency. */
export function majorUnits(units: number, currency: string): number {
  return units / minorFactor(currency);
}

/** Stripe amounts are in minor units. */
export function amountProblem(session: { amount_total?: number | null; currency?: string | null }, invoice: { amount: number; currency?: string | null }): string | null {
  const paid = Number(session.amount_total ?? NaN);
  const want = String(invoice.currency ?? "DKK").toLowerCase();
  if (!Number.isFinite(paid) || Math.abs(Number(invoice.amount) * minorFactor(want) - paid) > 1e-6) return "Checkout amount does not match invoice";
  if (session.currency && String(session.currency).toLowerCase() !== want) return "Checkout currency does not match invoice";
  return null;
}

export interface AccountUpdatedEvent {
  id: string;
  type: "account.updated";
  account?: string | null;
  data: { object: { id: string; charges_enabled?: boolean; details_submitted?: boolean; metadata?: Record<string, string> | null } };
}

/** Applies Stripe's signed view of a connected account to the company it was created for. */
export async function applyAccountUpdated(db: Db, event: AccountUpdatedEvent): Promise<{ status: number; body: Record<string, unknown> }> {
  const acct = event.data.object;
  const company = acct.metadata?.company_id;
  if (!company) return { status: 202, body: { received: true, status: "unlinked_account" } };
  const { data, error } = await db.rpc("apply_merchant_account_update", {
    _stripe_account_id: acct.id, _company_id: company, _charges_enabled: !!acct.charges_enabled, _details_submitted: !!acct.details_submitted, _event_id: event.id,
  });
  if (error) {
    // A mismatch between Stripe's metadata and our record is not retried: it needs a person.
    if (error.code === "42501" || error.code === "P0002") return { status: 202, body: { received: true, status: "rejected", reason: error.message } };
    return { status: 500, body: { error: "Account update failed" } };
  }
  return { status: 200, body: { received: true, status: "applied", merchant: data } };
}

export interface OnboardingStripe {
  createAccount(p: { companyId: string; email: string | null; country: string }): Promise<{ id: string }>;
  createAccountLink(p: { account: string; refreshUrl: string; returnUrl: string }): Promise<{ url: string }>;
}

/** Creates (once) the company's connected account and returns Stripe's onboarding link. */
export async function startMerchantOnboarding(db: Db, stripe: OnboardingStripe, p: { companyId: string; actor: string; email: string | null; appUrl: string; country?: string }) {
  const existing = await merchantForCompany(db, p.companyId);
  let account = existing && existing.status !== "disconnected" ? existing.stripe_account_id : null;
  if (!account) {
    account = (await stripe.createAccount({ companyId: p.companyId, email: p.email, country: p.country ?? "DK" })).id;
    const { error } = await db.rpc("register_merchant_account", { _company_id: p.companyId, _stripe_account_id: account, _actor: p.actor });
    if (error) throw new Error(`Could not register the connected account: ${error.message}`);
  }
  const base = p.appUrl.replace(/\/$/, "");
  const link = await stripe.createAccountLink({ account, refreshUrl: `${base}/da/app/workspace/sales-engine?stripe=refresh`, returnUrl: `${base}/da/app/workspace/sales-engine?stripe=return` });
  return { account, url: link.url };
}
