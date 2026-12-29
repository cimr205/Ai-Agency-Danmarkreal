/**
 * Subscription billing rules shared by check-subscription, create-checkout and
 * stripe-subscription-webhook. No URL imports, so it can be unit-tested; the
 * object shapes are those of Stripe API version 2025-08-27.basil:
 *  - billing periods live on subscription items, not on the subscription
 *    https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end
 *  - an invoice names its subscription under parent.subscription_details
 *    https://docs.stripe.com/changelog/basil/2025-03-31/adds-new-parent-field-to-invoicing-objects
 */

type IdOrObject = string | { id: string } | null | undefined;
const idOf = (value: IdOrObject) => typeof value === "string" ? value : value?.id ?? null;

export interface BillingSubscription {
  id: string;
  status: string;
  created: number;
  customer: IdOrObject;
  metadata?: Record<string, string> | null;
  trial_start?: number | null;
  trial_end?: number | null;
  items: { data: Array<{ id: string; quantity?: number | null; current_period_end?: number | null; price?: { id?: string | null } | null }> };
}

interface BillingSession { id: string; mode: string }
interface Listing<T> { autoPagingToArray(options: { limit: number }): Promise<T[]> }

/** The slice of the Stripe SDK used here. */
export interface BillingStripe {
  subscriptions: {
    list(params: { customer: string; status: "all"; limit: number }): Listing<BillingSubscription>;
    retrieve(id: string): Promise<BillingSubscription>;
  };
  checkout: {
    sessions: {
      list(params: { customer: string; status: "open"; limit: number }): Listing<BillingSession>;
      expire(id: string): Promise<unknown>;
    };
  };
}

/** The one-price-per-seat plan, and the prices of the plans sold per module. */
export const PRICE_ID_DKK = "price_1TIWHDRmhuA1UO2DtPQydBJs";
export const PRICE_ID_USD = "price_1TRI6CRmhuA1UO2DFwPscuN5";
// DKK only for now: USD equivalents are not set up.
export const MODULE_PRICE_IDS_DKK: Record<string, string> = {
  crm: "price_1U5RJgRmhuA1UO2D43qQ61hB",
  hr: "price_1U5RMdRmhuA1UO2DpbJm3pHJ",
  marketing: "price_1U5ROMRmhuA1UO2D6cZX229M",
  finance: "price_1U5RQ0RmhuA1UO2DEUz0Meg4",
};

/**
 * Whether the subscription's quantity is the company's head count. A module
 * subscription can have a single line too, so lines are not counted to tell:
 * the price billed and the mode chosen at checkout are, and the company's mode
 * only for a subscription that carries neither.
 */
export function billsPerHead(
  sub: { metadata?: Record<string, string> | null; items: { data: Array<{ price?: { id?: string | null } | null }> } },
  companyBillingMode: string | null | undefined,
): boolean {
  if (sub.items.data.length !== 1) return false;
  const price = sub.items.data[0].price?.id ?? "";
  if (Object.values(MODULE_PRICE_IDS_DKK).includes(price)) return false;
  if (price === PRICE_ID_DKK || price === PRICE_ID_USD) return true;
  return (sub.metadata?.billing_mode ?? companyBillingMode) === "full_suite";
}

/** Terminal statuses: Stripe never bills or revives these. */
const ENDED_STATUSES = new Set(["canceled", "incomplete_expired"]);
export const hasEnded = (sub: { status: string }) => ENDED_STATUSES.has(sub.status);

// Most relevant first; an unknown status ranks below the known live ones but above ended ones.
const LIVE_ORDER = ["active", "trialing", "past_due", "unpaid", "paused", "incomplete"];
const rank = (sub: BillingSubscription) => {
  if (hasEnded(sub)) return LIVE_ORDER.length + 1;
  const index = LIVE_ORDER.indexOf(sub.status);
  return index === -1 ? LIVE_ORDER.length : index;
};

/** The subscription that decides a company's access: a live one before an ended one, then the newest. */
export function selectRelevantSubscription(subs: BillingSubscription[]): BillingSubscription | null {
  return [...subs].sort((a, b) => rank(a) - rank(b) || b.created - a.created)[0] ?? null;
}

/** Seats paid for. Module billing has one line item per module, so they add up. */
export function subscriptionSeats(sub: { items: { data: Array<{ quantity?: number | null }> } }): number {
  return sub.items.data.reduce((total, item) => total + (item.quantity ?? 0), 0);
}

/** End of the current period (the earliest, if items differ), or null when Stripe reports none. */
export function subscriptionPeriodEnd(sub: BillingSubscription): string | null {
  const ends = sub.items.data.map((item) => item.current_period_end).filter((end): end is number => typeof end === "number");
  return ends.length ? new Date(Math.min(...ends) * 1000).toISOString() : null;
}

/** All of a customer's subscriptions. Stripe leaves canceled ones out unless status is "all". */
export function listSubscriptions(stripe: BillingStripe, customerId: string): Promise<BillingSubscription[]> {
  return stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 }).autoPagingToArray({ limit: 1000 });
}

