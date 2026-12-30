// Journey conductor: executes the next planned action of one claimed sales
// journey. The database decides the stage and the plan; this module gathers
// the facts, asks the policy gate, calls the provider and reports an honest
// outcome. It never marks anything as done on the AI's word: stages move only
// when the resulting records exist (email row, meeting, quote, payment).
// Pure TypeScript with injected ports, so it runs in Deno and in Node/Mastra.
import { parseOutreachCheck } from "../outreach.ts";
import { evidenceFromAttribution, type OutreachBrain, writeOutreach } from "./outreachWriter.ts";
import { type BrainAudit, type BrainInput, type BrainOffer, type CloserBrain, decideWithBrain, type KnowledgeItem } from "./brain.ts";
import {
  bookingConfirmation, classifyCustomerMessage, type CloserMove, decideCloserMove, extractNeeds, firstOutreachMessage, followUpMessage, formatSlot,
  type OfferRules, paymentMessage, quoteMessage, slotProposalMessage, withOptOutIf,
} from "./closer.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
export interface Db {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: Any; error: Any }>;
  from(table: string): Any;
}

export interface OutgoingEmail {
  companyId: string; customerId: string; to: string; subject: string; body: string;
  /** Stable RFC 5322 Message-ID: lets a retry find a send that already happened. */
  messageId: string; actionId: string;
}
export interface EmailProvider {
  readonly name: string;
  /** Sends and records the outbound email row; returns the provider id. */
  send(m: OutgoingEmail): Promise<{ providerMessageId: string }>;
  /**
   * Looks the mail up at the provider by our own Message-ID, and records it if
   * it was sent. Used when a send timed out or a worker died before it could
   * write the result: the provider, not our database, is then the truth.
   */
  findSent?(m: OutgoingEmail): Promise<{ providerMessageId: string } | null>;
}
/** A reply on Facebook or Instagram inside Meta's messaging window. */
export interface OutgoingSocial {
  companyId: string; customerId: string; platform: "facebook" | "instagram"; accountId: string; recipientId: string;
  mode: "standard" | "private_reply"; commentId: string | null; commentEventId: string | null; text: string; actionId: string;
}
export interface SocialProvider {
  readonly name: string;
  /** Sends and records the outbound social message; returns the provider id. */
  send(m: OutgoingSocial): Promise<{ providerMessageId: string }>;
}
export interface PaymentProvider {
  readonly name: string;
  createLink(i: { companyId: string; invoiceId: string; amount: number; currency: string; idempotencyKey: string }): Promise<{ ref: string; url: string }>;
  /** "mismatch": paid, but not the amount or currency of the invoice. */
  status(ref: string, expected?: { amount: number; currency: string }): Promise<"paid" | "pending" | "failed" | "expired" | "mismatch">;
}
export interface ConductorPorts {
  db: Db;
  email: EmailProvider;
  payments: PaymentProvider;
  appUrl: string;
  worker: string;
  now(): Date;
  randomToken(): string;
  sha256Hex(s: string): Promise<string>;
  /** The language model that leads the dialogue. Without it the deterministic closer answers. */
  brain?: CloserBrain | null;
  /** Facebook/Instagram replies. Without it a customer reachable only there waits for the owner. */
  social?: SocialProvider | null;
  /** Writes the first personal mail from documented lead evidence. Without it the template writes it. */
  outreach?: OutreachBrain | null;
  /** False when the company's monthly AI budget is used up: agents then take their deterministic path. */
  aiAllowed?: (companyId: string) => Promise<boolean>;
  /** Records model token use per company, agent, journey and channel (the AI usage ledger). */
  usage?: (e: { companyId: string; agent: string; model: string | null; journeyId?: string; missionId?: string | null; channel?: string; inputTokens?: number; outputTokens?: number; outcome: string }) => Promise<void>;
}

export interface JourneyRow {
  id: string; company_id: string; customer_id: string; mission_id: string | null; channel: string; stage: string;
  offer_id: string | null; needs: Record<string, { value: unknown }>; quote_id: string | null; invoice_id: string | null;
  meeting_id: string | null; strategy_key: string | null; strategy_version: number | null; next_action: string | null;
  follow_ups_sent: number; attempts: number;
}
export interface ClaimedRun { run_id: string; journey: JourneyRow }

export type ErrorClass = "validation" | "auth" | "provider" | "timeout" | "model" | "data" | "policy" | "regression" | "unknown";
export interface StepOutcome {
  outcome: "done" | "waiting" | "retry" | "blocked" | "skipped";
  detail?: Record<string, unknown>;
  errorClass?: ErrorClass;
  retrySeconds?: number;
  nextAction?: string | null;
  nextAt?: string | null;
  blockedReason?: string;
}

export class StepError extends Error {
  readonly errorClass: ErrorClass;
  readonly retryable: boolean;
  constructor(message: string, errorClass: ErrorClass, retryable = true) {
    super(message);
    this.errorClass = errorClass;
    this.retryable = retryable;
  }
}

async function call<T = Any>(db: Db, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    const code = String(error.code ?? "");
    const cls: ErrorClass = code === "42501" ? "auth" : code.startsWith("22") ? "validation" : code === "55000" || code === "P0002" ? "data" : "unknown";
    throw new StepError(`${fn}: ${error.message ?? "failed"}`, cls, cls === "unknown");
  }
  return data as T;
}

async function one<T = Any>(q: PromiseLike<{ data: Any; error: Any }>): Promise<T | null> {
  const { data, error } = await q;
  if (error) throw new StepError(error.message ?? "query failed", "unknown");
  return (data ?? null) as T | null;
}

async function many<T = Any>(q: PromiseLike<{ data: Any; error: Any }>): Promise<T[]> {
  return ((await one(q)) ?? []) as T[];
}

export interface JourneyContext {
  j: JourneyRow;
  customer: { id: string; name: string; company_name?: string | null; email: string | null; notes: string | null; attribution: Record<string, unknown> | null };
  companyName: string;
  actor: string;
  playbook: Record<string, unknown>;
  offer: OfferRules | null;
  approvedOffers: Array<{ id: string; name: string }>;
  timeZone: string;
  industry: string | null;
  brainOffers: BrainOffer[];
  knowledge: KnowledgeItem[];
}

