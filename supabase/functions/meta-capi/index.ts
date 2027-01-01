// Settings for sending CRM outcomes back to Meta. Owner or company admin only;
// the token is write-only and never returned.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { decryptMetaToken, encryptMetaToken } from "../_shared/metaToken.ts";
import { isCompanyManager } from "../_shared/roles.ts";
import { buildCapiEvent, sendCapiEvent } from "../_shared/metaCapi.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const VERSION = Deno.env.get("META_GRAPH_VERSION") || "v26.0";
const CONSENT_VERSION = "2027-01-01";

Deno.serve(withSentry("meta-capi", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const auth = req.headers.get("authorization");
  if (!auth) return json({ error: "Unauthorized" }, 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: { user }, error: authError } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (authError || !user) return json({ error: "Unauthorized" }, 401);
  const { data: profile } = await db.from("profiles").select("company_id").eq("user_id", user.id).single();
  if (!profile?.company_id) return json({ error: "No company" }, 403);
  const companyId = profile.company_id as string;
  if (!(await isCompanyManager(db, user.id))) return json({ error: "Only an owner or admin can change this" }, 403);

  const input = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(input.action ?? "status");

  const { data: settings, error: settingsError } = await db.from("meta_capi_settings")
    .select("enabled,dataset_id,token_ciphertext,token_iv,paused_reason,last_sent_at,consent_at")
    .eq("company_id", companyId).maybeSingle();
  if (settingsError) return json({ error: "Settings could not be read" }, 500);

  if (action === "status") {
    const count = async (status: string) => {
      const { count } = await db.from("meta_capi_outbox").select("id", { count: "exact", head: true })
        .eq("company_id", companyId).eq("status", status);
      return count ?? 0;
    };
    const [pending, sent, failed] = await Promise.all([count("pending"), count("sent"), count("failed")]);
    return json({
      configured: !!settings,
      enabled: settings?.enabled ?? false,
      datasetId: settings?.dataset_id ?? "",
      pausedReason: settings?.paused_reason ?? null,
      lastSentAt: settings?.last_sent_at ?? null,
      consentAt: settings?.consent_at ?? null,
      pending, sent, failed,
    });
  }

  if (action === "save") {
    const datasetId = String(input.datasetId ?? "").trim();
    const token = String(input.token ?? "").trim();
    const enabled = input.enabled === true;
    if (!/^[0-9]{5,32}$/.test(datasetId)) return json({ error: "INVALID_DATASET" }, 400);
    if (!settings && !token) return json({ error: "TOKEN_REQUIRED" }, 400);
    if (enabled && input.consent !== true) return json({ error: "CONSENT_REQUIRED" }, 400);
    const encrypted = token ? await encryptMetaToken(token) : null;
    const { error } = await db.rpc("meta_capi_configure", {
      p_company_id: companyId, p_user_id: user.id, p_dataset_id: datasetId,
      p_token_ciphertext: encrypted?.ciphertext ?? null, p_token_iv: encrypted?.iv ?? null,
      p_enabled: enabled, p_consent_version: CONSENT_VERSION,
    });
    if (error) return json({ error: "Settings could not be saved" }, 500);
    await db.rpc("log_activity", {
      _user_id: user.id, _company_id: companyId, _action_type: enabled ? "meta_capi_enabled" : "meta_capi_disabled",
      _entity_type: "meta_capi", _entity_id: companyId, _description: "Meta conversion sharing updated",
    });
    return json({ ok: true });
  }

  if (action === "test") {
    // Shows up only under "Test events" in Events Manager; no real person is described.
    const testEventCode = String(input.testEventCode ?? "").trim();
    if (!/^TEST[0-9A-Z]{1,20}$/i.test(testEventCode)) return json({ error: "TEST_CODE_REQUIRED" }, 400);
    if (!settings) return json({ error: "TOKEN_REQUIRED" }, 400);
    const event = await buildCapiEvent({
      id: crypto.randomUUID(), meta_lead_id: "1234567890123456", event_name: "QualifiedLead",
      occurred_at: new Date().toISOString(), email: "test@example.com", phone: null,
    });
    const token = await decryptMetaToken(settings.token_ciphertext, settings.token_iv);
    const result = await sendCapiEvent(settings.dataset_id, token, event, { version: VERSION, testEventCode });
    return json({ ok: result.outcome === "sent", message: result.error ?? null });
  }

  return json({ error: "Unknown action" }, 400);
}));
