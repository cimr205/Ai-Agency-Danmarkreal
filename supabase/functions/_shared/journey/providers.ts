// Provider adapters for the journey conductor.
// Live: Gmail API send from the company's connected account; Stripe Checkout
// on the tenant's own connected account (never the platform's billing
// account). Simulated: clearly named adapters for QA that write the same
// records a real send would, so the rest of the chain is exercised. A
// simulated provider refuses to run unless explicitly allowed and pointed at
// a local or QA database. No URL imports (Deno and Node).
import type { Db, EmailProvider, OutgoingEmail, OutgoingSocial, PaymentProvider, SocialProvider } from "./conductor.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export function assertSimulationAllowed(env: (k: string) => string | undefined): void {
  const url = env("SUPABASE_URL") ?? "";
  const allowed = env("GROWTH_SIMULATED_PROVIDERS") === "1";
  const qa = /^https?:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal)(:\d+)?/.test(url) || env("GROWTH_QA_PROJECT") === "1";
  if (!allowed || !qa) throw new Error("Simulated providers are only allowed against a local or QA database (GROWTH_SIMULATED_PROVIDERS=1)");
}

async function ownerAndAccount(db: Db, companyId: string) {
  const { data: acc, error } = await db.from("email_accounts").select("id,user_id,email_address,access_token,refresh_token,token_expires_at,provider")
    .eq("company_id", companyId).eq("status", "connected").order("connected_at", { ascending: true }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!acc) throw new Error("No connected email account");
  return acc as Any;
}

async function recordOutbound(db: Db, acc: Any, m: OutgoingEmail, providerId: string, threadId: string | null) {
  const now = new Date().toISOString();
  const { error } = await db.from("emails").insert({
    company_id: m.companyId, user_id: acc.user_id, email_account_id: acc.id, customer_id: m.customerId,
    direction: "outbound", from_address: acc.email_address, to_addresses: [m.to], subject: m.subject, body_text: m.body,
    snippet: m.body.slice(0, 200), gmail_id: providerId, provider_message_id: providerId, message_id_header: m.messageId,
    thread_id: threadId, received_at: now, is_read: true, labels: ["SENT"],
  });
  if (error) throw new Error(`record outbound: ${error.message}`);
}

/** QA only: behaves like a send that the provider accepted. */
export class SimulatedEmailProvider implements EmailProvider {
  readonly name = "simulated";
  readonly sent: OutgoingEmail[] = [];
  private db: Db;
  private failNext: number;
  private lostAnswers = 0;
  constructor(db: Db, failNext = 0) { this.db = db; this.failNext = failNext; }
  failTimes(n: number) { this.failNext = n; }
  /** The next n sends are accepted and recorded, but the answer is lost (a timeout after acceptance). */
  loseAnswers(n: number) { this.lostAnswers = n; }
  async send(m: OutgoingEmail) {
    if (this.failNext > 0) { this.failNext--; throw new Error("simulated provider timeout"); }
    const acc = await ownerAndAccount(this.db, m.companyId);
    const id = `sim-${crypto.randomUUID()}`;
    await recordOutbound(this.db, acc, m, id, null);
    this.sent.push(m);
    if (this.lostAnswers > 0) { this.lostAnswers--; throw new Error("simulated timeout after the provider accepted"); }
    return { providerMessageId: id };
  }
}

function b64url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = ""; for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 5322 message with our own Message-ID so a timeout can be reconciled. */
export function buildRawEmail(from: string, m: OutgoingEmail): string {
  const enc = (v: string) => /[^\x20-\x7e]/.test(v) ? `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}?=` : v;
  const head = [
    `From: ${from}`, `To: ${m.to}`, `Subject: ${enc(m.subject)}`, `Message-ID: ${m.messageId}`,
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: 8bit",
  ];
  return b64url(`${head.join("\r\n")}\r\n\r\n${m.body}`);
}

export class GmailEmailProvider implements EmailProvider {
  readonly name = "gmail";
  private db: Db;
  private google: { clientId: string; clientSecret: string };
  private fetchFn: typeof fetch;
  constructor(db: Db, google: { clientId: string; clientSecret: string }, fetchFn: typeof fetch = fetch) {
    this.db = db; this.google = google; this.fetchFn = fetchFn;
  }

