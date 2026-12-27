// Public quote acceptance (no login; verify_jwt = false).
//   POST { token, action: "view" }                 → quote summary and state
//   POST { token, action: "accept", name }         → records acceptance
// Only sha256(token) is ever stored or compared.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { corsHeaders } from "../_shared/cors.ts";
import { withSentry } from "../_shared/sentry.ts";
import { clientIp, hashIp } from "../_shared/inboundForm.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function sha256(text: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(withSentry("quote-accept", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body: { token?: unknown; action?: unknown; name?: unknown };
  try { body = await req.json(); } catch { return json({ error: "invalid" }, 400); }
  if (typeof body.token !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(body.token)) return json({ state: "not_found" }, 404);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const tokenHash = await sha256(body.token);

  if (body.action === "view") {
    const { data, error } = await db.rpc("get_quote_by_token", { _token_hash: tokenHash });
    if (error) return json({ error: "unavailable" }, 500);
    return json(data, data?.state === "not_found" ? 404 : 200);
  }
  if (body.action === "accept") {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 200) : "";
    const salt = Deno.env.get("INBOUND_IP_SALT");
    const { data, error } = await db.rpc("accept_quote_by_token", {
      _token_hash: tokenHash, _name: name,
      _ip_hash: salt ? await hashIp(clientIp(req.headers), salt) : null,
      _user_agent: req.headers.get("user-agent") ?? "",
    });
    if (error) return json({ error: "unavailable" }, 500);
    const status = (data as { status?: string })?.status;
    return json(data, status === "accepted" ? 200 : status === "not_found" ? 404 : 409);
  }
  return json({ error: "unknown_action" }, 400);
}));