export async function loadContext(p: ConductorPorts, j: JourneyRow): Promise<JourneyContext> {
  const db = p.db;
  // Independent reads, one round trip: this runs before every journey step.
  const [customer, company, owner, strategy, offerRows, settings, factRows] = await Promise.all([
    one(db.from("customers").select("id,name,company_name,email,notes,attribution").eq("id", j.customer_id).eq("company_id", j.company_id).maybeSingle()),
    one(db.from("companies").select("name,industry,phone,email,website").eq("id", j.company_id).maybeSingle()),
    one(db.from("user_roles").select("user_id,role").eq("company_id", j.company_id).in("role", ["owner", "company_admin"]).order("role", { ascending: false }).limit(1).maybeSingle()),
    j.strategy_version
      ? one(db.from("growth_strategies").select("params").eq("company_id", j.company_id).eq("key", j.strategy_key ?? "sales.playbook").eq("version", j.strategy_version).maybeSingle())
      : Promise.resolve(null),
    one<Array<Any>>(db.from("tenant_offers").select("id,name,description,target_customers,not_included,price_note,required_needs,requires_meeting,objection_answers,unit_price").eq("company_id", j.company_id).eq("status", "approved")),
    one(db.from("booking_settings").select("timezone").eq("company_id", j.company_id).maybeSingle()),
    one<Array<Any>>(db.from("ai_company_memory").select("id,memory_key,value,source_type,valid_until,approved_at")
      .eq("company_id", j.company_id).eq("approval_status", "confirmed").in("memory_class", ["business_fact", "hard_policy"])
      .order("approved_at", { ascending: false }).limit(80)),
  ]);
  if (!customer) throw new StepError("Customer not found", "data", false);
  if (!owner) throw new StepError("Workspace has no owner", "data", false);
  const offers = offerRows ?? [];
  const priced = offers.filter((o) => o.unit_price != null);
  const offerRow = j.offer_id ? offers.find((o) => o.id === j.offer_id) : null;
  const facts = factRows ?? [];
  const nowIso = p.now().toISOString();
  const knowledge: KnowledgeItem[] = facts.filter((f) => !f.valid_until || f.valid_until > nowIso)
    .map((f) => ({ id: `fact:${f.memory_key}`, text: `${f.memory_key}: ${factText(f.value)}`.slice(0, 800), source: f.source_type ?? "owner" }));
  for (const [k, v] of [["phone", company?.phone], ["email", company?.email], ["website", company?.website]] as const) {
    if (v) knowledge.push({ id: `company:${k}`, text: `${k}: ${v}`, source: "company_profile" });
  }
  return {
    j, customer, companyName: company?.name ?? "", actor: owner.user_id,
    playbook: (strategy?.params as Record<string, unknown>) ?? {},
    offer: offerRow ? { id: offerRow.id, name: offerRow.name, requiredNeeds: offerRow.required_needs ?? [], requiresMeeting: !!offerRow.requires_meeting, objectionAnswers: offerRow.objection_answers ?? {} } : null,
    approvedOffers: priced.map((o) => ({ id: o.id, name: o.name })),
    timeZone: settings?.timezone ?? "Europe/Copenhagen",
    industry: company?.industry ?? null,
    brainOffers: priced.map((o) => ({ id: o.id, name: o.name, description: o.description ?? "", targetCustomers: o.target_customers ?? "", notIncluded: o.not_included ?? "",
      priceNote: o.price_note ?? null, requiredNeeds: o.required_needs ?? [], requiresMeeting: !!o.requires_meeting, approvedObjections: o.objection_answers ?? {} })),
    knowledge,
  };
}

function factText(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "value" in (v as Record<string, unknown>)) return factText((v as Record<string, unknown>).value);
  return JSON.stringify(v);
}

async function brainInput(p: ConductorPorts, ctx: JourneyContext, msg: { ref: string; text: string }): Promise<BrainInput> {
  const j = ctx.j;
  const [mailRows, dmRows, quoteRow] = await Promise.all([
    one<Array<Any>>(p.db.from("emails").select("direction,body_text,snippet,created_at").eq("company_id", j.company_id)
      .eq("customer_id", ctx.customer.id).order("created_at", { ascending: false }).limit(11)),
    one<Array<Any>>(p.db.from("social_messages").select("direction,body,sent_at").eq("company_id", j.company_id)
      .eq("customer_id", ctx.customer.id).order("sent_at", { ascending: false }).limit(11)),
    j.quote_id ? one(p.db.from("quotes").select("total,currency,version").eq("id", j.quote_id).maybeSingle()) : Promise.resolve(null),
  ]);
  const mails = mailRows ?? [];
  const dms = dmRows ?? [];
  // One conversation across channels, newest first; the newest is the message being answered.
  const rows = [...mails.map((r) => ({ direction: r.direction, at: String(r.created_at ?? ""), text: String(r.body_text ?? r.snippet ?? "") })),
    ...dms.map((r) => ({ direction: r.direction, at: String(r.sent_at ?? ""), text: String(r.body ?? "") }))]
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 11);
  const history = rows.slice(1).reverse().map((r) => ({ direction: (r.direction === "inbound" ? "in" : "out") as "in" | "out", at: r.at, text: r.text }));
  const quote = quoteRow;
  const needs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(j.needs ?? {})) if (k !== "proposed_slots") needs[k] = (v as { value: unknown })?.value;
  const slots = needValue<string[]>(j, "proposed_slots") ?? [];
  return {
    company: { name: ctx.companyName, industry: ctx.industry }, knowledge: ctx.knowledge, offers: ctx.brainOffers, selectedOfferId: ctx.offer?.id ?? null,
    stage: j.stage, needs, quote: quote ? { total: Number(quote.total), currency: quote.currency ?? "DKK", version: Number(quote.version ?? 1) } : null,
    proposedSlots: slots.map((iso, index) => ({ index, label: formatSlot(iso, ctx.timeZone) })),
    playbook: { tone: ctx.playbook.tone as string | undefined, cta: ctx.playbook.cta as string | undefined },
    history, message: msg, now: p.now().toISOString(),
  };
}

// ── policy gate + email ─────────────────────────────────────────────────
/** The latest request already made for this step of the journey, if any. */
async function priorAction(p: ConductorPorts, j: JourneyRow, action: string, gateKey: string): Promise<{ status: string; input: Record<string, unknown>; preview: { subject?: string; body?: string } } | null> {
  const row = await one(p.db.from("autopilot_actions").select("status,execution_payload,preview")
    .eq("company_id", j.company_id).eq("entity_id", String(j.id)).eq("action_type", action)
    .eq("execution_payload->>key", gateKey).order("created_at", { ascending: false }).limit(1).maybeSingle());
  return row ? { status: row.status, input: row.execution_payload ?? {}, preview: row.preview ?? {} } : null;
}

const sameFields = (input: Record<string, unknown>, expected: Record<string, unknown>) =>
  Object.entries(expected).every(([k, v]) => String(input[k]) === String(v));

interface Gate { go: boolean; action_id?: string; awaiting_owner?: boolean; replay?: boolean; rejected?: boolean; reconcile?: boolean; by?: string; request_id?: string }

async function gate(p: ConductorPorts, j: JourneyRow, action: string, input: Record<string, unknown>, reason: string, request: Record<string, unknown>): Promise<Gate> {
  return await call<Gate>(p.db, "journey_gate_action", { _journey_id: j.id, _action_name: action, _input: input, _reason: reason, _request: request });
}

function gateOutcome(g: Gate, what: string): StepOutcome {
  if (g.awaiting_owner) return { outcome: "blocked", blockedReason: "awaiting_owner", detail: { what, request_id: g.request_id, action_id: g.action_id } };
  if (g.rejected) return { outcome: "skipped", detail: { what, rejected: true } };
  return { outcome: "done", detail: { what, replay: true } };
}

// One shape (the project compiles without strict narrowing): outcome is set when not sent.
interface SendResult { sent: boolean; outcome: StepOutcome }
const SENT: SendResult = { sent: true, outcome: { outcome: "done" } };

interface EmailIntent {
  subject: string;
  /** The text the owner sees; secrets such as accept links are placeholders here. */
  body: string;
  purpose: "marketing" | "service";
  gateKey: string; title: string; why: string;
  extraInput?: Record<string, unknown>;
  /** Side effects that may only happen after the gate said go; returns the final body. */
  prepare?: () => Promise<string>;
}

