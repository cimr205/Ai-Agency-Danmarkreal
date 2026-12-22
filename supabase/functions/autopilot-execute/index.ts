// Legacy endpoint kept for old clients. It no longer executes anything itself:
// it forwards approve / skip for an EXISTING queued action to the Operating
// Manager, which loads the action from the database, re-validates its input
// against the action registry, checks the caller's role and claims it
// atomically. A payload sent by the client is ignored.
import { withSentry } from "../_shared/sentry.ts";
import { requireCompanyAuth, jsonError } from "../_shared/auth.ts";
import { corsHeaders } from "../_shared/cors.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(withSentry("autopilot-execute", async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonError("Method not allowed", 405);
  const ctx = await requireCompanyAuth(req);
  if (ctx instanceof Response) return ctx;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return jsonError("Invalid JSON", 400); }
  const action = (body.action ?? {}) as Record<string, unknown>;
  const actionId = typeof body.actionId === "string" ? body.actionId : typeof action.id === "string" ? action.id : "";
  const status = body.status;
  if (!UUID.test(actionId)) return jsonError("actionId of a queued action is required", 400);
  if (status !== "approved" && status !== "skipped") return jsonError("status must be approved or skipped", 400);

  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/ai-operating-manager`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: req.headers.get("Authorization")!,
      apikey: Deno.env.get("SUPABASE_ANON_KEY")!,
    },
    body: JSON.stringify({ operation: status === "approved" ? "approve" : "reject", actionId }),
  });
  const text = await res.text();
  return new Response(text, { status: res.status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}));
