// Endpoint for the AAD SMS Gateway Android app running on the phone that holds
// AI Agency Danmark's Flexii SIM. The app pairs once with a one-time code
// from the operator page, then long-polls here for verification SMS to send
// and reports each result. Device tokens are stored only as SHA-256 hashes.
//
// verify_jwt = false: the app authenticates with its own device token.
// Never logs tokens, codes, SMS text or phone numbers.
import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { decryptSmsBody, isUsablePepper, normalizePairingCode, sha256Hex } from "../_shared/phoneVerificationCode.ts";

const LONG_POLL_MS = 25_000;
const POLL_STEP_MS = 2_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = {
  action?: "claim" | "poll" | "report";
  pairing_code?: string;
  display_name?: string;
  app_version?: string;
  message_id?: string;
  result?: "sent" | "failed";
  error_code?: string;
};

type ClaimedMessage = { id: string; to: string; ciphertext: string; iv: string };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function randomToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(withSentry("sms-gateway", async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const pepper = Deno.env.get("PHONE_VERIFICATION_CODE_PEPPER");
  if (!isUsablePepper(pepper)) return json({ error: "verification_not_configured" }, 503);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const body = await req.json().catch(() => ({})) as Body;

  if (body.action === "claim") {
    const code = normalizePairingCode(body.pairing_code);
    const rateKey = await sha256Hex(`sms-gateway:${req.headers.get("x-forwarded-for") ?? "unknown"}`);
    const { data: allowed } = await supabase.rpc("consume_phone_pairing_attempt", { p_key_hash: rateKey });
    if (!allowed) return json({ error: "too_many_attempts" }, 429);
    if (!code) return json({ error: "pairing_invalid" }, 400);
    const token = randomToken();
    const { data: gatewayId, error } = await supabase.rpc("claim_sms_gateway", {
      p_code_hash: await sha256Hex(code),
      p_token_hash: await sha256Hex(token),
      p_display_name: (body.display_name ?? "").slice(0, 120),
      p_app_version: (body.app_version ?? "").slice(0, 40),
    });
    if (error) return json({ error: error.message === "pairing_invalid" ? "pairing_invalid" : "claim_failed" }, error.message === "pairing_invalid" ? 400 : 500);
    return json({ gateway_id: gatewayId, gateway_token: token });
  }

  const rawToken = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!/^[0-9a-f]{64}$/.test(rawToken)) return json({ error: "gateway_unauthorized" }, 401);
  const tokenHash = await sha256Hex(rawToken);

  if (body.action === "poll") {
    const deadline = Date.now() + LONG_POLL_MS;
    for (;;) {
      const { data, error } = await supabase.rpc("sms_gateway_claim_messages", {
        p_token_hash: tokenHash,
        p_app_version: (body.app_version ?? "").slice(0, 40) || null,
        p_limit: 5,
      });
      if (error) {
        console.error("sms-gateway: claim failed", error.code);
        return json({ error: "poll_failed" }, 500);
      }
      if (!data) return json({ error: "gateway_unauthorized" }, 401);
      const claimed = ((data as { messages?: ClaimedMessage[] }).messages ?? []);
      if (claimed.length || Date.now() + POLL_STEP_MS > deadline) {
        const messages = [];
        for (const message of claimed) {
          try {
            messages.push({ id: message.id, to: message.to, body: await decryptSmsBody(pepper, message.ciphertext, message.iv) });
          } catch {
            await supabase.rpc("sms_gateway_report", {
              p_token_hash: tokenHash, p_message_id: message.id, p_result: "failed", p_error_code: "decrypt_failed",
            });
          }
        }
        return json({ messages, next_poll_ms: messages.length ? 0 : 1_000 });
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_STEP_MS));
    }
  }

  if (body.action === "report") {
    if (!body.message_id || !UUID_RE.test(body.message_id) || !["sent", "failed"].includes(body.result ?? "")) {
      return json({ error: "invalid_report" }, 400);
    }
    const { data, error } = await supabase.rpc("sms_gateway_report", {
      p_token_hash: tokenHash,
      p_message_id: body.message_id,
      p_result: body.result,
      p_error_code: body.error_code?.slice(0, 60) ?? null,
    });
    if (error) {
      console.error("sms-gateway: report failed", error.code);
      return json({ error: "report_failed" }, 500);
    }
    return json({ ok: Boolean(data) });
  }

  return json({ error: "unsupported_action" }, 400);
}));
