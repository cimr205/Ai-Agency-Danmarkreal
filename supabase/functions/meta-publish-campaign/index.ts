import { withSentry } from "../_shared/sentry.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { decryptMetaToken } from "../_shared/metaToken.ts";
import { isCompanyManager } from "../_shared/roles.ts";
import {
  chooseOne, type GraphSend, MetaRejected, publishCampaign, publishPlan, PublishInputError, stableText, UncertainPublish,
} from "../_shared/metaPublish.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const META_API_VERSION = Deno.env.get("META_GRAPH_VERSION") || "v26.0";
const META_API_BASE = `https://graph.facebook.com/${META_API_VERSION}`;

serve(withSentry("meta-publish-campaign", async (req) => {
  if (req.method === "OPTIONS")
    return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) throw new Error("Du er ikke logget ind. Log ind igen og prøv.");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Get user from JWT
    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);
    if (authError || !user) throw new Error("Du er ikke logget ind. Log ind igen og prøv.");

    // Get company ID
    const { data: profile } = await supabase
      .from("profiles")
      .select("company_id")
      .eq("user_id", user.id)
      .single();
    if (!profile?.company_id) throw new Error("Din profil er ikke knyttet til en virksomhed.");

    const companyId = profile.company_id;
    // Publishing spends the company's money.
    if (!(await isCompanyManager(supabase, user.id))) throw new Error("Kun ejer eller administrator kan udgive annoncer.");

    // Get Meta connection
    const { data: conn } = await supabase
      .from("meta_connections")
      .select("access_token_ciphertext, token_iv, status")
      .eq("company_id", companyId)
      .eq("status", "connected")
      .single();
    if (!conn) throw new Error("Meta Ads er ikke forbundet. Forbind din konto først.");

    if (!conn.access_token_ciphertext || !conn.token_iv) {
      throw new Error("Meta Ads skal forbindes igen sikkert, før du kan udgive.");
    }
    const accessToken = await decryptMetaToken(conn.access_token_ciphertext, conn.token_iv);

    // The ad accounts and Pages this workspace may advertise with.
    const { data: adAccounts } = await supabase
      .from("meta_ad_accounts")
      .select("account_id, account_name, currency")
      .eq("company_id", companyId)
      .order("account_name");
    const { data: pages } = await supabase
      .from("meta_pages")
      .select("page_id, page_name")
      .eq("company_id", companyId)
      .order("page_name");
    const body = await req.json();

    if (body.action === "options") {
      return new Response(JSON.stringify({ accounts: adAccounts ?? [], pages: pages ?? [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { idempotency_key, schedule } = body;
    if (!idempotency_key) throw new PublishInputError("Missing idempotency_key.");
    const chosenAccount = chooseOne(adAccounts ?? [], (a) => a.account_id, body.ad_account_id,
      "Ingen annonce-konto fundet. Forbind din Meta Ads konto.", "Vælg hvilken annonce-konto der skal bruges.");
    const adAccountId = chosenAccount.account_id;
    const plan = publishPlan(body, chosenAccount.currency);
    const pageId = chooseOne(pages ?? [], (p) => p.page_id, body.page_id,
      "Ingen Facebook-side fundet. Forbind din side under Meta Ads.", "Vælg hvilken Facebook-side annoncen skal vises fra.").page_id;

    // Has this exact publish attempt already run? Return the cached result
    // instead of creating a second live campaign. A concurrent attempt
    // still in flight is rejected outright (409) rather than raced.
    const { data: existingJob } = await supabase
      .from("meta_campaign_publish_jobs")
      .select("status, result, error, request_payload")
      .eq("company_id", companyId)
      .eq("idempotency_key", idempotency_key)
      .maybeSingle();

    const refuse = (error: string) => new Response(JSON.stringify({ error, detail: error }), {
      status: 409,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
    if (existingJob && stableText(existingJob.request_payload) !== stableText(body)) {
      return refuse("Kampagnen er ændret siden sidste forsøg. Luk vinduet og start forfra.");
    }
    if (existingJob?.status === "failed" && existingJob.error?.startsWith("uncertain:")) {
      return refuse(existingJob.error.slice("uncertain:".length));
    }

    if (existingJob?.status === "completed") {
      return new Response(JSON.stringify({ ...(existingJob.result as Record<string, unknown>), idempotent_replay: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (existingJob?.status === "pending") {
      return new Response(JSON.stringify({ error: "Denne udgivelse er allerede i gang." }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (existingJob?.status === "failed") {
      // The failed attempt cleaned up after itself. Only one retry may take the job.
      const { data: claimed, error: claimError } = await supabase.from("meta_campaign_publish_jobs")
        .update({ status: "pending", error: null })
        .eq("company_id", companyId).eq("idempotency_key", idempotency_key).eq("status", "failed")
        .select("status");
      if (claimError || !claimed?.length) {
        return new Response(JSON.stringify({ error: "Denne udgivelse er allerede i gang." }), {
          status: 409,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else {
      const { error: jobInsertError } = await supabase.from("meta_campaign_publish_jobs").insert({
        company_id: companyId,
        idempotency_key,
        request_payload: body,
        created_by: user.id,
      });
      if (jobInsertError) {
        // Unique violation = a concurrent request won the race to create this job first.
        return new Response(JSON.stringify({ error: "Denne udgivelse er allerede i gang." }), {
          status: 409,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    try {
    const send: GraphSend = async (path, params, method = "POST") => {
      const res = await fetch(`${META_API_BASE}/${path}`, {
        method,
        headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Bearer ${accessToken}` },
        body: params ? new URLSearchParams(params).toString() : undefined,
      });
      const data = await res.json();
      // Temporary errors leave it open whether Meta did the work.
      if (res.status >= 500 || data.error?.is_transient) throw new Error(`Meta svarede ikke: ${data.error?.message || res.status}`);
      if (!res.ok || data.error) {
        throw new MetaRejected(`Meta afviste: ${data.error?.error_user_msg || data.error?.message || res.status}`);
      }
      return data;
    };
    const published = await publishCampaign(send, adAccountId, pageId, plan);

    // Log activity
    await supabase.rpc("log_activity", {
      _user_id: user.id,
      _company_id: companyId,
      _action_type: "campaign_published",
      _entity_type: "meta_campaign",
      _entity_id: published.campaign_id,
      _description: `Kampagne oprettet på pause: ${plan.name}`,
      _metadata: { ...published, scheduled: !!schedule },
    });

    const resultBody = { success: true, ...published };

    const { error: completeError } = await supabase.from("meta_campaign_publish_jobs")
      .update({ status: "completed", result: resultBody, completed_at: new Date().toISOString() })
      .eq("company_id", companyId).eq("idempotency_key", idempotency_key);
    // The job then stays pending, which still blocks a second campaign.
    if (completeError) console.error("meta-publish-campaign job not completed:", completeError.message);

    return new Response(JSON.stringify(resultBody), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
    } catch (publishErr) {
      // Mark the job failed so a retry with the same idempotency_key is
      // allowed to run again instead of being replayed or blocked forever.
      const msg = publishErr instanceof Error ? publishErr.message : "Unknown error";
      await supabase.from("meta_campaign_publish_jobs")
        .update({ status: "failed", error: publishErr instanceof UncertainPublish ? `uncertain:${msg}` : msg })
        .eq("company_id", companyId).eq("idempotency_key", idempotency_key);
      throw publishErr;
    }
  } catch (e) {
    console.error("meta-publish-campaign error:", e);
    const msg = e instanceof Error ? e.message : "Unknown error";
    return new Response(
      JSON.stringify({ error: msg, detail: msg }),
      { status: e instanceof PublishInputError ? 400 : 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}));
