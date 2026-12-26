import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { verifyTwilioRequest } from "../_shared/twilioSignature.ts";
import { resolveInboundCall } from "../_shared/voiceReceptionist.ts";
import { defaultInboundGreeting, openingLine, voiceLang, VOICE_PHRASES } from "../_shared/voicePhrases.ts";
import { listenTwiml, rejectTwiml, twimlResponse } from "../_shared/voiceTwiml.ts";

// Public endpoint (no JWT): "A call comes in" webhook of a Twilio number.
// Verifies the signature, finds the tenant from the called number, and enters
// the same gather/respond loop as outbound calls. Inbound calls are not
// recorded; the transcript is kept.

Deno.serve(withSentry("voice-agent-inbound", async (req) => {
  const { valid, params } = await verifyTwilioRequest(req);
  if (!valid) return twimlResponse(rejectTwiml(), 403);

  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await resolveInboundCall(db, params);
    if (!result.ok) {
      console.error(`voice-agent-inbound refused a call: ${result.reason}`);
      return twimlResponse(rejectTwiml());
    }

    const { call } = result;
    const lang = voiceLang(call.language);
    const text = openingLine(lang, call.greeting || defaultInboundGreeting(lang, call.companyName));
    // A webhook Twilio sends twice is the same call and the same greeting.
    if (!call.duplicate) {
      const { error } = await db.from("voice_call_events").insert({
        call_id: call.callId, company_id: call.companyId, event_type: "transcript", speaker: "agent", content: text,
      });
      if (error) console.error("voice-agent-inbound greeting log failed:", error.message);
    }
    return twimlResponse(listenTwiml({
      text, lang,
      reprompt: VOICE_PHRASES[lang].stillThere,
      goodbye: VOICE_PHRASES[lang].noInputGoodbye,
      actionUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/voice-agent-respond?call_id=${call.callId}`,
    }));
  } catch (e) {
    console.error("voice-agent-inbound error:", e);
    return twimlResponse(rejectTwiml());
  }
}));
