import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { getCompanyAI } from "../_shared/aiConnection.ts";
import { budgetedFetch } from "../_shared/aiBudget.ts";
import { verifyTwilioRequest } from "../_shared/twilioSignature.ts";
import { type CallDirection, saysGoodbye, voiceLang, VOICE_PHRASES, wantsHuman } from "../_shared/voicePhrases.ts";
import { hangupTwiml, listenTwiml, transferTwiml, twimlResponse } from "../_shared/voiceTwiml.ts";
import { buildSystemPrompt, finishInboundCall, loadKnowledge, parseReply, unsupportedClaim } from "../_shared/voiceReceptionist.ts";
import { askCompanyAi } from "../_shared/voiceAi.ts";
import { inBackground } from "../_shared/background.ts";

// Public endpoint (no JWT). Twilio posts the user's speech transcript here
// after each <Gather>, and the result of a transfer after <Dial>. We ask the
// AI model with the full conversation history, then return TwiML that speaks
// the reply and re-opens <Gather>.

const FUNCTIONS_BASE = `${Deno.env.get("SUPABASE_URL")}/functions/v1`;
const MAX_TURNS = 30; // Hard cap to prevent runaway calls
const DEFAULT_PROMPT = "You are a friendly assistant on a phone call. Speak naturally. If the user wants to end the call, politely say goodbye.";

