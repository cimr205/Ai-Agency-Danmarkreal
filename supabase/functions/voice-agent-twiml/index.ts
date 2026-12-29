import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { verifyTwilioRequest } from "../_shared/twilioSignature.ts";
import { openingLine, voiceLang, VOICE_PHRASES } from "../_shared/voicePhrases.ts";
import { hangupTwiml, listenTwiml, rejectTwiml, twimlResponse } from "../_shared/voiceTwiml.ts";

// Public endpoint (no JWT) — Twilio fetches this for the initial TwiML of an
// outbound call. Returns the AI disclosure and greeting, then opens a
// <Gather speech> loop that posts user transcripts to /voice-agent-respond.

Deno.serve(withSentry("voice-agent-twiml", async (req) => {
  // Until the agent is loaded its language is unknown; Danish is the default
  // agent language.
  let lang = voiceLang();
  try {
    const { valid } = await verifyTwilioRequest(req);
    if (!valid) return twimlResponse(rejectTwiml(), 403);

    const callId = new URL(req.url).searchParams.get("call_id");
    if (!callId) return twimlResponse(hangupTwiml(VOICE_PHRASES[lang].technicalError, lang));

    const serviceClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: call } = await serviceClient
      .from("voice_calls")
      .select("agent_id, company_id")
      .eq("id", callId)
      .single();
    if (!call) return twimlResponse(hangupTwiml(VOICE_PHRASES[lang].technicalError, lang));

    const { data: agent } = await serviceClient
      .from("voice_agents")
      .select("greeting, language")
      .eq("id", call.agent_id)
      .single();

    lang = voiceLang(agent?.language);
    const phrases = VOICE_PHRASES[lang];
    const text = openingLine(lang, agent?.greeting || phrases.defaultGreetingOutbound);

    // Log greeting as the agent's first turn
    await serviceClient.from("voice_call_events").insert({
      call_id: callId,
      company_id: call.company_id,
      event_type: "transcript",
      speaker: "agent",
      content: text,
    });

    return twimlResponse(listenTwiml({
      text, lang,
      reprompt: phrases.stillThere,
      goodbye: phrases.noInputGoodbye,
      actionUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/voice-agent-respond?call_id=${encodeURIComponent(callId)}`,
    }));
  } catch (e) {
    console.error("voice-agent-twiml error:", e);
    return twimlResponse(hangupTwiml(VOICE_PHRASES[lang].technicalError, lang));
  }
}));
