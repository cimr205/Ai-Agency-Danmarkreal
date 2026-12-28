// AI Closer: the deterministic part of the sales dialogue. It reads the
// customer's newest message, records facts the customer actually wrote,
// and chooses the next move from the journey's state and the owner's rules.
// Amounts only ever come from server-computed quotes; objection answers only
// from the owner's approved text. A model may rephrase a message but never
// decides a move, a price or a discount. No URL imports: used by Deno edge
// functions and by the Node/Mastra worker alike.
import { classifyReply, newestPart, OPT_OUT_LINE } from "../outreach.ts";

export type CustomerIntent =
  | "opt_out" | "auto_reply" | "reject" | "accept" | "price_objection" | "timing_objection"
  | "competitor_objection" | "trust_objection" | "meeting" | "slot_choice" | "interested" | "question" | "unclear";

export interface ClassifiedMessage {
  intent: CustomerIntent;
  certain: boolean;
  requestedDiscountPct: number | null;
  slotChoice: number | null;
  laterDate: string | null;
}

const MONTHS = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];

export function classifyCustomerMessage(text: string, now = new Date()): ClassifiedMessage {
  const part = newestPart(text).toLowerCase();
  const base = classifyReply(text);
  const out: ClassifiedMessage = { intent: "unclear", certain: false, requestedDiscountPct: null, slotChoice: null, laterDate: null };
  if (base.intent === "unsubscribe") return { ...out, intent: "opt_out", certain: true };
  if (base.intent === "auto_reply") return { ...out, intent: "auto_reply", certain: true };
  if (/\b(vi accepterer|jeg accepterer|accepterer tilbuddet|lad os køre|det gør vi|vi slår til|ja tak til tilbuddet|deal)\b/.test(part)) {
    return { ...out, intent: "accept", certain: true };
  }
  const pct = part.match(/(\d{1,2})\s*(%|procent)/);
  if (/\b(for dyrt|for høj|billigere|rabat|kan i gå ned|pris(en)? er høj|bedre pris)\b/.test(part) || pct) {
    return { ...out, intent: "price_objection", certain: true, requestedDiscountPct: pct ? Math.min(100, Number(pct[1])) : null };
  }
  const choice = part.match(/\b(?:nr\.?|nummer|mulighed|tid)\s*([1-3])\b|^\s*([1-3])\s*[.!]?\s*$/m);
  if (choice) return { ...out, intent: "slot_choice", certain: true, slotChoice: Number(choice[1] ?? choice[2]) };
  if (base.intent === "not_interested") return { ...out, intent: "reject", certain: true };
  if (/\b(andet tilbud|anden leverandør|konkurrent|billigere et andet sted)\b/.test(part)) return { ...out, intent: "competitor_objection", certain: true };
  if (/\b(anmeldelser|referencer|kan i dokumentere|garanti|forsikring)\b/.test(part)) return { ...out, intent: "trust_objection", certain: true };
  if (/\b(ikke nu|senere|næste år|om \d+ (uger|måneder)|efter (nytår|sommer))\b/.test(part)) {
    return { ...out, intent: "timing_objection", certain: true, laterDate: laterDateFrom(part, now) };
  }
  if (base.intent === "meeting") return { ...out, intent: "meeting", certain: true };
  if (base.intent === "interested") return { ...out, intent: "interested", certain: true };
  if (base.intent === "question") return { ...out, intent: "question", certain: false };
  return out;
}

function laterDateFrom(part: string, now: Date): string {
  const d = new Date(now);
  const m = part.match(/om (\d+) (uger|måneder)/);
  if (m) d.setDate(d.getDate() + Number(m[1]) * (m[2] === "uger" ? 7 : 30));
  else if (/næste år|efter nytår/.test(part)) { d.setFullYear(d.getFullYear() + 1, 0, 10); }
  else d.setDate(d.getDate() + 14);
  return d.toISOString();
}

