import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { requireActiveCompany } from "../_shared/subscriptionGate.ts";
import { isTelephonyManager } from "../_shared/telephony.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(withSentry("phone-provision", async (req) => {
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

    const { data: profile } = await supabase
      .from("profiles")
      .select("company_id")
      .eq("user_id", user.id)
      .single();
    if (!profile?.company_id) throw new Error("No company");

    if (!(await isTelephonyManager(supabase, user.id))) {
      return new Response(JSON.stringify({ error: "Only an owner or admin can buy numbers" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const paywall = await requireActiveCompany(profile.company_id);
    if (paywall) return paywall;

    const twilioSid = Deno.env.get("TWILIO_SID");
    const twilioToken = Deno.env.get("TWILIO_TOKEN");
    if (!twilioSid || !twilioToken) throw new Error("Twilio credentials not configured");

    const body = await req.json().catch(() => ({}));
    const areaCode = /^[0-9]{2,5}$/.test(String(body?.areaCode ?? "")) ? String(body.areaCode) : "45";

    // Take the company's place under the limit before money is spent.
    const { data: purchaseId, error: limitErr } = await supabase.rpc("reserve_phone_purchase", { _company_id: profile.company_id, _user_id: user.id });
    if (limitErr) throw new Error(limitErr.message);

    // Buy number from Twilio
    const twilioRes = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/IncomingPhoneNumbers.json`,
      {
        method: "POST",
        headers: {
          Authorization: "Basic " + btoa(`${twilioSid}:${twilioToken}`),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ AreaCode: areaCode }),
      }
    );

    if (!twilioRes.ok) {
      const err = await twilioRes.text();
      // A 4xx is a definite refusal; anything else may have bought a number.
      if (twilioRes.status < 500) await supabase.from("phone_purchases").update({ status: "failed" }).eq("id", purchaseId);
      throw new Error(`Twilio error: ${err}`);
    }

    const twilioData = await twilioRes.json();
    await supabase.from("phone_purchases").update({ phone_number: twilioData.phone_number, twilio_sid: twilioData.sid }).eq("id", purchaseId);

    // Store in DB using service role for insert
    const serviceClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: provision, error: dbErr } = await serviceClient
      .from("phone_provisions")
      .insert({
        company_id: profile.company_id,
        phone_number: twilioData.phone_number,
        twilio_sid: twilioData.sid,
      })
      .select()
      .single();

    if (dbErr) {
      // Without a record it cannot be released later: give it back now.
      const undo = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/IncomingPhoneNumbers/${twilioData.sid}.json`,
        { method: "DELETE", headers: { Authorization: "Basic " + btoa(`${twilioSid}:${twilioToken}`) } },
      );
      if (undo.ok) await supabase.from("phone_purchases").update({ status: "failed" }).eq("id", purchaseId);
      else console.error("orphaned Twilio number", twilioData.sid, undo.status);
      throw new Error(`DB error: ${dbErr.message}`);
    }
    await supabase.from("phone_purchases").update({ status: "completed" }).eq("id", purchaseId);

    return new Response(JSON.stringify(provision), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}));
