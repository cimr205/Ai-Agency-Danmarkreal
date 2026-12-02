// Flexii phone-number verification: code issue (platform operator) and code
// redemption (the seller's own logged-in session). All state changes happen in
// SQL (issue_/redeem_phone_verification_code) under a row lock; this function
// only owns the pepper that turns a 6-digit code into an HMAC.
//
// Never logs codes, tokens or phone numbers.
import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateVerificationCode,
  hashVerificationCode,
  isUsablePepper,
  normalizeSubmittedCode,
  sessionIdFromJwt,
} from "../_shared/phoneVerificationCode.ts";

const CODE_TTL_SECONDS = 600;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = { action?: string; request_id?: string; code?: string };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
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
  if (!body.request_id || !UUID_RE.test(body.request_id)) return json({ error: "invalid_request" }, 400);

  if (body.action === "issue_code") {
    const code = generateVerificationCode();
    const codeHash = await hashVerificationCode(pepper, body.request_id, code);
    const { data, error } = await supabase.rpc("issue_phone_verification_code", {
      p_operator_id: user.id,
      p_request_id: body.request_id,
      p_code_hash: codeHash,
      p_ttl_seconds: CODE_TTL_SECONDS,
    });
    if (error) {
      const known = ["verification_request_not_open", "too_many_codes"].includes(error.message);
      if (error.code === "42501") return json({ error: "not_authorized" }, 403);
      if (!known) console.error("phone-verification: issue failed", error.code);
      return json({ error: known ? error.message : "issue_failed" }, known ? 409 : 500);
    }
    // The plaintext code leaves the server exactly once, to the operator.
    return json({ ...(data as Record<string, unknown>), code });
  }

  if (body.action === "redeem_code") {
    const code = normalizeSubmittedCode(body.code);
    // A malformed code still counts as an attempt, so it is hashed too.
    const codeHash = await hashVerificationCode(pepper, body.request_id, code ?? "invalid");
    const { data, error } = await supabase.rpc("redeem_phone_verification_code", {
      p_user_id: user.id,
      p_request_id: body.request_id,
      p_code_hash: codeHash,
      p_session_id: sessionIdFromJwt(token),
    });
    if (error) {
      console.error("phone-verification: redeem failed", error.code);
      return json({ error: "redeem_failed" }, 500);
    }
    return json(data);
  }

  return json({ error: "unsupported_action" }, 400);
}));
