// TwiML for the voice agent. All text and all attribute values go through
// escapeXml. Pure module (see voicePhrases.ts).
import { speechFor, type VoiceLang } from "./voicePhrases.ts";

export function escapeXml(s: string): string {
  return s
    // Control characters are not allowed in XML 1.0, escaped or not.
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const document = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n${body}\n</Response>`;

export function say(text: string, lang: VoiceLang): string {
  const s = speechFor(lang);
  return `<Say voice="${s.voice}" language="${s.lang}">${escapeXml(text)}</Say>`;
}

function gather(inner: string, actionUrl: string, lang: VoiceLang): string {
  return `<Gather input="speech" language="${speechFor(lang).lang}" speechTimeout="auto" timeout="6" action="${escapeXml(actionUrl)}" method="POST">${inner}</Gather>`;
}

/**
 * Says something, listens, and hangs up politely when nobody answers. The text
 * is outside <Gather>, so a caller who talks early cannot cut off the AI
 * disclosure.
 */
export function listenTwiml(o: { text: string; reprompt: string; goodbye: string; actionUrl: string; lang: VoiceLang }): string {
  return document([
    say(o.text, o.lang),
    gather("", o.actionUrl, o.lang),
    gather(say(o.reprompt, o.lang), o.actionUrl, o.lang),
    say(o.goodbye, o.lang),
    "<Hangup/>",
  ].join("\n"));
}

export function hangupTwiml(text: string, lang: VoiceLang): string {
  return document(`${say(text, lang)}\n<Hangup/>`);
}

/** Rings a human. Twilio posts DialCallStatus to actionUrl afterwards. */
export function transferTwiml(o: { text: string; number: string; actionUrl: string; lang: VoiceLang }): string {
  return document(`${say(o.text, o.lang)}\n<Dial timeout="20" action="${escapeXml(o.actionUrl)}" method="POST"><Number>${escapeXml(o.number)}</Number></Dial>`);
}

/** Refuses the call without answering it. */
export const rejectTwiml = () => document("<Reject/>");

export function twimlResponse(xml: string, status = 200): Response {
  return new Response(xml, { status, headers: { "Content-Type": "text/xml; charset=utf-8" } });
}