async function sendEmail(p: ConductorPorts, ctx: JourneyContext, msg: EmailIntent): Promise<SendResult> {
  const to = ctx.customer.email?.trim();
  if (!to) return await sendSocial(p, ctx, msg);
  const check = parseOutreachCheck(await call(p.db, "check_outreach", { _company_id: ctx.j.company_id, _channel: "email", _email: to, _purpose: msg.purpose, _customer_id: ctx.customer.id }));
  if (!check.allowed) {
    return { sent: false, outcome: { outcome: "blocked", blockedReason: `contact_not_allowed:${check.reason}`, detail: { alternatives: check.alternatives } } };
  }
  let subject = msg.subject;
  let previewBody = withOptOutIf(msg.body, check.requiresOptOut);
  // The gate input is what the owner approves; links with secrets stay out of it.
  // A templated mail with a link is bound to its exact text.
  let input: Record<string, unknown> = { to, subject, purpose: msg.purpose, key: msg.gateKey, ...(msg.extraInput ?? {}),
    ...(msg.prepare ? { body_sha256: await p.sha256Hex(previewBody) } : {}) };
  const prior = await priorAction(p, ctx.j, "email.send", msg.gateKey);
  // Written text can differ on every run. What was asked about is what is sent,
  // unless the recipient or the terms changed, which needs a new approval.
  if (prior && !msg.prepare && prior.preview.body && sameFields(prior.input, { to, purpose: msg.purpose, ...(msg.extraInput ?? {}) })) {
    input = prior.input;
    subject = prior.preview.subject ?? subject;
    previewBody = prior.preview.body;
  }
  const g = await gate(p, ctx.j, "email.send", input, msg.why, {
    title: msg.title, why: msg.why, recipient: to,
    preview: { subject, body: previewBody },
    consequence_accept: "Mailen sendes til kunden fra jeres forbundne konto.",
    consequence_reject: "Mailen sendes ikke; sagen venter på jer.",
  });
  if (!g.go) return { sent: false, outcome: gateOutcome(g, msg.gateKey) };
  const messageId = `<journey-${g.action_id}@ai-agency.dk>`;
  const outgoing = (body: string): OutgoingEmail => ({ companyId: ctx.j.company_id, customerId: ctx.customer.id, to, subject, body, messageId, actionId: g.action_id! });
  // An earlier attempt may have reached the provider even though it failed here.
  const retry = g.reconcile || prior?.status === "failed" || prior?.status === "executing";
  // Was this exact mail already sent? Our records first, then the provider itself.
  const alreadySent = async (): Promise<{ id: string; via: string } | null> => {
    const row = await one(p.db.from("emails").select("provider_message_id").eq("company_id", ctx.j.company_id).eq("message_id_header", messageId).maybeSingle());
    if (row) return { id: row.provider_message_id, via: "records" };
    const found = p.email.findSent ? await p.email.findSent(outgoing(previewBody)) : null;
    return found ? { id: found.providerMessageId, via: `${p.email.name}_lookup` } : null;
  };
  if (retry) {
    // If the provider cannot be asked, nothing is sent now; the step is retried.
    const already = await alreadySent().catch((e) => { throw new StepError(`email provider lookup: ${(e as Error).message}`, "provider"); });
    if (already) {
      await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: { provider_message_id: already.id, reconciled: true, via: already.via } });
      return SENT;
    }
  }
  try {
    const body = msg.prepare ? withOptOutIf(await msg.prepare(), check.requiresOptOut) : previewBody;
    const res = await p.email.send(outgoing(body));
    await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: { provider: p.email.name, provider_message_id: res.providerMessageId, status: "sent_to_provider" } });
    return SENT;
  } catch (e) {
    // A timeout can come after the provider accepted the mail. If it was sent
    // under our Message-ID it happened: finish it, never send twice.
    const recorded = await alreadySent().catch(() => null);
    if (recorded) {
      await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: { provider_message_id: recorded.id, reconciled: true, via: recorded.via, after_error: (e as Error).message } });
      return SENT;
    }
    await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: false, _result: null, _error: (e as Error).message });
    throw new StepError(`email provider: ${(e as Error).message}`, "provider");
  }
}

/**
 * A customer without e-mail who wrote on Facebook or Instagram is answered
 * there, through the same gate and policy, and only inside Meta's window
 * (24 hours after their last message, or one private reply to a comment
 * within 7 days). Outside it nothing is sent and the owner decides.
 */
async function sendSocial(p: ConductorPorts, ctx: JourneyContext, msg: EmailIntent): Promise<SendResult> {
  const w = await call<Any>(p.db, "social_reply_window", { _company_id: ctx.j.company_id, _customer_id: ctx.customer.id });
  if (!w?.open) {
    const reason = w?.reason === "no_social_contact" ? "no_email" : `social_window:${w?.reason ?? "closed"}`;
    return { sent: false, outcome: { outcome: "blocked", blockedReason: reason, detail: { what: msg.gateKey, window: w } } };
  }
  if (!p.social) return { sent: false, outcome: { outcome: "blocked", blockedReason: "social_not_connected", detail: { what: msg.gateKey, platform: w.platform } } };
  let preview = msg.body;
  let input: Record<string, unknown> = { recipient: `${w.platform}:${w.recipient_id}`, platform: w.platform, mode: w.mode, purpose: msg.purpose, key: msg.gateKey, ...(msg.extraInput ?? {}),
    ...(msg.prepare ? { body_sha256: await p.sha256Hex(preview) } : {}) };
  const prior = await priorAction(p, ctx.j, "social.message", msg.gateKey);
  if (prior && !msg.prepare && prior.preview.body && sameFields(prior.input, { recipient: input.recipient, mode: w.mode, purpose: msg.purpose, ...(msg.extraInput ?? {}) })) {
    input = prior.input;
    preview = prior.preview.body;
  }
  const g = await gate(p, ctx.j, "social.message", input, msg.why, {
    title: msg.title, why: msg.why, recipient: `${w.platform}:${w.recipient_id}`,
    preview: { body: preview, platform: w.platform, mode: w.mode, until: w.until },
    consequence_accept: "Beskeden sendes til kunden på samme kanal, som kunden skrev på.",
    consequence_reject: "Beskeden sendes ikke; sagen venter på jer.",
  });
  if (!g.go) return { sent: false, outcome: gateOutcome(g, msg.gateKey) };
  // Meta offers no lookup by our id: an unknown delivery is left for a person, never resent.
  const unknown: SendResult = { sent: false, outcome: { outcome: "blocked", blockedReason: "delivery_unknown", detail: { what: msg.gateKey, action_id: g.action_id } } };
  if (g.reconcile) {
    const already = await one(p.db.from("social_messages").select("external_id").eq("company_id", ctx.j.company_id).eq("autopilot_action_id", g.action_id).maybeSingle());
    if (already) {
      await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: { provider_message_id: already.external_id, reconciled: true } });
      return SENT;
    }
    return unknown;
  }
  try {
    // Social messages are plain text: no e-mail opt-out footer, and secrets stay out of the preview the owner saw.
    const text = msg.prepare ? await msg.prepare() : preview;
    const res = await p.social.send({ companyId: ctx.j.company_id, customerId: ctx.customer.id, platform: w.platform, accountId: w.account_id,
      recipientId: w.recipient_id, mode: w.mode, commentId: w.comment_id ?? null, commentEventId: w.comment_event_id ?? null, text, actionId: g.action_id! });
    await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: { provider: p.social.name, provider_message_id: res.providerMessageId, platform: w.platform, mode: w.mode } });
    return SENT;
  } catch (e) {
    // Left as executing: the next run reconciles and does not send again.
    if ((e as Error).name === "DeliveryUnknownError") return unknown;
    const recorded = await one(p.db.from("social_messages").select("external_id").eq("company_id", ctx.j.company_id).eq("autopilot_action_id", g.action_id).maybeSingle());
    if (recorded) {
      await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: { provider_message_id: recorded.external_id, reconciled: true, after_error: (e as Error).message } });
      return SENT;
    }
    await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: false, _result: null, _error: (e as Error).message });
    throw new StepError(`social provider: ${(e as Error).message}`, "provider");
  }
}

