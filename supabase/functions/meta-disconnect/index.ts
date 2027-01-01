import { withSentry } from "../_shared/sentry.ts";
import { isCompanyManager } from "../_shared/roles.ts";
import { graphClient, removePages } from "../_shared/metaPages.ts";
import { decryptMetaToken } from "../_shared/metaToken.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(withSentry("meta-disconnect", async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing auth" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: { user }, error: authErr } = await userClient.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Derive company_id from the authenticated user's own profile — never trust
    // a client-supplied company_id, which would let anyone disconnect any
    // company's Meta Ads integration.
    const { data: profile } = await supabase
      .from("profiles")
      .select("company_id")
      .eq("user_id", user.id)
      .single();
    const company_id = profile?.company_id;
    if (!company_id) {
      return new Response(JSON.stringify({ error: "No company" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!(await isCompanyManager(supabase, user.id))) {
      return new Response(JSON.stringify({ error: "Only an owner or admin can disconnect Meta" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Stop lead delivery first, while the Page tokens can still be used.
    await removePages({
      db: supabase, companyId: company_id, appId: Deno.env.get("META_APP_ID") ?? "",
      graph: graphClient(Deno.env.get("META_GRAPH_VERSION") ?? "v26.0"),
    }, decryptMetaToken);

    // Delete ad accounts
    const { error: accountsError } = await supabase.from("meta_ad_accounts").delete().eq("company_id", company_id);
    if (accountsError) {
      return new Response(JSON.stringify({ error: "Failed to disconnect", detail: accountsError.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Update connection status
    const { error } = await supabase
      .from("meta_connections")
      .update({
        status: "disconnected",
        disconnected_at: new Date().toISOString(),
        access_token: null,
        access_token_ciphertext: null,
        token_iv: null,
        sync_status: "idle",
        sync_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("company_id", company_id);

    if (error) {
      return new Response(JSON.stringify({ error: "Failed to disconnect", detail: error.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}));
