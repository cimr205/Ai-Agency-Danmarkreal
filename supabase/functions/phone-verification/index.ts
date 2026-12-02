// Flexii phone-number verification for sellers: start (queue an SMS code),
// resend and redeem. The code is created here, stored only as an HMAC, and
// the SMS text is queued encrypted for the Flexii SMS gateway phone. All state
// changes happen in SQL under row locks.
//
// Never logs codes, tokens or phone numbers.
import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  buildVerificationSms,
  encryptSmsBody,
  generateVerificationCode,
  hashVerificationCode,
  isUsablePepper,
  normalizeSubmittedCode,
  sessionIdFromJwt,
} from "../_shared/phoneVerificationCode.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT_ERRORS: Record<string, number> = {
  verification_line_not_configured: 503,
  sms_gateway_offline: 503,
  invalid_phone_number: 400,
  too_many_requests: 429,
  resend_too_soon: 429,
  too_many_codes: 429,
  device_not_paired: 409,
  calling_not_permitted: 403,
  verification_request_not_open: 409,
};

type Body = { action?: string; request_id?: string; device_id?: string; phone_number?: string; code?: string };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function rpcError(error: { code?: string; message?: string }) {
  const message = error.message ?? "";
  if (message in CLIENT_ERRORS) return json({ error: message }, CLIENT_ERRORS[message]);
  if (error.code === "42501") return json({ error: "not_authorized" }, 403);
  console.error("phone-verification: rpc failed", error.code);
  return json({ error: "verification_failed" }, 500);
}

Deno.serve(withSentry("phone-verification", async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token) return json({ error: "not_authenticated" }, 401);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) return json({ error: "not_authenticated" }, 401);

  const pepper = Deno.env.get("PHONE_VERIFICATION_CODE_PEPPER");
  if (!isUsablePepper(pepper)) {
    console.error("phone-verification: PHONE_VERIFICATION_CODE_PEPPER is missing or too short");
    return json({ error: "verification_not_configured" }, 503);
  }

  const body = await req.json().catch(() => ({})) as Body;
  const sessionId = sessionIdFromJwt(token);

  if (body.action === "start") {
    if (!body.device_id || !UUID_RE.test(body.device_id) || typeof body.phone_number !== "string") {
      return json({ error: "invalid_request" }, 400);
    }
    const requestId = crypto.randomUUID();
    const code = generateVerificationCode();
    const sms = await encryptSmsBody(pepper, buildVerificationSms(code));
    const { data, error } = await supabase.rpc("start_phone_verification", {
      p_request_id: requestId,
      p_user_id: user.id,
      p_session_id: sessionId ?? "",
      p_device_id: body.device_id,
      p_phone_number: body.phone_number.slice(0, 40),
      p_code_hash: await hashVerificationCode(pepper, requestId, code),
      p_sms_ciphertext: sms.ciphertext,
      p_sms_iv: sms.iv,
    });
    if (error) return rpcError(error);
    return json(data);
  }

  if (!body.request_id || !UUID_RE.test(body.request_id)) return json({ error: "invalid_request" }, 400);

  if (body.action === "resend") {
    const code = generateVerificationCode();
    const sms = await encryptSmsBody(pepper, buildVerificationSms(code));
    const { data, error } = await supabase.rpc("resend_phone_verification_code", {
      p_request_id: body.request_id,
      p_user_id: user.id,
      p_session_id: sessionId ?? "",
      p_code_hash: await hashVerificationCode(pepper, body.request_id, code),
      p_sms_ciphertext: sms.ciphertext,
      p_sms_iv: sms.iv,
    });
    if (error) return rpcError(error);
    return json(data);
  }

  if (body.action === "redeem_code") {
    const code = normalizeSubmittedCode(body.code);
    // A malformed code still counts as an attempt, so it is hashed too.
    const codeHash = await hashVerificationCode(pepper, body.request_id, code ?? "invalid");
    const { data, error } = await supabase.rpc("redeem_phone_verification_code", {
      p_user_id: user.id,
      p_request_id: body.request_id,
      p_code_hash: codeHash,
      p_session_id: sessionId ?? "",
    });
    if (error) return rpcError(error);
    return json(data);
  }

  return json({ error: "unsupported_action" }, 400);
}));