async function latestInbound(p: ConductorPorts, ctx: JourneyContext): Promise<{ ref: string; text: string }> {
  const [email, dm] = await Promise.all([
    one(p.db.from("emails").select("id,body_text,snippet,received_at").eq("company_id", ctx.j.company_id)
      .eq("customer_id", ctx.customer.id).eq("direction", "inbound").order("received_at", { ascending: false }).limit(1).maybeSingle()),
    one(p.db.from("social_messages").select("id,body,sent_at").eq("company_id", ctx.j.company_id)
      .eq("customer_id", ctx.customer.id).eq("direction", "inbound").order("sent_at", { ascending: false }).limit(1).maybeSingle()),
  ]);
  if (dm && (!email || String(dm.sent_at) > String(email.received_at ?? ""))) return { ref: `social:${dm.id}`, text: String(dm.body ?? "") };
  if (email) return { ref: `email:${email.id}`, text: String(email.body_text ?? email.snippet ?? "") };
  return { ref: `customer:${ctx.customer.id}`, text: String(ctx.customer.notes ?? "") };
}

function needValue<T = unknown>(j: JourneyRow, key: string): T | undefined {
  const v = j.needs?.[key];
  return (v && typeof v === "object" && "value" in v ? (v as { value: T }).value : undefined);
}

/** The agent, or a stand-in that declines when the AI budget is used up (recorded as the fallback reason). */
async function withinBudget<T extends { id: string }>(p: ConductorPorts, ctx: JourneyContext, agent: T | null | undefined): Promise<T | null> {
  if (!agent) return null;
  if (!p.aiAllowed || await p.aiAllowed(ctx.j.company_id).catch(() => false)) return agent;
  const refuse = () => Promise.reject(new Error("ai_budget_exhausted"));
  return { id: agent.id, decide: refuse, write: refuse } as unknown as T;
}

async function recordUsage(p: ConductorPorts, ctx: JourneyContext, agent: string, model: string | null, u: { inputTokens?: number; outputTokens?: number } | undefined, outcome: string) {
  if (!p.usage || !model) return;
  // Accounting must never stop a sale; a lost usage row is logged by the sink.
  await p.usage({ companyId: ctx.j.company_id, agent, model, journeyId: ctx.j.id, missionId: ctx.j.mission_id, channel: ctx.customer.email ? "email" : "social",
    inputTokens: u?.inputTokens, outputTokens: u?.outputTokens, outcome }).catch(() => undefined);
}

async function reload(p: ConductorPorts, id: string): Promise<JourneyRow> {
  const j = await one<JourneyRow>(p.db.from("sales_journeys").select("*").eq("id", id).single());
  if (!j) throw new StepError("Journey vanished", "data", false);
  return j;
}

async function escalate(p: ConductorPorts, ctx: JourneyContext, req: Record<string, unknown>): Promise<StepOutcome> {
  const id = await call<string>(p.db, "open_control_room_request", { _company_id: ctx.j.company_id, _request: { journey_id: ctx.j.id, mission_id: ctx.j.mission_id, ...req } });
  return { outcome: "blocked", blockedReason: "awaiting_owner", detail: { request_id: id } };
}

async function missionProgress(p: ConductorPorts, ctx: JourneyContext, goal: string, delta: number, key: string) {
  if (!ctx.j.mission_id || delta <= 0) return;
  const m = await one(p.db.from("growth_missions").select("goal_type,status").eq("id", ctx.j.mission_id).maybeSingle());
  if (m?.goal_type === goal && m.status === "active") {
    await call(p.db, "record_mission_progress", { _mission_id: ctx.j.mission_id, _company_id: ctx.j.company_id, _delta: delta, _idempotency_key: key, _detail: { journey_id: ctx.j.id } });
  }
}

// ── actions ─────────────────────────────────────────────────────────────
type Handler = (p: ConductorPorts, ctx: JourneyContext) => Promise<StepOutcome>;

const outreachPlan: Handler = async (p, ctx) => {
  if (!ctx.customer.email) return { outcome: "blocked", blockedReason: "no_email" };
  const check = parseOutreachCheck(await call(p.db, "check_outreach", { _company_id: ctx.j.company_id, _channel: "email", _email: ctx.customer.email, _purpose: "marketing", _customer_id: ctx.customer.id }));
  if (!check.allowed) {
    return { outcome: "blocked", blockedReason: `no_contact_basis:${check.reason}`, detail: { alternatives: check.alternatives } };
  }
  await call(p.db, "journey_apply", { _journey_id: ctx.j.id, _to: "contact_eligible", _action: "outreach.eligible", _actor: "system", _evidence: { ref: `basis:${check.basis ?? check.reason}`, reason: check.reason } });
  return { outcome: "done" };
};

const outreachSend: Handler = async (p, ctx) => {
  const offerName = ctx.offer?.name ?? ctx.approvedOffers[0]?.name ?? null;
  const signal = typeof ctx.customer.attribution?.signal === "string" ? ctx.customer.attribution.signal as string : null;
  let m = firstOutreachMessage(ctx.playbook, { contactName: ctx.customer.name, companyName: ctx.companyName, offerName, signal });
  let audit: unknown = null;
  const writer = await withinBudget(p, ctx, p.outreach);
  if (writer) {
    const offerRow = ctx.brainOffers.find((o) => o.id === (ctx.offer?.id ?? ctx.approvedOffers[0]?.id)) ?? null;
    const w = await writeOutreach(writer, {
      company: { name: ctx.companyName, industry: ctx.industry }, knowledge: ctx.knowledge,
      offer: offerRow ? { id: offerRow.id, name: offerRow.name, description: offerRow.description, targetCustomers: offerRow.targetCustomers } : null,
      lead: { company: String(ctx.customer.company_name ?? ctx.customer.name), contactName: ctx.customer.name, evidence: evidenceFromAttribution(ctx.customer.attribution) },
      playbook: ctx.playbook as { tone?: string; cta?: string }, now: p.now().toISOString(),
    });
    audit = w.audit;
    await recordUsage(p, ctx, "outreach-writer", w.audit.model, w.audit.usage, w.kind === "model" ? "used" : `fallback:${w.audit.fallback_reason}`);
    if (w.kind === "model") m = { subject: w.subject, body: w.body };
  }
  const r = await sendEmail(p, ctx, { ...m, purpose: "marketing", gateKey: "outreach.first", title: `Første mail til ${ctx.customer.name}`, why: "Kontaktet efter dokumenteret grundlag", extraInput: { strategy_version: ctx.j.strategy_version } });
  const res: StepOutcome = r.sent ? { outcome: "done" } : r.outcome;
  if (audit) res.detail = { ...(res.detail ?? {}), outreach: audit };
  return res;
};

const outreachFollowUp: Handler = async (p, ctx) => {
  const m = followUpMessage(ctx.playbook, { contactName: ctx.customer.name, companyName: ctx.companyName });
  const r = await sendEmail(p, ctx, { ...m, purpose: "marketing", gateKey: `outreach.follow_up.${ctx.j.follow_ups_sent + 1}`, title: `Opfølgning til ${ctx.customer.name}`, why: "Intet svar på første mail" });
  if (!r.sent) return r.outcome;
  await call(p.db, "journey_mark_follow_up", { _journey_id: ctx.j.id });
  return { outcome: "done" };
};

const closerReply: Handler = async (p, ctx) => {
  const msg = await latestInbound(p, ctx);
  const classified = classifyCustomerMessage(msg.text, p.now());
  let j = ctx.j;
  const brain = await decideWithBrain(await withinBudget(p, ctx, p.brain), await brainInputIfNeeded(p, ctx, msg), stateOf(ctx, j), classified);
  let move: CloserMove;
  if (brain.kind === "model") {
    const { facts, offerId } = brain.value;
    if (offerId || Object.keys(facts).length) {
      await call(p.db, "record_journey_needs", { _journey_id: j.id, _facts: facts, _source_ref: msg.ref, _offer_id: offerId });
      j = await reload(p, j.id);
      ctx = await loadContext(p, j);
    }
    move = brain.value.move;
  } else {
    const facts = extractNeeds(msg.text);
    move = decideCloserMove(stateOf(ctx, j), msg.text, classified);
    if (move.move === "choose_offer" || Object.keys(facts).length) {
      await call(p.db, "record_journey_needs", { _journey_id: j.id, _facts: facts, _source_ref: msg.ref, _offer_id: move.move === "choose_offer" ? move.offerId : null });
      j = await reload(p, j.id);
      ctx = await loadContext(p, j);
      move = decideCloserMove(stateOf(ctx, j), msg.text, classified);
    }
  }
  if (p.brain) await recordUsage(p, ctx, "ai-closer", brain.audit.model, brain.audit.usage, brain.kind === "model" ? "used" : `fallback:${brain.audit.fallback_reason}`);
  const result = await actOnMove(p, ctx, j, msg, move);
  result.detail = { ...(result.detail ?? {}), brain: brain.audit satisfies BrainAudit };
  return result;
};

