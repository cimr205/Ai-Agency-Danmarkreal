import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { isTelephonyManager } from "../_shared/telephony.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(withSentry("phone-release", async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("Missing auth");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: { user }, error: authErr } = await supabase.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
    if (authErr || !user) throw new Error("Unauthorized");

    const { id } = await req.json();
    if (!id) throw new Error("Missing provision id");

    // Fetch the provision record
    const serviceClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: existing, error: fetchErr } = await serviceClient
      .from("phone_provisions")
      .select("*")
      .eq("id", id)
      .single();

    if (fetchErr || !existing) throw new Error("Provision not found");

    // Verify user belongs to same company
    const { data: profile } = await supabase
      .from("profiles")
      .select("company_id")
      .eq("user_id", user.id)
      .single();

    if (profile?.company_id !== existing.company_id) throw new Error("Unauthorized");
    // No paywall here: an expired company must still be able to stop the cost.
    if (!(await isTelephonyManager(supabase, user.id))) throw new Error("Only an owner or admin can release numbers");

    const twilioSid = Deno.env.get("TWILIO_SID");
    const twilioToken = Deno.env.get("TWILIO_TOKEN");

    // Release on the account that holds the number: the company's own first,
    // then the platform's. The record stays until Twilio has confirmed.
    if (existing.twilio_sid) {
      const { data: own } = await serviceClient.from("twilio_accounts")
        .select("account_sid, auth_token, api_key_sid, api_key_secret").eq("company_id", existing.company_id).maybeSingle();
      const accounts: { sid: string; user: string; secret: string }[] = [];
      if (own?.account_sid && own.account_sid !== twilioSid && (own.api_key_secret || own.auth_token)) {
        accounts.push({ sid: own.account_sid, user: own.api_key_sid || own.account_sid, secret: own.api_key_secret || own.auth_token });
      }
      if (twilioSid && twilioToken) accounts.push({ sid: twilioSid, user: twilioSid, secret: twilioToken });
      if (!accounts.length) throw new Error("Twilio is not configured; the number was not released");
      let released = false;
      for (const account of accounts) {
        const twilioRes = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${account.sid}/IncomingPhoneNumbers/${existing.twilio_sid}.json`,
          { method: "DELETE", headers: { Authorization: "Basic " + btoa(`${account.user}:${account.secret}`) } },
        );
        if (twilioRes.ok) { released = true; break; }
        if (twilioRes.status !== 404) throw new Error(`Twilio release error: ${await twilioRes.text()}`);
      }
      // It may still be billed on an account that is no longer connected.
      if (!released) throw new Error("The number was not found on the connected Twilio accounts and was not released");
    }

    // Delete from DB
    const { error: delErr } = await serviceClient
      .from("phone_provisions")
      .delete()
      .eq("id", id);

    if (delErr) throw new Error(`DB error: ${delErr.message}`);

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}));