/**
 * Live state to store for a webhook about `subscriptionId`. A customer who
 * bought again has several subscriptions, so a late event about the old,
 * canceled one must not overwrite the new, active one.
 */
export async function resolveCurrentSubscription(stripe: BillingStripe, subscriptionId: string): Promise<BillingSubscription> {
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  const customerId = idOf(sub.customer);
  if (!customerId) return sub;
  let others: BillingSubscription[];
  try {
    others = await listSubscriptions(stripe, customerId);
  } catch (error) {
    // A deleted customer has no other subscriptions; anything else is retried.
    if ((error as { code?: string } | null)?.code === "resource_missing") return sub;
    throw error;
  }
  return selectRelevantSubscription([sub, ...others.filter((other) => other.id !== sub.id)]) ?? sub;
}

/** The subscription an invoice belongs to, or null for a one-off invoice. */
export function invoiceSubscriptionId(invoice: {
  parent?: { subscription_details?: { subscription?: IdOrObject } | null } | null;
  subscription?: IdOrObject;
}): string | null {
  // The top-level field is the pre-Basil shape: an endpoint's payload follows
  // the API version configured on the endpoint, not the one in our SDK.
  return idOf(invoice.parent?.subscription_details?.subscription) ?? idOf(invoice.subscription);
}

/**
 * Give invoice events the flat `subscription` field process.ts reads.
 * Returns null for an invoice without a subscription: not ours to handle.
 */
// deno-lint-ignore no-explicit-any
export function normalizeInvoiceEvent<E extends { type: string; data: { object: any } }>(event: E): E | null {
  if (!event.type.startsWith("invoice.")) return event;
  const subscription = invoiceSubscriptionId(event.data.object);
  if (!subscription) return null;
  return { ...event, data: { ...event.data, object: { ...event.data.object, subscription } } };
}

/** One free trial per company, whether our own row or Stripe remembers it. */
export function hasHadTrial(trialEndsAt: string | null | undefined, subs: BillingSubscription[]): boolean {
  return !!trialEndsAt || subs.some((sub) => !!sub.trial_start || !!sub.trial_end);
}

interface VatPrice { id: string; tax_behavior?: string | null }

/**
 * Our prices are shown excluding VAT. With automatic tax, Stripe adds VAT on
 * top only when the price says "exclusive"; an unset price follows the
 * account default, which for DKK is to count VAT as already included. Refuse
 * to sell rather than charge an amount we did not advertise.
 * https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior
 */
export async function assertPricesExcludeVat(
  stripe: { prices: { retrieve(id: string): Promise<VatPrice> } },
  priceIds: string[],
): Promise<void> {
  const prices = await Promise.all(priceIds.map((id) => stripe.prices.retrieve(id)));
  const wrong = prices.filter((price) => price.tax_behavior !== "exclusive").map((price) => price.id);
  if (wrong.length) throw new Error(`Stripe price must have tax_behavior "exclusive": ${wrong.join(", ")}`);
}

export class CheckoutConflictError extends Error {}

const ALREADY_SUBSCRIBED = "Company already has a subscription";

const openSubscriptionSessions = async (stripe: BillingStripe, customerId: string) =>
  (await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 100 }).autoPagingToArray({ limit: 1000 }))
    .filter((session) => session.mode === "subscription");

/**
 * Clear the way for a new subscription checkout and return the company's
 * earlier subscriptions. Throws unless Stripe confirms every one has ended;
 * any Stripe error propagates, so an unanswered question never opens checkout.
 *
 * Open sessions are expired BEFORE subscriptions are listed: a session that
 * completes in between fails to expire or shows up as a live subscription.
 */
export async function prepareSubscriptionCheckout(
  stripe: BillingStripe,
  company: { customerId: string; storedSubscriptionId: string | null },
): Promise<BillingSubscription[]> {
  for (const session of await openSubscriptionSessions(stripe, company.customerId)) {
    await stripe.checkout.sessions.expire(session.id);
  }
  const subs = await listSubscriptions(stripe, company.customerId);
  if (company.storedSubscriptionId && !subs.some((sub) => sub.id === company.storedSubscriptionId)) {
    subs.push(await stripe.subscriptions.retrieve(company.storedSubscriptionId));
  }
  if (!subs.every(hasEnded)) throw new CheckoutConflictError(ALREADY_SUBSCRIBED);
  return subs;
}

/**
 * Run after creating a session and before handing out its URL. Of two
 * simultaneous requests at least the later one sees the other's session and
 * is refused, so two payable checkout pages never exist side by side.
 */
export async function assertOnlyCheckout(stripe: BillingStripe, customerId: string, sessionId: string): Promise<void> {
  const others = (await openSubscriptionSessions(stripe, customerId)).filter((session) => session.id !== sessionId);
  if (others.length) throw new CheckoutConflictError("Another checkout was just started. Try again.");
  if (!(await listSubscriptions(stripe, customerId)).every(hasEnded)) throw new CheckoutConflictError(ALREADY_SUBSCRIBED);
}