async function brainInputIfNeeded(p: ConductorPorts, ctx: JourneyContext, msg: { ref: string; text: string }): Promise<BrainInput> {
  // Without a model the input is never read; skip the extra queries.
  return p.brain ? await brainInput(p, ctx, msg) : ({ message: msg } as BrainInput);
}

async function actOnMove(p: ConductorPorts, ctx: JourneyContext, j: JourneyRow, msg: { ref: string; text: string }, move: CloserMove): Promise<StepOutcome> {
  switch (move.move) {
    case "stop": case "ignore": return { outcome: "waiting", nextAction: null };
    case "close_lost": {
      const r = await sendEmail(p, ctx, { subject: "Tak for dit svar", body: move.reply, purpose: "service", gateKey: "closer.close_lost", title: "Afslut dialog høfligt", why: "Kunden har takket nej" });
      if (!r.sent) return r.outcome;
      await call(p.db, "journey_apply", { _journey_id: j.id, _to: "lost", _action: "customer.declined", _actor: "customer", _evidence: { ref: msg.ref } });
      return { outcome: "done" };
    }
    case "ask_offer": case "ask_needs": case "answer_objection": case "point_to_acceptance": {
      const r = await sendEmail(p, ctx, { subject: "Re: din henvendelse", body: `Hej ${ctx.customer.name.split(" ")[0]}\n\n${move.reply}\n\nVenlig hilsen\n${ctx.companyName}`,
        purpose: "service", gateKey: `closer.${move.move}.${msg.ref}`, title: `Svar til ${ctx.customer.name}`, why: "Svar på kundens henvendelse" });
      if (!r.sent) return r.outcome;
      if (move.move === "answer_objection" && move.followUpAt) return { outcome: "waiting", nextAction: "closer.quote_follow_up", nextAt: move.followUpAt };
      return { outcome: "waiting", nextAction: null };
    }
    case "needs_complete":
      // Without a meeting requirement the next step is the quote; an existing quote is never duplicated.
      return { outcome: "done", nextAction: j.quote_id ? null : "quote.create" };
    case "propose_meeting": return { outcome: "done", nextAction: "booking.propose" };
    case "book_slot": {
      const slots = (needValue<string[]>(j, "proposed_slots") ?? []);
      const slot = slots[move.slotIndex];
      const res = await call(p.db, "book_meeting", { _company_id: j.company_id, _customer_id: ctx.customer.id, _starts_at: slot,
        _purpose: ctx.offer?.requiresMeeting ? "Besigtigelse" : "Møde", _idempotency_key: `book:${j.id}:${slot}`, _attendee_email: ctx.customer.email, _attendee_name: ctx.customer.name, _booked_by: "customer" });
      if (!res.booked) return { outcome: "done", nextAction: "booking.propose", detail: { reason: res.reason } };
      await missionProgress(p, ctx, "meetings", 1, `journey-meeting:${j.id}`);
      const m = bookingConfirmation(res.starts_at, { contactName: ctx.customer.name, companyName: ctx.companyName, purpose: ctx.offer?.requiresMeeting ? "Besigtigelse" : "Møde", timeZone: ctx.timeZone });
      const r = await sendEmail(p, { ...ctx, j: await reload(p, j.id) }, { ...m, purpose: "service", gateKey: `booking.confirm.${res.meeting_id}`, title: "Bekræft booking", why: "Kunden valgte en tid" });
      return r.sent ? { outcome: "done" } : r.outcome;
    }
    case "negotiate": {
      if (!j.quote_id) return { outcome: "waiting", nextAction: null };
      const res = await call(p.db, "negotiate_quote", { _company_id: j.company_id, _quote_id: j.quote_id, _requested_discount_pct: move.requestedDiscountPct, _actor: ctx.actor });
      if (res.outcome === "counter" || res.outcome === "revised") {
        await call(p.db, "record_journey_needs", { _journey_id: j.id, _facts: { last_negotiation: { discountPct: res.discount_pct, requestedPct: res.requested_pct } }, _source_ref: msg.ref });
        return { outcome: "done", detail: res };
      }
      const answer = ctx.offer?.objectionAnswers.price;
      if (answer) {
        const r = await sendEmail(p, ctx, { subject: "Re: prisen", body: `Hej ${ctx.customer.name.split(" ")[0]}\n\n${answer}\n\nVenlig hilsen\n${ctx.companyName}`, purpose: "service", gateKey: `closer.price_answer.${msg.ref}`, title: "Svar på prisindvending", why: "Kunden ønsker lavere pris end tilladt" });
        return r.sent ? { outcome: "waiting", nextAction: null } : r.outcome;
      }
      return escalate(p, ctx, { kind: "escalation", action_name: "quote.create", title: `Kunden ønsker ${move.requestedDiscountPct} % rabat`,
        why: `Den tilladte grænse er nået (politik ${res.policy_cap ?? 0} %, bundpris ${res.floor_cap} %).`, amount: res.total, currency: "DKK",
        consequence_accept: "Giv en regel med højere rabat, så sender closeren et nyt tilbud.", consequence_reject: "Closeren holder prisen.",
        safe_alternative: "closer.quote_follow_up", dedupe_key: `discount:${j.id}:${move.requestedDiscountPct}` });
    }
    case "escalate":
      return escalate(p, ctx, { kind: move.factKey ? "missing_fact" : "escalation", title: move.title, why: move.why, fact_key: move.factKey,
        recipient: ctx.customer.email, dedupe_key: `closer:${j.id}:${msg.ref}` });
    default: return { outcome: "waiting", nextAction: null };
  }
}

function stateOf(ctx: JourneyContext, j: JourneyRow) {
  const needs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(j.needs ?? {})) needs[k] = (v as { value: unknown })?.value;
  return { stage: j.stage, needs, offer: ctx.offer, approvedOffers: ctx.approvedOffers, hasSentQuote: ["quote_sent", "negotiating"].includes(j.stage), proposedSlots: (needs.proposed_slots as string[]) ?? [] };
}

const bookingPropose: Handler = async (p, ctx) => {
  const from = p.now();
  const slots = await call<Array<{ starts_at: string }>>(p.db, "meeting_slots", { _company_id: ctx.j.company_id, _from: from.toISOString(), _to: new Date(from.getTime() + 14 * 86400_000).toISOString(), _limit: 3 });
  if (!slots?.length) {
    return escalate(p, ctx, { kind: "missing_fact", title: "Ingen ledige tider de næste 14 dage", why: "Kalenderen og arbejdstiderne giver ingen ledige tider.", fact_key: "booking.capacity", dedupe_key: `noslots:${ctx.j.id}` });
  }
  const iso = slots.map((s) => new Date(s.starts_at).toISOString());
  await call(p.db, "record_journey_needs", { _journey_id: ctx.j.id, _facts: { proposed_slots: iso }, _source_ref: "booking.propose" });
  const m = slotProposalMessage(iso, { contactName: ctx.customer.name, companyName: ctx.companyName, purpose: ctx.offer?.requiresMeeting ? "Besigtigelse" : "Møde", timeZone: ctx.timeZone });
  const r = await sendEmail(p, ctx, { ...m, purpose: "service", gateKey: `booking.propose.${iso[0]}`, title: `Foreslå tider til ${ctx.customer.name}`, why: "Kunden skal vælge en tid", extraInput: { slots: iso.join(",") } });
  return r.sent ? { outcome: "waiting", nextAction: null } : r.outcome;
};