  private async token(acc: Any): Promise<string> {
    const valid = acc.token_expires_at && new Date(acc.token_expires_at).getTime() > Date.now() + 60_000;
    if (valid) return acc.access_token;
    if (!acc.refresh_token) throw new Error("Gmail token expired and no refresh token");
    const res = await this.fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.google.clientId, client_secret: this.google.clientSecret, refresh_token: acc.refresh_token, grant_type: "refresh_token" }),
    });
    const body = await res.json();
    if (!res.ok || !body.access_token) throw new Error(`Gmail token refresh failed: ${res.status}`);
    await this.db.from("email_accounts").update({ access_token: body.access_token, token_expires_at: new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString() }).eq("id", acc.id);
    return body.access_token;
  }

  async send(m: OutgoingEmail) {
    const acc = await ownerAndAccount(this.db, m.companyId);
    if (acc.provider && acc.provider !== "gmail" && acc.provider !== "google") throw new Error(`Account provider ${acc.provider} is not Gmail`);
    const token = await this.token(acc);
    const res = await this.fetchFn("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw: buildRawEmail(acc.email_address, m) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.id) throw new Error(`Gmail send failed: ${res.status} ${body?.error?.message ?? ""}`.trim());
    await recordOutbound(this.db, acc, m, body.id, body.threadId ?? null);
    return { providerMessageId: body.id as string };
  }
  /** Gmail search `rfc822msgid:` finds a sent mail by our own Message-ID header. */
  async findSent(m: OutgoingEmail) {
    const acc = await ownerAndAccount(this.db, m.companyId);
    const token = await this.token(acc);
    const q = encodeURIComponent(`rfc822msgid:${m.messageId.replace(/^<|>$/g, "")}`);
    const res = await this.fetchFn(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=1&includeSpamTrash=true`, { headers: { authorization: `Bearer ${token}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Gmail lookup failed: ${res.status}`);
    const hit = (body.messages ?? [])[0];
    if (!hit?.id) return null;
    await recordOutbound(this.db, acc, m, hit.id, hit.threadId ?? null);
    return { providerMessageId: hit.id as string };
  }
}

async function recordSocialOutbound(db: Db, m: OutgoingSocial, providerId: string) {
  const { error } = await db.rpc("record_social_message", { _message: {
    platform: m.platform, accountId: m.accountId, contactId: m.recipientId, direction: "outbound", customerId: m.customerId,
    kind: m.mode === "private_reply" ? "private_reply" : "message", commentEventId: m.commentEventId, externalId: providerId,
    text: m.text, actionId: m.actionId,
  } });
  if (error) throw new Error(`record social outbound: ${error.message}`);
}

/** QA only: behaves like a Facebook/Instagram send that Meta accepted. */
export class SimulatedSocialProvider implements SocialProvider {
  readonly name = "simulated";
  readonly sent: OutgoingSocial[] = [];
  private db: Db;
  constructor(db: Db) { this.db = db; }
  async send(m: OutgoingSocial) {
    const id = `sim-social-${crypto.randomUUID()}`;
    await recordSocialOutbound(this.db, m, id);
    this.sent.push(m);
    return { providerMessageId: id };
  }
}

/**
 * Meta Send API on the Page (Messenger, and Instagram through the Page):
 * POST /{page-id}/messages with messaging_type RESPONSE inside the 24-hour
 * window, or recipient.comment_id for the single private reply to a comment.
 * The page token is looked up by the caller's resolver so this file stays
 * free of Deno-only crypto.
 */
export class MetaSocialProvider implements SocialProvider {
  readonly name = "meta";
  private db: Db;
  private pageFor: (companyId: string, platform: string, accountId: string) => Promise<{ pageId: string; token: string }>;
  private version: string;
  private fetchFn: typeof fetch;
  constructor(db: Db, pageFor: MetaSocialProvider["pageFor"], version = "v26.0", fetchFn: typeof fetch = fetch) {
    this.db = db; this.pageFor = pageFor; this.version = version; this.fetchFn = fetchFn;
  }
  async send(m: OutgoingSocial) {
    const { pageId, token } = await this.pageFor(m.companyId, m.platform, m.accountId);
    const recipient = m.mode === "private_reply" ? { comment_id: m.commentId } : { id: m.recipientId };
    if (m.mode === "private_reply" && !m.commentId) throw new Error("private reply without comment id");
    const unknown = (why: string) => Object.assign(new Error(`Meta delivery unknown: ${why}`), { name: "DeliveryUnknownError" });
    const res = await this.fetchFn(`https://graph.facebook.com/${this.version}/${encodeURIComponent(pageId)}/messages`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ recipient, messaging_type: "RESPONSE", message: { text: m.text.slice(0, 2000) } }),
    }).catch((e) => { throw unknown((e as Error).message); });
    if (res.status >= 500) throw unknown(`status ${res.status}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.message_id) throw new Error(`Meta send failed: ${res.status} ${body?.error?.code ?? ""} ${body?.error?.message ?? ""}`.trim());
    // Meta has the message. A failed local record must not cause a second send.
    await recordSocialOutbound(this.db, m, body.message_id as string).catch((e) => console.error((e as Error).message));
    return { providerMessageId: body.message_id as string };
  }
}

/** QA only: payment links whose status the test controls. */
export class SimulatedPaymentProvider implements PaymentProvider {
  readonly name = "simulated";
  readonly states = new Map<string, "paid" | "pending" | "failed">();
  private appUrl: string;
  constructor(appUrl: string) { this.appUrl = appUrl; }
  async createLink(i: { invoiceId: string }) {
    const ref = `sim_cs_${i.invoiceId}`;
    if (!this.states.has(ref)) this.states.set(ref, "pending");
    return { ref, url: `${this.appUrl.replace(/\/$/, "")}/pay/simulated/${ref}` };
  }
  async status(ref: string) { return this.states.get(ref) ?? "pending"; }
  markPaid(ref: string) { this.states.set(ref, "paid"); }
}

/**
 * Stripe Checkout on the tenant's connected account (Stripe Connect,
 * Stripe-Account header). Paid is confirmed from the session's
 * payment_status, and the signed webhook remains the primary source.
 */
export class StripeConnectPaymentProvider implements PaymentProvider {
  readonly name = "stripe";
  private secretKey: string;
  private connectedAccount: (companyId: string) => Promise<string | null>;
  private urls: { success: string; cancel: string };
  private fetchFn: typeof fetch;
  constructor(secretKey: string, connectedAccount: (companyId: string) => Promise<string | null>,
    urls: { success: string; cancel: string }, fetchFn: typeof fetch = fetch) {
    this.secretKey = secretKey; this.connectedAccount = connectedAccount; this.urls = urls; this.fetchFn = fetchFn;
  }

  /** Checkout sessions the app already made for this invoice. */
  openSessions?: (companyId: string, invoiceId: string) => Promise<string[]>;

  /** Only one link per invoice may be payable; if one cannot be closed, make none. */
  private async closeOthers(account: string, sessions: string[]) {
    for (const id of sessions) {
      const url = `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(id)}`;
      const res = await this.fetchFn(`${url}/expire`, { method: "POST", headers: this.headers(account) });
      if (res.ok) continue;
      const state = await this.fetchFn(url, { headers: this.headers(account) });
      const body = await state.json().catch(() => ({}));
      if (body.status !== "expired") throw new Error(`An earlier payment link for this invoice is still open or paid`);
    }
  }

  private headers(account: string, idem?: string): Record<string, string> {
    const h: Record<string, string> = { authorization: `Bearer ${this.secretKey}`, "content-type": "application/x-www-form-urlencoded", "Stripe-Account": account };
    if (idem) h["Idempotency-Key"] = idem;
    return h;
  }

  async createLink(i: { companyId: string; invoiceId: string; amount: number; currency: string; idempotencyKey: string }) {
    const account = await this.connectedAccount(i.companyId);
    if (!account) throw new Error("Tenant has no connected Stripe account");
    if (this.openSessions) await this.closeOthers(account, await this.openSessions(i.companyId, i.invoiceId));
    const form = new URLSearchParams({
      mode: "payment", success_url: this.urls.success, cancel_url: this.urls.cancel,
      "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": i.currency.toLowerCase(),
      "line_items[0][price_data][unit_amount]": String(Math.round(i.amount * 100)),
      "line_items[0][price_data][product_data][name]": `Faktura ${i.invoiceId.slice(0, 8)}`,
      "metadata[invoice_id]": i.invoiceId, "metadata[company_id]": i.companyId,
      "payment_intent_data[metadata][invoice_id]": i.invoiceId,
    });
    let body: { id?: string; url?: string; error?: { message?: string } } = {};
    for (let attempt = 0; attempt < 5; attempt++) {
      const key = attempt ? `${i.idempotencyKey}:r${attempt}` : i.idempotencyKey;
      const res = await this.fetchFn("https://api.stripe.com/v1/checkout/sessions", { method: "POST", headers: this.headers(account, key), body: form });
      body = await res.json();
      if (!res.ok || !body.id || !body.url) throw new Error(`Stripe checkout failed: ${res.status} ${body?.error?.message ?? ""}`.trim());
      if (!this.openSessions) break;
      // Stripe repeats its first answer for a key, even if that session has been closed since.
      const now = await this.fetchFn(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(body.id)}`, { headers: this.headers(account) });
      if (!now.ok) throw new Error(`Stripe status failed: ${now.status}`);
      if ((await now.json()).status !== "expired") break;
      body = {};
    }
    if (!body.id || !body.url) throw new Error("Stripe checkout failed: no open session");
    return { ref: `${account}:${body.id}`, url: body.url as string };
  }

  async status(ref: string, expected?: { amount: number; currency: string }) {
    const [account, session] = ref.split(":");
    const res = await this.fetchFn(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(session)}`, { headers: this.headers(account) });
    const body = await res.json();
    if (!res.ok) throw new Error(`Stripe status failed: ${res.status}`);
    if (body.payment_status === "paid") {
      if (expected && (Number(body.amount_total) !== Math.round(expected.amount * 100) || String(body.currency ?? "").toLowerCase() !== expected.currency.toLowerCase())) return "mismatch";
      return "paid";
    }
    if (body.status === "expired") return "failed";
    return "pending";
  }
}
