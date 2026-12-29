import { withSentry } from "../_shared/sentry.ts";
import { DEFAULT_APP_ORIGIN, sanitizeAppReturnUrl } from "../_shared/appReturnUrl.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(withSentry("gmail-oauth-callback", async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Falls back to production English until the state row tells us better.
  let returnUrl = FALLBACK_RETURN_URL;
  const redirectWithError = (error: string) => redirectTo(returnUrl, "gmail_error", error);

  try {
    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const stateParam = url.searchParams.get("state");
    const errorParam = url.searchParams.get("error");

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const supabaseAdmin = createClient(
      SUPABASE_URL,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    // Resolve the server-issued state row rather than trusting a
    // client-decodable blob — same single-use, expiring pattern as the
    // Dinero/e-conomic OAuth callbacks.
    const { data: stateRow } = stateParam
      ? await supabaseAdmin
        .from("oauth_states")
        .select("*")
        .eq("id", stateParam)
        .eq("provider", "gmail")
        .is("consumed_at", null)
        .maybeSingle()
      : { data: null };

    // Re-validated here so a row written before the allow-list existed can't redirect off-site.
    returnUrl = sanitizeAppReturnUrl((stateRow?.metadata as Record<string, unknown> | null)?.return_url) ?? FALLBACK_RETURN_URL;

    if (errorParam) {
      return redirectWithError(errorParam);
    }

    if (!code || !stateParam) {
      return redirectWithError("Missing code or state");
    }

    if (!stateRow) return redirectWithError("Invalid or already-used state");
    if (new Date(stateRow.expires_at) < new Date()) return redirectWithError("Expired state");

    // Consume immediately so the state can't be replayed
    await supabaseAdmin.from("oauth_states").update({ consumed_at: new Date().toISOString() }).eq("id", stateParam);

    const state = { user_id: (stateRow.metadata as Record<string, string>).user_id };

    // This callback carries no user token, so a deactivation since the start is checked here.
    const { data: deactivated, error: memberError } = await supabaseAdmin.rpc("user_is_deactivated", { _user_id: state.user_id });
    if (memberError || deactivated !== false) return redirectWithError("Account deactivated");

    const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID")!;
    const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET")!;
    const redirectUri = `${SUPABASE_URL}/functions/v1/gmail-oauth-callback`;

    // Exchange code for tokens
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenRes.json();
    if (tokenData.error) {
      // Never log the raw token response, even on the error path — if a
      // provider ever echoes a partial/short-lived token alongside an
      // error field, this must not land in logs.
      console.error("Token exchange error:", { error: tokenData.error, error_description: tokenData.error_description });
      return redirectWithError(tokenData.error_description || tokenData.error);
    }

    // Get user email from Google
    const userInfoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const userInfo = await userInfoRes.json();

    // Get user's company_id
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("company_id")
      .eq("user_id", state.user_id)
      .single();

    if (!profile?.company_id) {
      return redirectWithError("No company found");
    }

    const expiresAt = tokenData.expires_in
      ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString()
      : null;

    // Upsert email account
    const { error: upsertErr } = await supabaseAdmin
      .from("email_accounts")
      .upsert({
        user_id: state.user_id,
        company_id: profile.company_id,
        provider: "gmail",
        email_address: userInfo.email,
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token || null,
        token_expires_at: expiresAt,
        scopes: tokenData.scope || "",
        status: "connected",
        connected_at: new Date().toISOString(),
      }, {
        onConflict: "user_id,provider,email_address",
      });

    if (upsertErr) {
      console.error("Upsert error:", upsertErr);
      return redirectWithError("Failed to save connection");
    }

    // Log activity
    await supabaseAdmin.rpc("log_activity", {
      _user_id: state.user_id,
      _company_id: profile.company_id,
      _action_type: "gmail_connected",
      _entity_type: "email_account",
      _description: `Gmail forbundet: ${userInfo.email}`,
    });

    return redirectTo(returnUrl, "gmail_connected", "true");
  } catch (err) {
    console.error("gmail-oauth-callback error:", err);
    return redirectWithError(err instanceof Error ? err.message : String(err));
  }
}));

const FALLBACK_RETURN_URL = `${DEFAULT_APP_ORIGIN}/en/app/email/emails`;

function redirectTo(returnUrl: string, param: string, value: string): Response {
  const location = new URL(returnUrl);
  location.searchParams.set(param, value);
  return new Response(null, { status: 302, headers: { Location: location.toString() } });
}
