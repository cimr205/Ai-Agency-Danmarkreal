import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { jsonError, requireCompanyAuth } from "../_shared/auth.ts";
import { MAX_FAILED_ATTEMPTS_PER_HOUR, codeLimit, matchAccessCode, parseCodeHashes } from "../_shared/accessCode.ts";

// Seats granted with a code. Invitations are capped by purchased_seats while
// subscription_status is 'active' (see invitation_seat_limit migration).
const GRANTED_SEATS = Number(Deno.env.get("ACCESS_CODE_SEATS") ?? "100") || 100;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(withSentry("redeem-access-code", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonError("Method not allowed", 405);

  const ctx = await requireCompanyAuth(req);
  if (ctx instanceof Response) return ctx;
  const { supabase, user, companyId } = ctx;

  const { data: isAdmin } = await supabase.rpc("is_company_admin", { _user_id: user.id });
  if (!isAdmin) return json({ error: "Only the company owner or an admin can redeem a code", code: "not_admin" }, 403);

  let code = "";
  try {
    const body = await req.json();
    code = typeof body?.code === "string" ? body.code : "";
  } catch { /* empty body */ }
  if (!code.trim()) return json({ error: "Missing code", code: "missing_code" }, 400);

  // Brute-force guard: failed attempts per user and per company in the last
  // hour, counted and recorded in one locked step.
  const { data: attemptId, error: attemptErr } = await supabase.rpc("claim_access_code_attempt", {
    _user_id: user.id, _company_id: companyId, _max_per_hour: MAX_FAILED_ATTEMPTS_PER_HOUR,
  });
  if (attemptErr) return jsonError("Could not check the code", 500);
  if (attemptId === null) return json({ error: "Too many attempts. Try again in an hour.", code: "rate_limited" }, 429);

  const secret = Deno.env.get("ACCESS_CODE_SHA256");
  const match = await matchAccessCode(code, parseCodeHashes(secret));
  if (!match) return json({ error: "Invalid code", code: "invalid_code" }, 400);
  await supabase.from("access_code_attempts").update({ success: true }).eq("id", attemptId);
  const limit = codeLimit(secret, match);
  if (limit.expiresAt !== null && Date.now() > limit.expiresAt) return json({ error: "Invalid code", code: "invalid_code" }, 400);

  const { data: company, error: companyErr } = await supabase
    .from("companies")
    .select("subscription_status, stripe_subscription_id, purchased_seats")
    .eq("id", companyId)
    .single();
  if (companyErr || !company) return jsonError("Company not found", 404);

  // A company paying through Stripe keeps its Stripe subscription: the next
  // check-subscription sync would overwrite the status anyway.
  if (company.stripe_subscription_id) {
    return json({ error: "This company already has a paid subscription", code: "already_subscribed" }, 409);
  }

  const { data: recorded, error: recordErr } = await supabase.rpc("record_access_code_redemption", {
    _company_id: companyId, _user_id: user.id, _fingerprint: match.slice(0, 8), _max_companies: limit.maxCompanies,
  });
  if (recordErr) return jsonError("Could not activate access", 500);
  if (!recorded) return json({ error: "Invalid code", code: "invalid_code" }, 400);

  const { error: updateErr } = await supabase.from("companies").update({
    subscription_status: "active",
    purchased_seats: Math.max(company.purchased_seats ?? 0, GRANTED_SEATS),
  }).eq("id", companyId);
  if (updateErr) return jsonError("Could not activate access", 500);

  return json({ ok: true, status: "active" });
}));
