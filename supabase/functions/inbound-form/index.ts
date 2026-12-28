// Public endpoint for website contact forms (no login; verify_jwt = false).
//
// POST { form, submission_id, fields: {name,email,phone?,company?,message?,page?,utm?},
//        consent: {contact, marketing?}, website (honeypot), elapsed_ms }
//
// A request from the offer portal sends portal: {slug, offer_id, quantity,
// expected_total, preferred_time} instead of a form key.
//
// The submission is stored durably by ingest_web_form_submission before the
// browser gets an answer. The tenant is found from the form key and the
// Origin header, never from the body. The follow-up runs after the answer
// (EdgeRuntime.waitUntil) so a slow step never delays or loses the receipt.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { bodyTooLarge, clientIp, hashIp, normaliseOrigin, parseSubmission, publicResponse } from "../_shared/inboundForm.ts";
import { reactToInboundLead } from "../_shared/inboundReaction.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin ?? "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

Deno.serve(withSentry("inbound-form", async (req) => {
  const origin = normaliseOrigin(req.headers.get("origin"));
  const headers = { ...cors(origin), "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers });
  if (!origin) return new Response(JSON.stringify({ received: false, error: "forbidden" }), { status: 403, headers });

  const raw = await req.text();
  if (bodyTooLarge(req.headers.get("content-length"), raw.length)) {
    return new Response(JSON.stringify({ received: false, error: "too_large" }), { status: 413, headers });
  }
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return new Response(JSON.stringify({ received: false, error: "invalid" }), { status: 400, headers }); }
  const parsed = parseSubmission(body);
  if (!parsed.ok) return new Response(JSON.stringify({ received: false, error: "invalid" }), { status: 400, headers });

  const salt = Deno.env.get("INBOUND_IP_SALT");
  if (!salt) return new Response(JSON.stringify({ received: false, error: "unavailable" }), { status: 503, headers });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const s = parsed.value;
  const intake = {
    _origin: origin, _ip_hash: await hashIp(clientIp(req.headers), salt),
    _submission_key: s.submissionKey, _fields: s.fields, _consent: s.consent,
    _honeypot: s.honeypot, _elapsed_ms: s.elapsedMs,
  };
  const { data, error } = s.portal
    ? await db.rpc("portal_request", { ...intake, _slug: s.portal.slug, _offer_id: s.portal.offerId, _quantity: s.portal.quantity,
      _expected_total: s.portal.expectedTotal, _preferred_time: s.portal.preferredTime })
    : await db.rpc("ingest_web_form_submission", { ...intake, _public_key: s.publicKey });
  if (error) {
    console.error("inbound-form ingest failed", error.message);
    return new Response(JSON.stringify(publicResponse("error").body), { status: 500, headers });
  }
  const result = data as { status: string; duplicate?: boolean; company_id?: string; customer_id?: string; submission_id?: string; event_id?: string };
  const answer = publicResponse(result.status);

  if (result.status === "accepted" && !result.duplicate && result.company_id && result.customer_id && result.submission_id) {
    const work = reactToInboundLead(db, {
      companyId: result.company_id, customerId: result.customer_id, submissionId: result.submission_id,
      eventId: result.event_id ?? null, name: String(s.fields.name ?? ""),
      today: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Copenhagen" }).format(new Date()),
    }).catch((e) => console.error("inbound-form follow-up failed", (e as Error).message));
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work); else await work;
  }
  return new Response(JSON.stringify(answer.body), { status: answer.http, headers });
}));
