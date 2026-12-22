// Outreach rules shared by every sender. The database (check_outreach)
// decides whether a contact is lawful; this module parses that answer
// strictly and classifies replies so a "stop" is honoured at once.

export interface OutreachCheck {
  allowed: boolean;
  reason: string;
  basis: string | null;
  requiresOptOut: boolean;
  alternatives: string[];
}

/** Anything malformed is a refusal. */
export function parseOutreachCheck(raw: unknown): OutreachCheck {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw as Record<string, unknown> : {};
  const allowed = r.allowed === true && typeof r.reason === "string";
  return {
    allowed,
    reason: typeof r.reason === "string" ? r.reason : "check_failed",
    basis: typeof r.basis === "string" ? r.basis : null,
    requiresOptOut: allowed ? r.requires_opt_out !== false : false,
    alternatives: Array.isArray(r.alternatives) ? r.alternatives.filter((x): x is string => typeof x === "string") : [],
  };
}

const REFUSALS: Record<string, string> = {
  no_marketing_consent: "Modtageren har ikke givet samtykke til markedsføring på email. Det kræver markedsføringslovens § 10, også over for virksomheder.",
  no_contact_basis: "Der er intet grundlag for at kontakte modtageren: ingen henvendelse fra personen og intet samtykke.",
  suppressed_unsubscribe: "Modtageren har frabedt sig henvendelser.",
  suppressed_hard_bounce: "Adressen afviser mails.",
  suppressed_complaint: "Modtageren har klaget over tidligere mails.",
  suppressed_manual: "Adressen er blokeret af virksomheden.",
  suppressed_invalid: "Adressen er ugyldig.",
  advertising_protected: "Virksomheden er reklamebeskyttet i CVR.",
  check_failed: "Kontrollen af kontaktgrundlaget kunne ikke gennemføres, så intet blev sendt.",
};
const ALTERNATIVES: Record<string, string> = {
  phone_call_to_business: "et telefonopkald til virksomheden",
  letter: "et brev",
  inbound_content: "indhold, der får dem til selv at henvende sig",
  public_tender_reply: "et svar på et offentligt udbud",
  reply_publicly: "et offentligt svar",
};

export function outreachRefusal(c: OutreachCheck): string {
  const base = REFUSALS[c.reason] ?? REFUSALS.check_failed;
  const alts = c.alternatives.map((a) => ALTERNATIVES[a]).filter(Boolean);
  return alts.length ? `${base} Lovlige alternativer: ${alts.join(", ")}.` : base;
}

export const OPT_OUT_LINE = "Ønsker du ikke at modtage flere mails fra os, så svar blot STOP.";

export function withOptOut(body: string): string {
  return body.includes(OPT_OUT_LINE) ? body : `${body.trimEnd()}\n\n${OPT_OUT_LINE}`;
}

export type ReplyIntent = "unsubscribe" | "auto_reply" | "meeting" | "interested" | "objection" | "not_interested" | "question" | "unclear";

export interface ReplyClassification {
  intent: ReplyIntent;
  /** A rule matched; no model was needed. Unsubscribe is always rule-based. */
  certain: boolean;
  matched: string | null;
}

// Only the newest part of the reply counts; the quoted thread below can
// contain our own words.
export function newestPart(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;
    if (/^\s*(Den|On)\s.*\b(skrev|wrote)\b.*:\s*$/i.test(line)) break;
    if (/^-{2,}\s*(Original|Oprindelig)/i.test(line)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}

const RULES: Array<[ReplyIntent, RegExp]> = [
  ["unsubscribe", /^\s*stop\s*[.!]?\s*$|\b(afmeld|frameld|unsubscribe|fjern mig|slet mig|ikke kontakte mig|stop med at skrive|ønsker ikke flere)\b/i],
  ["auto_reply", /\b(out of office|automatisk svar|autosvar|fraværende|på ferie indtil|er ikke på kontoret)\b/i],
  ["not_interested", /\b(ikke interesseret|nej tak|not interested|ingen interesse)\b/i],
  ["meeting", /\b(møde|mødes|ring til mig|ringe|kalender|tid på|book|tirsdag|onsdag|torsdag|fredag|mandag)\b/i],
  ["objection", /\b(for dyrt|for høj pris|har allerede|bruger allerede|ikke budget|ikke nu|senere|næste år)\b/i],
  ["interested", /\b(interesseret|lyder godt|send gerne|vil gerne|fortæl mere|tilbud)\b/i],
  ["question", /\?\s*$/m],
];

export function classifyReply(text: string): ReplyClassification {
  const part = newestPart(text);
  for (const [intent, re] of RULES) {
    const m = part.match(re);
    if (m) return { intent, certain: intent === "unsubscribe" || intent === "auto_reply", matched: m[0].trim() };
  }
  return { intent: "unclear", certain: false, matched: null };
}

/** The next step for each intent. Unsubscribe always wins and needs no approval. */
export function nextStepForReply(intent: ReplyIntent): "withdraw_and_stop" | "ignore" | "propose_meeting" | "hand_to_closer" | "answer_objection" | "close_lost" | "answer_question" | "ask_owner" {
  switch (intent) {
    case "unsubscribe": return "withdraw_and_stop";
    case "auto_reply": return "ignore";
    case "meeting": return "propose_meeting";
    case "interested": return "hand_to_closer";
    case "objection": return "answer_objection";
    case "not_interested": return "close_lost";
    case "question": return "answer_question";
    default: return "ask_owner";
  }
}