/** Facts the customer wrote. Nothing is inferred beyond the literal text. */
export function extractNeeds(text: string): Record<string, string> {
  const part = newestPart(text);
  const lower = part.toLowerCase();
  const needs: Record<string, string> = {};
  const zip = part.match(/\b([1-9]\d{3})\s+([A-ZÆØÅ][a-zæøå]+)/);
  const town = part.match(/\b(?:i|ligger i|bor i|kommune)\s+([A-ZÆØÅ][a-zæøå]+(?:\s[A-ZÆØÅ][a-zæøå]+)?)/);
  if (zip) needs.location = `${zip[1]} ${zip[2]}`;
  else if (town) needs.location = town[1];
  const month = MONTHS.find((mo) => new RegExp(`\\b${mo}\\b`).test(lower));
  const week = lower.match(/\buge\s*(\d{1,2})\b/);
  if (month) needs.timing = month;
  else if (week) needs.timing = `uge ${week[1]}`;
  else if (/\b(hurtigst muligt|snarest|asap|med det samme)\b/.test(lower)) needs.timing = "hurtigst muligt";
  const area = lower.match(/(\d{1,4})\s*(m2|m²|kvm|kvadratmeter)/);
  if (area) needs.size_m2 = area[1];
  const qty = lower.match(/\b(\d{1,3})\s*(stk|styk|vinduer|døre|rum)\b/);
  if (qty) needs.quantity = qty[1];
  const budget = lower.match(/budget\D{0,12}(\d[\d.]{2,})/);
  if (budget) needs.budget = budget[1].replace(/\./g, "");
  return needs;
}

export interface OfferRules {
  id: string;
  name: string;
  requiredNeeds: string[];
  requiresMeeting: boolean;
  objectionAnswers: Record<string, string>;
}

export interface CloserState {
  stage: string;
  needs: Record<string, unknown>;
  offer: OfferRules | null;
  approvedOffers: Array<{ id: string; name: string }>;
  hasSentQuote: boolean;
  proposedSlots: string[];
}

export type CloserMove =
  | { move: "stop" }
  | { move: "ignore" }
  | { move: "close_lost"; reply: string }
  | { move: "choose_offer"; offerId: string }
  | { move: "ask_offer"; reply: string }
  | { move: "ask_needs"; missing: string[]; reply: string }
  | { move: "needs_complete" }
  | { move: "book_slot"; slotIndex: number }
  | { move: "propose_meeting" }
  | { move: "negotiate"; requestedDiscountPct: number }
  | { move: "answer_objection"; kind: "price" | "timing" | "competitor" | "trust"; reply: string; followUpAt?: string }
  | { move: "point_to_acceptance"; reply: string }
  | { move: "escalate"; title: string; why: string; factKey?: string };

const NEED_QUESTIONS: Record<string, string> = {
  location: "Hvor ligger opgaven (postnummer og by)?",
  timing: "Hvornår vil du gerne i gang?",
  size_m2: "Hvor mange kvadratmeter drejer det sig om?",
  quantity: "Hvor mange enheder drejer det sig om?",
  budget: "Har du en ramme for budgettet?",
};

export function questionFor(need: string): string {
  return NEED_QUESTIONS[need] ?? `Kan du fortælle lidt mere om ${need.replace(/_/g, " ")}?`;
}

function pickOffer(text: string, offers: Array<{ id: string; name: string }>): string | null {
  if (offers.length === 1) return offers[0].id;
  const lower = text.toLowerCase();
  const hits = offers.filter((o) => lower.includes(o.name.toLowerCase()));
  return hits.length === 1 ? hits[0].id : null;
}