const bookingFollowUp: Handler = async (p, ctx) => {
  if (!ctx.j.meeting_id) return { outcome: "waiting", nextAction: null };
  const m = await one(p.db.from("meetings").select("status,starts_at").eq("id", ctx.j.meeting_id).maybeSingle());
  if (!m || m.status !== "booked") return { outcome: "waiting", nextAction: null };
  // Only people know whether a meeting happened: ask, do not assume.
  return escalate(p, ctx, { kind: "missing_fact", title: `Blev mødet med ${ctx.customer.name} gennemført?`,
    why: "Marker mødet som gennemført eller udeblevet, så fortsætter salget.", data_basis: { meeting_id: ctx.j.meeting_id, starts_at: m.starts_at },
    dedupe_key: `meeting-outcome:${ctx.j.meeting_id}` });
};

const quoteCreate: Handler = async (p, ctx) => {
  if (!ctx.offer) return closerReply(p, ctx);
  const quantity = Number(needValue(ctx.j, "quantity") ?? 1) || 1;
  const input = { offer_id: ctx.offer.id, quantity, discount_pct: 0, customer_id: ctx.customer.id };
  const g = await gate(p, ctx.j, "quote.create", input, "Kundens behov er afdækket", { title: `Tilbud på ${ctx.offer.name} til ${ctx.customer.name}`, why: "Behov og ydelse er kendt", recipient: ctx.customer.email });
  if (!g.go) return gateOutcome(g, "quote.create");
  try {
    const res = await call(p.db, "ai_create_quote", { _company_id: ctx.j.company_id, _actor: ctx.actor, _offer_id: ctx.offer.id, _quantity: quantity, _discount_pct: 0, _customer_id: ctx.customer.id });
    await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: res });
    return { outcome: "done", detail: { quote_id: res.quote_id, total: res.total } };
  } catch (e) {
    await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: false, _result: null, _error: (e as Error).message });
    throw e;
  }
};

interface BoundQuote { id: string; status: string; title: string; total: number; currency: string | null; customer_id: string | null; lead_id: string | null }

/** The quote this journey is selling. Another quote for the same customer is not its business. */
async function journeyQuote(p: ConductorPorts, ctx: JourneyContext): Promise<BoundQuote | null> {
  if (!ctx.j.quote_id) return null;
  return await one<BoundQuote>(p.db.from("quotes").select("id,status,title,total,currency,customer_id,lead_id")
    .eq("id", ctx.j.quote_id).eq("company_id", ctx.j.company_id).maybeSingle());
}

/** A bound quote must be this journey's customer's. The database keeps it so; this is checked again before money moves. */
const isCustomersQuote = (q: BoundQuote, ctx: JourneyContext) => (q.customer_id ?? q.lead_id) === ctx.customer.id;

/**
 * The journey is bound to something it cannot act on, and it will not fix itself:
 * parked with the reason, and the owner asked once (the request is de-duplicated
 * per journey, reason and record, so every later tick finds the same one).
 */
async function bindingMismatch(p: ConductorPorts, ctx: JourneyContext, reason: string, ref: string | null,
  req: { title: string; why: string; data_basis?: Record<string, unknown> }): Promise<StepOutcome> {
  const out = await escalate(p, ctx, { kind: "escalation", ...req, data_basis: { ...(req.data_basis ?? {}), reason, ref },
    dedupe_key: `binding:${ctx.j.id}:${reason}:${ref ?? "none"}` });
  return { ...out, blockedReason: `binding_mismatch:${reason}`, detail: { ...out.detail, reason, ref } };
}

/**
 * The database re-checks the binding under lock when the side effect happens
 * (the quote may have moved since it was read): passed with every send, link
 * and invoice call, and its refusal is a binding mismatch, not a retry.
 */
const bindingArgs = (ctx: JourneyContext) => ({ _journey_id: ctx.j.id, _customer_id: ctx.customer.id });
const isBindingChanged = (e: unknown) => String((e as Error)?.message ?? "").includes("Journey binding changed");

const bindingChanged = (p: ConductorPorts, ctx: JourneyContext, ref: string, what: string) =>
  bindingMismatch(p, ctx, "binding_changed", ref, { title: `${what} til ${ctx.customer.name} er stoppet`,
    why: "Tilbuddet blev flyttet eller erstattet, mens salgsforløbet arbejdede. Intet er sendt eller faktureret. Tjek tilbuddet.",
    data_basis: { quote_id: ref } });

/** Why a bound quote cannot be sent or invoiced; null when it can. Statuses the journey's own events handle are not mismatches. */
function quoteProblem(q: BoundQuote | null, ctx: JourneyContext, wanted: string[]): string | null {
  if (!q) return "no_quote";
  if (!isCustomersQuote(q, ctx)) return "quote_other_customer";
  if (!wanted.includes(q.status)) return `quote_${q.status}`;
  return null;
}

const quoteSend: Handler = async (p, ctx) => {
  const bound = await journeyQuote(p, ctx);
  // Accepted, rejected or expired: that event already replanned the journey; this run is stale.
  if (bound && isCustomersQuote(bound, ctx) && ["accepted", "rejected", "expired"].includes(bound.status)) return { outcome: "waiting", nextAction: null };
  const problem = quoteProblem(bound, ctx, ["draft", "sent"]);
  if (problem) {
    return bindingMismatch(p, ctx, problem, bound?.id ?? null, { title: `Tilbuddet til ${ctx.customer.name} kan ikke sendes`,
      why: problem === "quote_other_customer"
        ? "Salgsforløbet er knyttet til et tilbud, der tilhører en anden kunde. Intet er sendt. Lav et nyt tilbud til kunden."
        : "Salgsforløbet har intet åbent tilbud at sende. Intet er sendt. Lav et nyt tilbud til kunden.",
      data_basis: { quote_id: bound?.id ?? null, quote_status: bound?.status ?? null } });
  }
  const q = bound as BoundQuote;
  const neg = needValue<{ discountPct: number; requestedPct: number }>(ctx.j, "last_negotiation");
  const compose = (link: string) => quoteMessage({ contactName: ctx.customer.name, companyName: ctx.companyName, title: q.title, total: Number(q.total),
    currency: q.currency ?? "DKK", link, revised: neg && ctx.j.stage === "negotiating" ? neg : undefined });
  const preview = compose("[accept-link]");
  let changed = false;
  const send = () => sendEmail(p, ctx, {
    ...preview, purpose: "service", gateKey: `quote.send.${q.id}`, title: `Send tilbud til ${ctx.customer.name}`, why: "Tilbuddet er klar",
    extraInput: { quote_id: q.id, total: q.total },
    // Only after the gate: mint a fresh acceptance link. The quote and the journey
    // move when journey_finish_action records the delivery, in one transaction.
    prepare: async () => {
      const token = p.randomToken();
      const hash = await p.sha256Hex(token);
      const current = await one(p.db.from("quotes").select("status").eq("id", q.id).maybeSingle());
      await call(p.db, current?.status === "draft" ? "ai_prepare_quote_delivery" : "ai_reissue_quote_link",
        { _company_id: ctx.j.company_id, _quote_id: q.id, _token_hash: hash, _actor: ctx.actor, ...bindingArgs(ctx) })
        .catch((e) => { changed = isBindingChanged(e); throw e; });
      return compose(`${p.appUrl.replace(/\/$/, "")}/da/q/${token}`).body;
    },
  });
  let r: SendResult;
  try {
    r = await send();
  } catch (e) {
    // No link was made, so nothing was mailed; the action is recorded as failed.
    if (changed) return bindingChanged(p, ctx, q.id, "Tilbuddet");
    throw e;
  }
  return r.sent ? { outcome: "done" } : r.outcome;
};

