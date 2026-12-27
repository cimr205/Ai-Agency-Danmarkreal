// Every fixed sentence the voice agent can say, in the agent's language, plus
// the mandatory AI disclosure. Pure module: no Deno or network imports, so the
// same code runs in the edge functions and in Vitest.

export type VoiceLang = "da" | "en" | "de";
export type CallDirection = "inbound" | "outbound";

export function voiceLang(code?: string | null): VoiceLang {
  return code === "en" || code === "de" ? code : "da";
}

const SPEECH: Record<VoiceLang, { lang: string; voice: string }> = {
  da: { lang: "da-DK", voice: "Polly.Naja" },
  en: { lang: "en-US", voice: "Polly.Joanna" },
  de: { lang: "de-DE", voice: "Polly.Marlene" },
};

/** Twilio language and voice for an agent language. */
export function speechFor(lang: VoiceLang) {
  return SPEECH[lang];
}

export interface VoicePhrases {
  disclosure: string;
  defaultGreetingOutbound: string;
  stillThere: string;
  goodbye: string;
  noInputGoodbye: string;
  repeat: string;
  maxDuration: string;
  aiNotConfigured: string;
  technicalError: string;
  takeMessage: string;
  messageNoted: string;
  transferring: string;
  transferFailed: string;
  cannotConfirmInbound: string;
  cannotConfirmOutbound: string;
  taskUnknownCaller: string;
  taskCaller: string;
  taskNeed: string;
  taskCallback: string;
  taskNoNumber: string;
}

export const VOICE_PHRASES: Record<VoiceLang, VoicePhrases> = {
  da: {
    disclosure: "Du taler med en AI-assistent, ikke et menneske.",
    defaultGreetingOutbound: "Hej. Har du et øjeblik?",
    stillThere: "Er du der stadig?",
    goodbye: "Tak for snakken. Farvel.",
    noInputGoodbye: "Jeg kunne ikke høre dig. Farvel.",
    repeat: "Undskyld, det fik jeg ikke fat i. Vil du gentage det?",
    maxDuration: "Vi er nødt til at slutte her. Tak for opkaldet. Farvel.",
    aiNotConfigured: "Jeg kan desværre ikke hjælpe lige nu. Farvel.",
    technicalError: "Beklager, der skete en teknisk fejl. Farvel.",
    takeMessage: "Jeg kan desværre ikke svare på det lige nu. Sig dit navn, dit telefonnummer, og hvad det drejer sig om, så giver jeg beskeden videre.",
    messageNoted: "Tak. Jeg giver beskeden videre. Farvel.",
    transferring: "Et øjeblik, jeg stiller dig om til en medarbejder.",
    transferFailed: "Der er desværre ingen, der kan tage telefonen lige nu. Sig dit navn, dit telefonnummer, og hvad det drejer sig om, så giver jeg beskeden videre.",
    cannotConfirmInbound: "Det kan jeg ikke bekræfte. Hvis du siger dit navn, dit telefonnummer, og hvad det drejer sig om, giver jeg beskeden videre til en medarbejder.",
    cannotConfirmOutbound: "Det kan jeg ikke bekræfte her i telefonen.",
    taskUnknownCaller: "ukendt opringer",
    taskCaller: "Telefonbesked fra",
    taskNeed: "Henvendelse",
    taskCallback: "Ring tilbage på",
    taskNoNumber: "intet nummer oplyst",
  },
  en: {
    disclosure: "You are speaking with an AI assistant, not a human.",
    defaultGreetingOutbound: "Hello. Do you have a moment?",
    stillThere: "Are you still there?",
    goodbye: "Thank you for your time. Goodbye.",
    noInputGoodbye: "I could not hear you. Goodbye.",
    repeat: "Sorry, I did not catch that. Could you repeat it?",
    maxDuration: "We have to end the call here. Thank you for calling. Goodbye.",
    aiNotConfigured: "I am unable to help right now. Goodbye.",
    technicalError: "Sorry, a technical error occurred. Goodbye.",
    takeMessage: "I am unable to answer that right now. Please say your name, your phone number and what it is about, and I will pass the message on.",
    messageNoted: "Thank you. I will pass the message on. Goodbye.",
    transferring: "One moment, I am transferring you to a member of staff.",
    transferFailed: "Unfortunately nobody can take the call right now. Please say your name, your phone number and what it is about, and I will pass the message on.",
    cannotConfirmInbound: "I cannot confirm that. If you say your name, your phone number and what it is about, I will pass the message on to a member of staff.",
    cannotConfirmOutbound: "I cannot confirm that over the phone.",
    taskUnknownCaller: "unknown caller",
    taskCaller: "Phone message from",
    taskNeed: "About",
    taskCallback: "Call back on",
    taskNoNumber: "no number given",
  },
  de: {
    disclosure: "Sie sprechen mit einem KI-Assistenten, nicht mit einem Menschen.",
    defaultGreetingOutbound: "Guten Tag. Haben Sie einen Moment Zeit?",
    stillThere: "Sind Sie noch da?",
    goodbye: "Vielen Dank für das Gespräch. Auf Wiederhören.",
    noInputGoodbye: "Ich konnte Sie nicht hören. Auf Wiederhören.",
    repeat: "Entschuldigung, das habe ich nicht verstanden. Können Sie das wiederholen?",
    maxDuration: "Wir müssen das Gespräch hier beenden. Vielen Dank für Ihren Anruf. Auf Wiederhören.",
    aiNotConfigured: "Ich kann Ihnen im Moment leider nicht helfen. Auf Wiederhören.",
    technicalError: "Entschuldigung, es ist ein technischer Fehler aufgetreten. Auf Wiederhören.",
    takeMessage: "Das kann ich im Moment leider nicht beantworten. Bitte nennen Sie Ihren Namen, Ihre Telefonnummer und Ihr Anliegen, dann gebe ich die Nachricht weiter.",
    messageNoted: "Danke. Ich gebe die Nachricht weiter. Auf Wiederhören.",
    transferring: "Einen Moment bitte, ich verbinde Sie mit einem Mitarbeiter.",
    transferFailed: "Im Moment kann leider niemand das Gespräch annehmen. Bitte nennen Sie Ihren Namen, Ihre Telefonnummer und Ihr Anliegen, dann gebe ich die Nachricht weiter.",
    cannotConfirmInbound: "Das kann ich nicht bestätigen. Wenn Sie Ihren Namen, Ihre Telefonnummer und Ihr Anliegen nennen, gebe ich die Nachricht an einen Mitarbeiter weiter.",
    cannotConfirmOutbound: "Das kann ich am Telefon nicht bestätigen.",
    taskUnknownCaller: "unbekannter Anrufer",
    taskCaller: "Telefonnachricht von",
    taskNeed: "Anliegen",
    taskCallback: "Rückruf unter",
    taskNoNumber: "keine Nummer genannt",
  },
};