Deno.serve(withSentry("voice-agent-respond", async (req) => {
  // Until the agent is loaded its language is unknown; Danish is the default.
  let lang = voiceLang();

  try {
    const callId = new URL(req.url).searchParams.get("call_id");
    const { valid, params } = await verifyTwilioRequest(req);
    if (!valid) return twimlResponse(hangupTwiml(VOICE_PHRASES[lang].technicalError, lang), 403);
    if (!callId) return twimlResponse(hangupTwiml(VOICE_PHRASES[lang].technicalError, lang));

    const serviceClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: call } = await serviceClient
      .from("voice_calls")
      .select("agent_id, company_id, direction, to_number, started_at")
      .eq("id", callId)
      .single();
    if (!call) return twimlResponse(hangupTwiml(VOICE_PHRASES[lang].technicalError, lang));

    const direction: CallDirection = call.direction === "inbound" ? "inbound" : "outbound";
    const inbound = direction === "inbound";
    const [{ data: agent }, { data: inboundNumber }, { data: company }] = await Promise.all([
      serviceClient.from("voice_agents").select("system_prompt, language, max_duration_seconds")
        .eq("id", call.agent_id).eq("company_id", call.company_id).maybeSingle(),
      inbound
        ? serviceClient.from("voice_inbound_numbers").select("transfer_number")
          .eq("company_id", call.company_id).eq("phone_number", call.to_number).eq("enabled", true).maybeSingle()
        : Promise.resolve({ data: null }),
      serviceClient.from("companies").select("name").eq("id", call.company_id).maybeSingle(),
    ]);

    lang = voiceLang(agent?.language);
    const phrases = VOICE_PHRASES[lang];
    const transferNumber: string | null = inboundNumber?.transfer_number ?? null;
    const respondUrl = `${FUNCTIONS_BASE}/voice-agent-respond?call_id=${encodeURIComponent(callId)}`;

    const log = async (event: { event_type: string; speaker: string; content: string; metadata?: Record<string, unknown> }) => {
      const { error } = await serviceClient.from("voice_call_events").insert({ call_id: callId, company_id: call.company_id, ...event });
      if (error) console.error("voice-agent-respond event log failed:", error.message);
    };
    const speak = async (text: string) => {
      await log({ event_type: "transcript", speaker: "agent", content: text });
      return twimlResponse(listenTwiml({ text, lang, reprompt: phrases.stillThere, goodbye: phrases.goodbye, actionUrl: respondUrl }));
    };
    const end = async (text: string) => {
      await log({ event_type: "transcript", speaker: "agent", content: text });
      // Also done by voice-agent-status; the database keeps the first result.
      if (inbound) await inBackground(finishInboundCall(serviceClient, callId, askCompanyAi(serviceClient, call.company_id)), "voice message");
      return twimlResponse(hangupTwiml(text, lang));
    };

    // Back from ringing a human.
    if (params.DialCallStatus) {
      if (params.DialCallStatus === "completed") {
        await log({ event_type: "transfer_completed", speaker: "system", content: "Transfer completed" });
        return await end(phrases.goodbye);
      }
      await log({ event_type: "transfer_failed", speaker: "system", content: `Transfer: ${params.DialCallStatus}` });
      return await speak(phrases.transferFailed);
    }

    const userTranscript = (params.SpeechResult || "").trim();
    if (!userTranscript) {
      return twimlResponse(listenTwiml({
        text: phrases.stillThere, lang, reprompt: phrases.stillThere, goodbye: phrases.goodbye, actionUrl: respondUrl,
      }));
    }

    // Log user turn
    await log({
      event_type: "transcript", speaker: "lead", content: userTranscript,
      metadata: { confidence: parseFloat(params.Confidence || "0") },
    });

    // Pull conversation history (greeting + all turns so far)
    const { data: events } = await serviceClient
      .from("voice_call_events")
      .select("speaker, content, event_type, created_at")
      .eq("call_id", callId)
      .in("event_type", ["transcript", "transfer_failed"])
      .order("created_at", { ascending: true })
      .limit(MAX_TURNS * 2 + 10);
    const history = (events || []).filter((e) => e.event_type === "transcript");

    // Hard caps to prevent endless calls. The agent's own limit applies to
    // inbound calls, where anybody can ring and keep the line open.
    const seconds = call.started_at ? (Date.now() - new Date(call.started_at).getTime()) / 1000 : 0;
    if (history.filter((e) => e.speaker === "lead").length >= MAX_TURNS || (inbound && seconds > (agent?.max_duration_seconds ?? 600))) {
      return await end(phrases.maxDuration);
    }

    // One attempt at a human per call; after that the agent takes a message.
    const canTransfer = !!transferNumber && !(events || []).some((e) => e.event_type === "transfer_failed");
    const transfer = async () => {
      await log({ event_type: "transcript", speaker: "agent", content: phrases.transferring });
      return twimlResponse(transferTwiml({ text: phrases.transferring, number: transferNumber!, actionUrl: respondUrl, lang }));
    };
    if (canTransfer && wantsHuman(userTranscript, lang)) return await transfer();

    // Without an answer from the model, an inbound caller can still leave a
    // message: ask once, then thank them. The transcript becomes the task.
    const askedForMessage = history.some((e) => e.speaker === "agent" && e.content === phrases.takeMessage);
    const withoutAi = () => askedForMessage ? end(phrases.messageNoted) : speak(phrases.takeMessage);

    const ai = await getCompanyAI(serviceClient, call.company_id);
    if (!ai) return inbound ? await withoutAi() : await end(phrases.aiNotConfigured);

    const agentPrompt = agent?.system_prompt || DEFAULT_PROMPT;
    const knowledge = await loadKnowledge(serviceClient, call.company_id);
    const messages: Array<{ role: string; content: string }> = [
      {
        role: "system",
        content: buildSystemPrompt({ agentPrompt, knowledge, lang, direction, companyName: company?.name, canTransfer }),
      },
      ...history.map((e) => ({
        role: e.speaker === "agent" ? "assistant" : "user",
        content: e.content || "",
      })),
    ];

    let raw: string | null = null;
    try {
      const aiRes = await budgetedFetch(serviceClient, call.company_id, "voice-agent")(ai.url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ai.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: ai.model, models: ai.models,
          reasoning: { effort: "none" },
          messages,
          max_tokens: 120,
          temperature: 0.3,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (aiRes.ok) raw = (await aiRes.json()).choices?.[0]?.message?.content?.trim() || null;
      else console.error("voice-agent-respond AI error:", aiRes.status);
    } catch (aiErr) {
      console.error("voice-agent-respond AI exception:", aiErr);
    }

    const reply = parseReply(raw ?? "");
    if (reply.transfer && canTransfer) return await transfer();
    if (!reply.text) return inbound ? await withoutAi() : await speak(phrases.repeat);

    const problem = unsupportedClaim(reply.text, [agentPrompt, ...knowledge]);
    if (problem) {
      await log({ event_type: "reply_blocked", speaker: "system", content: `Reply not spoken: unsupported ${problem}` });
      return await speak(inbound ? phrases.cannotConfirmInbound : phrases.cannotConfirmOutbound);
    }
    return saysGoodbye(reply.text) ? await end(reply.text) : await speak(reply.text);
  } catch (e) {
    console.error("voice-agent-respond fatal error:", e);
    return twimlResponse(hangupTwiml(VOICE_PHRASES[lang].technicalError, lang));
  }
}));