const quoteFollowUp: Handler = async (p, ctx) => {
  if (needValue(ctx.j, "quote_reminded") === ctx.j.quote_id) return { outcome: "waiting", nextAction: null };
  const r = await sendEmail(p, ctx, { subject: "Har du haft mulighed for at se tilbuddet?", purpose: "service",
    body: `Hej ${ctx.customer.name.split(" ")[0]}\n\nHar du haft mulighed for at kigge på tilbuddet? Du er velkommen til at skrive, hvis noget skal justeres.\n\nVenlig hilsen\n${ctx.companyName}`,
    gateKey: `quote.reminder.${ctx.j.quote_id}`, title: "Påmind om tilbud", why: "Ingen reaktion på tilbuddet" });
  if (!r.sent) return r.outcome;
  await call(p.db, "record_journey_needs", { _journey_id: ctx.j.id, _facts: { quote_reminded: ctx.j.quote_id }, _source_ref: "quote.reminder" });
  return { outcome: "waiting", nextAction: null };
};

const invoiceCreate: Handler = async (p, ctx) => {
  // Exactly the quote the customer accepted in this journey, never "the latest accepted".
  const bound = await journeyQuote(p, ctx);
  const problem = quoteProblem(bound, ctx, ["accepted"]);
  if (problem) {
    return bindingMismatch(p, ctx, problem, bound?.id ?? null, { title: `Faktura til ${ctx.customer.name} kan ikke laves`,
      why: problem === "quote_other_customer"
        ? "Salgsforløbet er knyttet til et tilbud, der tilhører en anden kunde. Ingen faktura er lavet. Tjek tilbuddet og fakturér manuelt."
        : "Salgsforløbet har intet accepteret tilbud at fakturere. Ingen faktura er lavet. Tjek tilbuddet og fakturér manuelt.",
      data_basis: { quote_id: bound?.id ?? null, quote_status: bound?.status ?? null } });
  }
  const q = bound as BoundQuote;
  const g = await gate(p, ctx.j, "invoice.create", { customer_id: ctx.customer.id, amount: Number(q.total), currency: q.currency ?? "DKK", quote_id: q.id },
    "Kunden har accepteret tilbuddet", { title: `Faktura til ${ctx.customer.name}`, why: "Accepteret tilbud", amount: q.total, currency: q.currency ?? "DKK", recipient: ctx.customer.email });
  if (!g.go) return gateOutcome(g, "invoice.create");
  let res;
  try {
    res = await call(p.db, "ai_invoice_from_quote", { _company_id: ctx.j.company_id, _quote_id: q.id, _actor: ctx.actor, ...bindingArgs(ctx) });
  } catch (e) {
    if (!isBindingChanged(e)) throw e;
    await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: false, _result: null, _error: (e as Error).message });
    return bindingChanged(p, ctx, q.id, "Fakturaen");
  }
  await call(p.db, "journey_finish_action", { _action_id: g.action_id, _ok: true, _result: res });
  return { outcome: "done", detail: res };
};

/** Replacement links are counted per invoice: a later invoice starts from zero. */
function paymentLinkRenewals(j: JourneyRow, invoiceId: string): number {
  const v = needValue<{ invoice: string; count: number }>(j, "payment_link_renewals");
  return v?.invoice === invoiceId ? Number(v.count) || 0 : 0;
}

/**
 * A link staff opened in the app replaces the engine's, which then reads as
 * expired at Stripe. While theirs can still be paid, the engine must not make
 * another one: that would close the link they just handed to the customer.
 */
async function staffLinkOpen(p: ConductorPorts, ctx: JourneyContext, invoiceId: string): Promise<boolean> {
  const row = await one(p.db.from("invoice_checkouts").select("origin,state,expires_at").eq("company_id", ctx.j.company_id)
    .eq("invoice_id", invoiceId).neq("state", "closed").maybeSingle());
  return row?.origin === "app" && row.state !== "closing" && new Date(row.expires_at) > p.now();
}

const checkPaymentTomorrow = (p: ConductorPorts): StepOutcome =>
  ({ outcome: "waiting", nextAction: "payment.reconcile", nextAt: new Date(p.now().getTime() + 86400_000).toISOString() });

const paymentRequest: Handler = async (p, ctx) => {
  if (!ctx.j.invoice_id) return { outcome: "waiting", nextAction: null };
  const inv = await one(p.db.from("invoices").select("id,amount,status,currency").eq("id", ctx.j.invoice_id).eq("company_id", ctx.j.company_id).maybeSingle());
  if (!inv) return { outcome: "waiting", nextAction: null };
  // Ask for what is still owed; a part may already have been paid.
  const due = Number(await call(p.db, "invoice_outstanding", { _invoice_id: inv.id }));
  if (!(due > 0)) return { outcome: "waiting", nextAction: null };
  const attempts = await many(p.db.from("payments").select("id").eq("invoice_id", inv.id).eq("company_id", ctx.j.company_id));
  const compose = (url: string) => paymentMessage({ contactName: ctx.customer.name, companyName: ctx.companyName, amount: due, currency: inv.currency ?? "DKK", url });
  let ref = "";
  // Each replacement for an expired link is its own mail, not a replay of the first.
  const renewals = paymentLinkRenewals(ctx.j, inv.id);
  if (renewals && await staffLinkOpen(p, ctx, inv.id)) return checkPaymentTomorrow(p);
  const r = await sendEmail(p, ctx, {
    ...compose("[payment-link]"), purpose: "service", gateKey: `payment.request.${inv.id}${renewals ? `.${renewals}` : ""}`, title: `Send betalingslink til ${ctx.customer.name}`,
    why: "Faktura er oprettet", extraInput: { invoice_id: inv.id, amount: due },
    prepare: async () => {
      // The provider de-duplicates on the key: a retry returns the same link, a changed balance a new one.
      const link = await p.payments.createLink({ companyId: ctx.j.company_id, invoiceId: inv.id, amount: due, currency: inv.currency ?? "DKK", idempotencyKey: `invoice:${inv.id}:${Math.round(due * 100)}:${attempts.length}` });
      ref = link.ref;
      await call(p.db, "record_journey_needs", { _journey_id: ctx.j.id, _facts: { payment_ref: link.ref, payment_provider: p.payments.name, payment_amount: due, payment_invoice_id: inv.id }, _source_ref: `invoice:${inv.id}` });
      return compose(link.url).body;
    },
  });
  if (!r.sent) return r.outcome;
  await call(p.db, "mark_invoice_payment_requested", { _company_id: ctx.j.company_id, _invoice_id: inv.id, _provider: p.payments.name, _provider_ref: ref || "reconciled" });
  // The journey is already in payment_pending on a renewal, so plan the next check here.
  return renewals ? checkPaymentTomorrow(p) : { outcome: "done" };
};

/** How many replacement links are sent before the owner is asked instead. */
export const MAX_PAYMENT_LINK_RENEWALS = 2;