export function defaultInboundGreeting(lang: VoiceLang, companyName?: string | null): string {
  const name = (companyName ?? "").trim();
  if (lang === "en") return `Thank you for calling${name ? ` ${name}` : ""}. How can I help you?`;
  if (lang === "de") return `Vielen Dank für Ihren Anruf${name ? ` bei ${name}` : ""}. Wie kann ich Ihnen helfen?`;
  return `Tak for dit opkald${name ? ` til ${name}` : ""}. Hvad kan jeg hjælpe med?`;
}

// ── AI disclosure ───────────────────────────────────────────────────────────

const AI_NOUN = "(?:ai|ki|a\\.i\\.|k\\.i\\.)[- ]?(?:drevet |powered )?(?:\\p{L}+)?(?:assistent(?:in|en)?|assistant|receptionist|rezeptionist(?:in)?|telefonassistent(?:in|en)?|agent(?:en)?)|robot|roboter|kunstig intelligens|artificial intelligence|künstliche intelligenz";

// "I am / this is / you are talking to", then at most a short name, then what it is.
const SELF_ID: Record<VoiceLang, string> = {
  da: "(?:det er|dette er|jeg er|du taler med|her er|mit navn er|jeg hedder)",
  en: "(?:this is|i am|i'm|you are (?:speaking|talking) (?:with|to)|you're (?:speaking|talking) (?:with|to)|my name is|it is|it's)",
  de: "(?:hier ist|hier spricht|ich bin|sie sprechen mit|das ist|mein name ist)",
};
// Words after which "AI ..." describes somebody else ("Lars from AI Agent ApS").
const NOT_SELF = /\b(?:fra|for|hos|om|from|at|about|with|von|bei|über|für|ikke|ingen|not|no|isn't|nicht|kein(?:e|en|em)?)\b/u;
const AFTER_NOUN = "(?=\\s*(?:$|[.,!;:]|(?:fra|for|hos|her|der|som|og|from|at|for|here|calling|and|who|on|von|bei|für|und|hier|im)\\b))";

/**
 * True only when one of the first two sentences clearly says, in the agent's
 * own language, that the speaker is an AI. Strict on purpose: a wrong "no"
 * repeats the disclosure, a wrong "yes" would remove it.
 */
export function greetingDisclosesAi(greeting: string, lang: VoiceLang): boolean {
  const sentences = greeting.toLowerCase().replace(/[’`]/g, "'").match(/[^.!?]+[.!?]?/g) ?? [];
  const pattern = new RegExp(`(?:^|[^\\p{L}])${SELF_ID[lang]}\\s+([^.!?]{0,40}?)(?<!\\p{L})(?:${AI_NOUN})${AFTER_NOUN}`, "u");
  return sentences.slice(0, 2).some((sentence) => {
    if (sentence.trim().endsWith("?")) return false;
    const match = sentence.match(pattern);
    if (!match || NOT_SELF.test(match[1])) return false;
    return !/\b(?:ikke|not|isn't|nicht|kein(?:e|en|em)?)\b/u.test(sentence);
  });
}

/** The first words of every call. The disclosure cannot be edited away. */
export function openingLine(lang: VoiceLang, greeting: string): string {
  const text = greeting.replace(/\s+/g, " ").trim();
  if (!text) return VOICE_PHRASES[lang].disclosure;
  return greetingDisclosesAi(text, lang) ? text : `${VOICE_PHRASES[lang].disclosure} ${text}`;
}

// ── What the caller or the model said ───────────────────────────────────────

const GOODBYE = /(?<!\p{L})(?:goodbye|bye|farvel|hej hej|på genhør|hav en (?:god|dejlig) (?:dag|aften|weekend)|tschüss|auf wieder(?:hören|sehen)|have a (?:great|nice|good) (?:day|one|evening)|talk to you later)(?!\p{L})/iu;
export function saysGoodbye(reply: string): boolean {
  return GOODBYE.test(reply);
}

const HUMAN: Record<VoiceLang, RegExp[]> = {
  da: [
    /(?:tale|snakke) med (?:et|en|noget|nogen|jeres|din|chefen)?\s*(?:rigtig[te]*\s+|levende\s+)?(?:menneske|person|medarbejder|kollega|chef|chefen|nogen)(?!\p{L})/u,
    /(?:stil|stille|viderestil|viderestille|omstil|omstille) mig (?:om|videre|ind)|(?:kan|vil) (?:du|i) (?:viderestille|omstille|stille) mig/u,
  ],
  en: [
    /(?:speak|talk|chat) (?:to|with) (?:a |an |the |your |some)?(?:real |actual |live )?(?:human|person|someone|somebody|manager|employee|colleague|agent|representative)(?!\p{L})/u,
    /(?:transfer|connect|put) me (?:through|over|to|with)/u,
  ],
  de: [
    /mit (?:einem|einer|dem|ihrem|jemand(?:em)?)?\s*(?:echten\s+|richtigen\s+)?(?:menschen?|person|mitarbeiter(?:in)?|kollegen|chef|jemand(?:em)?)?\s*(?:sprechen|reden)(?!\p{L})/u,
    /(?:verbinden sie mich|stellen sie mich durch|mich (?:bitte )?(?:verbinden|durchstellen|weiterleiten))/u,
  ],
};
const NEGATED = /(?<!\p{L})(?:ikke|not|don't|nicht|kein(?:e|en|em)?)(?!\p{L})/u;
const POLITE_QUESTION = /^\s*(?:kan|må|kunne|can|could|can't|kann|könn)/u;
export function wantsHuman(transcript: string, lang: VoiceLang): boolean {
  const text = transcript.toLowerCase().replace(/[’`]/g, "'");
  // Clause by clause: "not with a robot, with a human" is still a request.
  return text.split(/[.,!;]/).some((clause) =>
    HUMAN[lang].some((p) => p.test(clause)) && (!NEGATED.test(clause) || POLITE_QUESTION.test(clause)));
}
