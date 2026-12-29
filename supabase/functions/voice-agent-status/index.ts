import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { verifyTwilioRequest } from "../_shared/twilioSignature.ts";
import { finishInboundCall } from "../_shared/voiceReceptionist.ts";
import { askCompanyAi } from "../_shared/voiceAi.ts";
import { inBackground } from "../_shared/background.ts";

// Public endpoint - Twilio status callbacks (no JWT verification).
// Receives both call status updates and recording status callbacks. Outbound
// calls carry ?call_id=. For inbound calls Twilio posts to one fixed URL per
// phone number, so those are found by CallSid.
// Recordings are stored but not transcribed: there is no speech-to-text
// service in this stack.

Deno.serve(withSentry("voice-agent-status", async (req) => {
  try {
    const { valid, params } = await verifyTwilioRequest(req);
    if (!valid) return new Response("invalid signature", { status: 403 });

    const url = new URL(req.url);
    const callIdParam = url.searchParams.get("call_id");
    if (!callIdParam && !params.CallSid) return new Response("missing call id", { status: 400 });

    const serviceClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const lookup = serviceClient.from("voice_calls").select("id, company_id, direction");
    const { data: call } = await (callIdParam
      ? lookup.eq("id", callIdParam)
      : lookup.eq("twilio_call_sid", params.CallSid).eq("direction", "inbound")).maybeSingle();
    if (!call) return new Response("call not found", { status: 404 });
    const callId: string = call.id;

    // Recording callback
    if (params.RecordingUrl) {
      const recordingUrl = `${params.RecordingUrl}.mp3`;
      await serviceClient.from("voice_calls").update({
        recording_url: recordingUrl,
        duration_seconds: parseInt(params.RecordingDuration || "0", 10),
      }).eq("id", callId);

      await serviceClient.from("voice_call_events").insert({
        call_id: callId,
        company_id: call.company_id,
        event_type: "recording_ready",
        speaker: "system",
        content: `Recording available (${params.RecordingDuration}s)`,
        metadata: { recording_url: recordingUrl, recording_sid: params.RecordingSid },
      });

      return new Response("ok");
    }

    // Call status update
    const callStatus = params.CallStatus; // queued, ringing, in-progress, completed, failed, busy, no-answer
    if (callStatus) {
      const updates: Record<string, unknown> = { status: callStatus };
      if (callStatus === "completed" || callStatus === "failed" || callStatus === "busy" || callStatus === "no-answer") {
        updates.ended_at = new Date().toISOString();
        if (params.CallDuration) updates.duration_seconds = parseInt(params.CallDuration, 10);
      }

      await serviceClient.from("voice_calls").update(updates).eq("id", callId);

      await serviceClient.from("voice_call_events").insert({
        call_id: callId,
        company_id: call.company_id,
        event_type: "status",
        speaker: "system",
        content: `Status: ${callStatus}`,
        metadata: { duration: params.CallDuration },
      });

      if (call.direction === "inbound" && updates.ended_at) {
        await inBackground(finishInboundCall(serviceClient, callId, askCompanyAi(serviceClient, call.company_id)), "voice message");
      }
    }

    return new Response("ok");
  } catch (e) {
    console.error("voice-agent-status error:", e);
    return new Response("error", { status: 500 });
  }
}));