export function decideCloserMove(state: CloserState, message: string, classified: ClassifiedMessage): CloserMove {
  switch (classified.intent) {
    case "opt_out": return { move: "stop" };
    case "auto_reply": return { move: "ignore" };
    case "reject":
      return { move: "close_lost", reply: "Tak for dit svar – det respekterer vi. Du er altid velkommen til at skrive, hvis det bliver aktuelt." };
    case "accept":
      if (state.hasSentQuote) {
        return { move: "point_to_acceptance", reply: "Hvor dejligt! Du bekræfter tilbuddet ved at trykke på linket i tilbudsmailen – så går vi i gang med det samme." };
      }
      break;
    case "price_objection":
      if (state.hasSentQuote) return { move: "negotiate", requestedDiscountPct: classified.requestedDiscountPct ?? 5 };
      break;
    case "slot_choice":
      if (state.proposedSlots.length >= (classified.slotChoice ?? 99)) return { move: "book_slot", slotIndex: (classified.slotChoice ?? 1) - 1 };
      break;
    case "timing_objection": {
      const answer = state.offer?.objectionAnswers.timing
        ?? "Det er helt i orden. Jeg vender tilbage nærmere tidspunktet, så du ikke skal tænke på det.";
      return { move: "answer_objection", kind: "timing", reply: answer, followUpAt: classified.laterDate ?? undefined };
    }
    case "competitor_objection":
    case "trust_objection": {
      const kind = classified.intent === "competitor_objection" ? "competitor" : "trust";
      const approved = state.offer?.objectionAnswers[kind];
      if (approved) return { move: "answer_objection", kind, reply: approved };
      return { move: "escalate", title: kind === "trust" ? "Kunden spørger efter dokumentation" : "Kunden sammenligner med en konkurrent",
        why: `Der er ikke et godkendt svar på denne indvending. Kundens besked: "${newestPart(message).slice(0, 300)}"`,
        factKey: `objection.${kind}` };
    }
    case "meeting":
      if (state.offer?.requiresMeeting || state.stage === "needs_known") return { move: "propose_meeting" };
      break;
  }

  // Facts first: which offer, then the needs it requires.
  if (!state.offer) {
    const offerId = pickOffer(message, state.approvedOffers);
    if (offerId) return { move: "choose_offer", offerId };
    if (state.approvedOffers.length === 0) {
      return { move: "escalate", title: "Ingen godkendte ydelser at tilbyde", why: "Closeren kan ikke svare uden en godkendt ydelse med pris.", factKey: "offers.approved" };
    }
    return { move: "ask_offer", reply: `Tak for din henvendelse! Hvilken af vores ydelser drejer det sig om: ${state.approvedOffers.map((o) => o.name).join(", ")}?` };
  }
  const missing = state.offer.requiredNeeds.filter((n) => !(n in state.needs));
  if (missing.length) {
    const asks = missing.slice(0, 2).map(questionFor);
    return { move: "ask_needs", missing, reply: `Tak for din henvendelse om ${state.offer.name.toLowerCase()}. ${asks.join(" ")}` };
  }
  // A message that names the service or gives needs is answered by moving on;
  // only a question that adds nothing we can act on goes to the owner.
  const informative = Object.keys(extractNeeds(message)).length > 0;
  if ((classified.intent === "question" || classified.intent === "unclear") && !informative) {
    return { move: "escalate", title: "Kunden har et spørgsmål, jeg ikke kan besvare sikkert",
      why: `Kundens besked: "${newestPart(message).slice(0, 300)}"` };
  }
  // Everything is known: the next step is the meeting or the quote, never silence.
  if (state.offer.requiresMeeting && !["meeting_booked", "opportunity", "quote_draft", "quote_sent", "negotiating"].includes(state.stage)) {
    return { move: "propose_meeting" };
  }
  return { move: "needs_complete" };
}

// ── messages ────────────────────────────────────────────────────────────
export interface Playbook { opener?: string; cta?: string; tone?: string }

export function firstOutreachMessage(p: Playbook, ctx: { contactName: string; companyName: string; offerName: string | null; signal: string | null }) {
  const name = ctx.contactName.split(" ")[0] || "der";
  const greeting = p.tone === "formal" ? `Kære ${ctx.contactName}` : `Hej ${name}`;
  const what = ctx.offerName ? ctx.offerName.toLowerCase() : "vores ydelser";
  const opener = p.opener === "value"
    ? `Vi hjælper virksomheder som jeres med ${what}, så det bliver gjort rigtigt første gang.`
    : p.opener === "local"
      ? `Vi arbejder i jeres område og laver ${what} for virksomheder tæt på jer.`
      : `Er ${what} noget, I overvejer i den kommende tid?`;
  const signal = ctx.signal ? ` Jeg så: ${ctx.signal}.` : "";
  const cta = p.cta === "quote" ? "Skal jeg sende et uforpligtende tilbud?"
    : p.cta === "call" ? "Må jeg ringe dig op i 10 minutter i denne uge?"
    : "Har du lyst til et kort møde, hvor vi ser på det sammen?";
  return {
    subject: ctx.offerName ? `${ctx.offerName} – ${ctx.companyName}` : `Henvendelse fra ${ctx.companyName}`,
    body: `${greeting}\n\n${opener}${signal}\n\n${cta}\n\nVenlig hilsen\n${ctx.companyName}`,
  };
}

