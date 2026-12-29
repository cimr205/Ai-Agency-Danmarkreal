import { withSentry } from "../_shared/sentry.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { getCompanyAI, AI_NOT_CONNECTED_MESSAGE, describeOpenAIError } from "../_shared/aiConnection.ts";
import { budgetedFetch } from "../_shared/aiBudget.ts";
import { requireActiveCompany } from "../_shared/subscriptionGate.ts";
import { contactEmail, isRecipient } from "../_shared/emailRecipients.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(withSentry("ai-email-writer", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("authorization") || "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: { user } } = await supabase.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
    if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // Service-role client bypasses RLS, so tenant isolation must be enforced explicitly here.
    const { data: callerProfile } = await supabase.from("profiles").select("company_id").eq("user_id", user.id).single();
    if (!callerProfile?.company_id) return new Response(JSON.stringify({ error: "No company associated" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const paywall = await requireActiveCompany(callerProfile.company_id);
    if (paywall) return paywall;

    const { lead_id, tone, purpose, custom_context } = await req.json();
    if (!lead_id) return new Response(JSON.stringify({ error: "lead_id required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // Fetch lead data, scoped to the caller's own company
    const { data: lead, error: leadErr } = await supabase
      .from("customers")
      .select("*")
      .eq("id", lead_id)
      .eq("company_id", callerProfile.company_id)
      .eq("record_type", "lead")
      .single();
    if (leadErr || !lead) return new Response(JSON.stringify({ error: "Lead not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    if (!contactEmail(lead.email)) {
      return new Response(JSON.stringify({ error: "Leadet har ingen gyldig email. / The lead has no valid email address.", code: "LEAD_WITHOUT_EMAIL" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Counted after the checks above, so a lead without an email costs nothing.
    const { data: withinQuota } = await supabase.rpc("increment_usage_quota", { _company_id: callerProfile.company_id, _quota_type: "ai_email_writer" });
    if (withinQuota === false) return new Response(JSON.stringify({ error: "Monthly AI limit reached for your company." }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const ai = await getCompanyAI(supabase, callerProfile.company_id);
    if (!ai) return new Response(JSON.stringify({ error: AI_NOT_CONNECTED_MESSAGE }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // Fetch sender profile
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, email")
      .eq("user_id", user.id)
      .single();

    // Fetch company info
    const { data: company } = await supabase
      .from("companies")
      .select("name, industry, website")
      .eq("id", lead.company_id)
      .single();

    // Earlier emails to this lead, among the caller's 300 most recent ones.
    // This client bypasses RLS, and under RLS users can only read their own
    // emails, so never search colleagues' mailboxes. Recipients are stored as
    // "a@b.dk" or "Name <a@b.dk>", so they are compared here, not in SQL.
    const { data: recentEmails, error: emailsErr } = await supabase
      .from("emails")
      .select("subject, snippet, from_address, to_addresses")
      .eq("company_id", callerProfile.company_id)
      .eq("user_id", user.id)
      .order("received_at", { ascending: false })
      .limit(300);
    if (emailsErr) console.error("ai-email-writer: could not read earlier emails:", emailsErr.message);
    const prevEmails = (recentEmails ?? []).filter((e) => isRecipient(e.to_addresses, lead.email)).slice(0, 3);

    const emailTone = tone || "professional";
    const emailPurpose = purpose || "cold_outreach";

    const prompt = `Du er en elite B2B-salgskommunikationsekspert for danske virksomheder. Skriv en personaliseret email.

AFSENDER:
- Navn: ${profile?.full_name || "Sælger"}
- Email: ${profile?.email || ""}
- Virksomhed: ${company?.name || "Vores virksomhed"}
- Branche: ${company?.industry || "Ikke angivet"}
- Website: ${company?.website || ""}

MODTAGER (LEAD):
- Navn: ${lead.name}
- Email: ${lead.email}
- Virksomhed: ${lead.company_name || "Ukendt"}
- Telefon: ${lead.phone || "Ingen"}
- Status: ${lead.status}
- Score: ${lead.score || "Ikke scored"}
- Noter: ${lead.notes || "Ingen"}
- AI Anbefaling: ${lead.ai_recommendation || "Ingen"}

TIDLIGERE KOMMUNIKATION:
${prevEmails?.length ? prevEmails.map(e => `- "${e.subject}" fra ${e.from_address}: ${e.snippet}`).join("\n") : emailsErr ? "Kunne ikke hentes. Antag ikke, at det er første kontakt." : "Ingen fundet blandt de seneste emails"}

${custom_context ? `EKSTRA KONTEKST FRA BRUGER:\n${custom_context}` : ""}

INSTRUKTIONER:
- Formål: ${emailPurpose === "cold_outreach" ? "Kold outreach — første kontakt" : emailPurpose === "follow_up" ? "Opfølgning" : emailPurpose === "meeting_request" ? "Mødebooking" : emailPurpose === "proposal" ? "Tilbudspræsentation" : emailPurpose}
- Tone: ${emailTone === "professional" ? "Professionel og direkte" : emailTone === "casual" ? "Afslappet og personlig" : emailTone === "urgent" ? "Presserende med deadline" : emailTone}
- Skriv på dansk
- Emailen skal føles som om afsenderen har brugt 30 minutter på research
- Referencér specifikke ting om modtagerens virksomhed/branche
- Maks 150 ord i body
- Inkludér en klar CTA

Returnér JSON med "subject" og "body" felter.`;

    const response = await budgetedFetch(supabase, callerProfile.company_id, "email-writer")(ai.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ai.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: ai.model, models: ai.models,
        reasoning: { effort: "none" },
        messages: [{ role: "user", content: prompt + "\n\nIMPORTANT: Return ONLY valid JSON with keys \"subject\" and \"body\". No markdown, no code fences, just raw JSON." }],
      }),
    });

    if (!response.ok) {
      const { status, message } = await describeOpenAIError(response, ai.provider);
      return new Response(JSON.stringify({ error: message }), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const aiData = await response.json();
    const rawContent = aiData.choices?.[0]?.message?.content || "";

    // Parse JSON from response, handling possible markdown code fences
    let email: { subject: string; body: string };
    try {
      const clean = rawContent.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
      const start = clean.indexOf("{");
      const end = clean.lastIndexOf("}");
      email = JSON.parse(start >= 0 && end > start ? clean.slice(start, end + 1) : clean);
    } catch {
      // Try to extract from tool call as fallback
      const toolCall = aiData.choices?.[0]?.message?.tool_calls?.[0];
      if (toolCall) {
        email = JSON.parse(toolCall.function.arguments);
      } else {
        throw new Error("Could not parse AI response as JSON");
      }
    }

    if (!email.subject || !email.body) throw new Error("Missing subject or body in AI response");

    return new Response(JSON.stringify(email), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("ai-email-writer error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}));