const paymentReconcile: Handler = async (p, ctx) => {
  const ref = needValue<string>(ctx.j, "payment_ref");
  if (!ref || !ctx.j.invoice_id) return { outcome: "waiting", nextAction: null };
  const inv = await one(p.db.from("invoices").select("id,amount,currency").eq("id", ctx.j.invoice_id).eq("company_id", ctx.j.company_id).maybeSingle());
  if (!inv) return { outcome: "waiting", nextAction: null };
  // A link is only ever reconciled against the invoice it was made for. A reference
  // without that record (written before links named their invoice) cannot be verified:
  // it is recorded for the owner and nothing is registered or advanced.
  const linkedInvoice = needValue<string>(ctx.j, "payment_invoice_id");
  if (linkedInvoice !== inv.id) {
    if (linkedInvoice) {
      // Made for another invoice: never registered against this one.
      return bindingMismatch(p, ctx, "payment_ref_other_invoice", inv.id, { title: "Betalingslinket hører til en anden faktura",
        why: "Det seneste betalingslink i salgsforløbet blev lavet til en anden faktura, så en betaling på det bliver ikke bogført på denne. Tjek betalingen og registrér den manuelt.",
        data_basis: { invoice_id: inv.id, payment_ref: ref, payment_invoice_id: linkedInvoice } });
    }
    return escalate(p, ctx, { kind: "escalation", title: "Betalingslinket kan ikke knyttes til fakturaen",
      why: "Et ældre betalingslink er ikke registreret til en bestemt faktura, så en betaling på det bliver ikke bogført automatisk. Tjek betalingen og registrér den manuelt.",
      data_basis: { invoice_id: inv.id, payment_ref: ref, unverified: true }, dedupe_key: `payment-unverified:${inv.id}` });
  }
  // The signed webhook may already have registered this session.
  const registered = await one(p.db.from("payments").select("id").eq("company_id", ctx.j.company_id).eq("idempotency_key", ref).maybeSingle());
  // The ref is "account:session"; its link is released once the money is booked.
  const settleLink = () => call(p.db, "settle_invoice_checkout", { _session_id: ref.slice(ref.indexOf(":") + 1) });
  if (registered) { await settleLink(); return { outcome: "done" }; }
  const requested = Number(needValue(ctx.j, "payment_amount") ?? inv.amount);
  const status = await p.payments.status(ref, { amount: requested, currency: inv.currency ?? "DKK" });
  if (status === "pending") return checkPaymentTomorrow(p);
  if (status === "mismatch") {
    return escalate(p, ctx, { kind: "escalation", title: "Betalingen passer ikke til fakturaen", why: "Stripe melder betaling, men beløb eller valuta afviger fra fakturaen. Den er ikke registreret.",
      data_basis: { invoice_id: inv.id, payment_ref: ref }, dedupe_key: `payment-mismatch:${inv.id}` });
  }
  if (status === "paid") {
    if (requested > Number(await call(p.db, "invoice_outstanding", { _invoice_id: inv.id }))) {
      return escalate(p, ctx, { kind: "escalation", title: "Kunden har betalt for meget", why: "Stripe har modtaget et beløb, der er større end fakturaens restsaldo. Betalingen er ikke registreret; tjek den og refundér forskellen.",
        data_basis: { invoice_id: inv.id, payment_ref: ref }, dedupe_key: `payment-overpaid:${inv.id}` });
    }
    await call(p.db, "register_invoice_payment_service", { p_company_id: ctx.j.company_id, p_invoice_id: inv.id, p_amount: requested, p_payment_method: p.payments.name, p_paid_at: p.now().toISOString(), p_idempotency_key: ref, p_external_reference: ref });
    await settleLink();
  } else if (status === "expired") {
    if (await staffLinkOpen(p, ctx, inv.id)) return checkPaymentTomorrow(p);
    const renewals = paymentLinkRenewals(ctx.j, inv.id);
    if (renewals >= MAX_PAYMENT_LINK_RENEWALS) {
      return escalate(p, ctx, { kind: "escalation", title: "Betalingslinket er udløbet uden betaling",
        why: `Kunden har fået ${renewals + 1} betalingslinks, som alle er udløbet. Følg op med kunden.`,
        data_basis: { invoice_id: inv.id, payment_ref: ref }, dedupe_key: `payment-expired:${inv.id}` });
    }
    await call(p.db, "record_journey_needs", { _journey_id: ctx.j.id, _facts: { payment_link_renewals: { invoice: inv.id, count: renewals + 1 } }, _source_ref: `invoice:${inv.id}` });
    return { outcome: "done", nextAction: "payment.request" };
  } else {
    await call(p.db, "record_invoice_payment_failure", { _company_id: ctx.j.company_id, _invoice_id: inv.id, _reason: "provider reported failure" });
  }
  return { outcome: "done" };
};

const learningRecord: Handler = async (p, ctx) => {
  const inv = ctx.j.invoice_id ? await one(p.db.from("invoices").select("amount").eq("id", ctx.j.invoice_id).maybeSingle()) : null;
  await missionProgress(p, ctx, "paid_revenue", Number(inv?.amount ?? 0), `journey-paid:${ctx.j.id}`);
  return { outcome: "done", nextAction: null };
};

export const HANDLERS: Record<string, Handler> = {
  // Qualification belongs to the mission's research step; the journey waits visibly instead of guessing.
  "research.qualify": async () => ({ outcome: "blocked", blockedReason: "needs_qualification" }),
  "outreach.plan": outreachPlan,
  "outreach.send": outreachSend,
  "outreach.follow_up": outreachFollowUp,
  "closer.reply": closerReply,
  "booking.propose": bookingPropose,
  "booking.follow_up": bookingFollowUp,
  "quote.create": quoteCreate,
  "quote.send": quoteSend,
  "closer.quote_follow_up": quoteFollowUp,
  "invoice.create": invoiceCreate,
  "payment.request": paymentRequest,
  "payment.reconcile": paymentReconcile,
  "learning.record": learningRecord,
};

/** Backoff with jitter: 30 s, 1 min, 2 min … capped at 30 min. */
export function backoffSeconds(attempt: number, random = Math.random): number {
  const base = Math.min(1800, 30 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + random() * 0.4));
}

/** Runs the planned action and returns its outcome; does not record it. */
export async function executeClaimedJourney(p: ConductorPorts, run: ClaimedRun): Promise<StepOutcome> {
  const action = run.journey.next_action ?? "";
  const handler = HANDLERS[action];
  if (!handler) return { outcome: "blocked", blockedReason: `unknown_action:${action}`, errorClass: "regression" };
  try {
    return await handler(p, await loadContext(p, run.journey));
  } catch (e) {
    const err = e instanceof StepError ? e : new StepError((e as Error).message ?? String(e), "unknown");
    return err.retryable
      ? { outcome: "retry", errorClass: err.errorClass, retrySeconds: backoffSeconds(run.journey.attempts), detail: { error: err.message.slice(0, 500) } }
      : { outcome: "blocked", errorClass: err.errorClass, blockedReason: `error:${err.errorClass}`, detail: { error: err.message.slice(0, 500) } };
  }
}

/** Releases the lease and plans what comes next. */
export async function recordRunOutcome(p: ConductorPorts, run: ClaimedRun, result: StepOutcome): Promise<void> {
  await call(p.db, "complete_journey_run", {
    _run_id: run.run_id, _worker: p.worker, _outcome: result.outcome, _detail: result.detail ?? {}, _error_class: result.errorClass ?? null,
    _retry_seconds: result.retrySeconds ?? null, _next_action: result.nextAction ?? null, _next_at: result.nextAt ?? null, _blocked_reason: result.blockedReason ?? null,
  });
}

export async function runClaimedJourney(p: ConductorPorts, run: ClaimedRun): Promise<StepOutcome> {
  const result = await executeClaimedJourney(p, run);
  await recordRunOutcome(p, run, result);
  return result;
}

export async function claimDueJourneys(p: ConductorPorts, limit = 20, perTenant = 5, leaseSeconds = 120): Promise<ClaimedRun[]> {
  return (await call<ClaimedRun[]>(p.db, "claim_due_journeys", { _worker: p.worker, _limit: limit, _per_tenant: perTenant, _lease_seconds: leaseSeconds })) ?? [];
}