export function followUpMessage(p: Playbook, ctx: { contactName: string; companyName: string }) {
  const name = ctx.contactName.split(" ")[0] || "der";
  return {
    subject: `Opfølgning fra ${ctx.companyName}`,
    body: `Hej ${name}\n\nJeg følger lige op på min tidligere mail. ${p.cta === "call" ? "Passer det med et kort opkald?" : "Er det relevant for jer?"}\n\nVenlig hilsen\n${ctx.companyName}`,
  };
}

export function formatSlot(iso: string, timeZone = "Europe/Copenhagen"): string {
  return new Intl.DateTimeFormat("da-DK", { timeZone, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function slotProposalMessage(slots: string[], ctx: { contactName: string; companyName: string; purpose: string; timeZone?: string }) {
  const name = ctx.contactName.split(" ")[0] || "der";
  const lines = slots.map((s, i) => `${i + 1}. ${formatSlot(s, ctx.timeZone)}`).join("\n");
  return {
    subject: `Forslag til tid – ${ctx.purpose}`,
    body: `Hej ${name}\n\nJeg kan tilbyde disse tider til ${ctx.purpose.toLowerCase()}:\n${lines}\n\nSvar blot med nummeret på den tid, der passer dig.\n\nVenlig hilsen\n${ctx.companyName}`,
  };
}

export function bookingConfirmation(slotIso: string, ctx: { contactName: string; companyName: string; purpose: string; location?: string | null; timeZone?: string }) {
  const name = ctx.contactName.split(" ")[0] || "der";
  return {
    subject: `Bekræftet: ${ctx.purpose} ${formatSlot(slotIso, ctx.timeZone)}`,
    body: `Hej ${name}\n\nTak – ${ctx.purpose.toLowerCase()} er booket ${formatSlot(slotIso, ctx.timeZone)}${ctx.location ? `, ${ctx.location}` : ""}.\nSkal tiden flyttes, så svar blot på denne mail.\n\nVenlig hilsen\n${ctx.companyName}`,
  };
}

export function formatAmount(amount: number, currency = "DKK"): string {
  return new Intl.NumberFormat("da-DK", { style: "currency", currency }).format(amount);
}

export function quoteMessage(ctx: { contactName: string; companyName: string; title: string; total: number; currency: string; link: string; revised?: { discountPct: number; requestedPct: number } }) {
  const name = ctx.contactName.split(" ")[0] || "der";
  const intro = ctx.revised
    ? (ctx.revised.discountPct < ctx.revised.requestedPct
      ? `Jeg har set på prisen igen. ${ctx.revised.discountPct} % er det bedste, vi kan gøre, og det har jeg lagt ind i et nyt tilbud.`
      : `Jeg har lagt de ${ctx.revised.discountPct} % ind i et nyt tilbud.`)
    : "Tak for snakken. Her er vores tilbud.";
  return {
    subject: `Tilbud: ${ctx.title}`,
    body: `Hej ${name}\n\n${intro}\n\n${ctx.title}: ${formatAmount(ctx.total, ctx.currency)} inkl. moms.\n\nSe og accepter tilbuddet her:\n${ctx.link}\n\nVenlig hilsen\n${ctx.companyName}`,
  };
}

export function paymentMessage(ctx: { contactName: string; companyName: string; amount: number; currency: string; url: string }) {
  const name = ctx.contactName.split(" ")[0] || "der";
  return {
    subject: `Faktura fra ${ctx.companyName}`,
    body: `Hej ${name}\n\nTak for ordren. Fakturaen på ${formatAmount(ctx.amount, ctx.currency)} kan betales her:\n${ctx.url}\n\nVenlig hilsen\n${ctx.companyName}`,
  };
}

/** Marketing needs the opt-out line; replies to the customer's own inquiry do not. */
export function withOptOutIf(body: string, required: boolean): string {
  return required && !body.includes(OPT_OUT_LINE) ? `${body}\n\n${OPT_OUT_LINE}` : body;
}
