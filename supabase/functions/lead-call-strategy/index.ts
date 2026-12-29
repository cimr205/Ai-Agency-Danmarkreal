import { withSentry } from "../_shared/sentry.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { AI_NOT_CONNECTED_MESSAGE, describeOpenAIError, getCompanyAI } from "../_shared/aiConnection.ts";
import { budgetedFetch } from "../_shared/aiBudget.ts";
import { requireActiveCompany } from "../_shared/subscriptionGate.ts";
import {
  learnFromOutcomes,
  type OutcomeCall,
  parseStrategy,
  STRATEGY_SYSTEM_PROMPT,
  strategyBlock,
  strategyUserPrompt,
  type StrategyOffer,
} from "../_shared/callStrategy.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

/**
 * POST { lead_id }: builds a call strategy for one of the caller's own leads
 * and saves it on the lead. Everything is loaded on the server by company:
 * nothing about the lead or the offers is taken from the browser.
 */
const STRATEGY_ATTEMPTS = 2;

Deno.serve(withSentry("lead-call-strategy", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await client.auth.getUser(token);
  if (!user) return json({ error: "Ikke autoriseret" }, 401);

  const { data: profile } = await client.from("profiles").select("company_id").eq("user_id", user.id).single();
  const companyId = profile?.company_id as string | undefined;
  if (!companyId) return json({ error: "Ingen virksomhed" }, 403);
  const { data: readonly } = await client.rpc("is_readonly", { _user_id: user.id });
  if (readonly === true) return json({ error: "Læseadgang kan ikke lave strategier" }, 403);
  const paywall = await requireActiveCompany(companyId);
  if (paywall) return paywall;

  let leadId: unknown;
  try { ({ lead_id: leadId } = await req.json()); } catch { /* handled below */ }
  if (typeof leadId !== "string" || !/^[0-9a-f-]{36}$/i.test(leadId)) return json({ error: "lead_id mangler" }, 400);

  const { data: lead } = await client.from("customers")
    .select("id, name, company_name, industry, city, notes, tags")
    .eq("id", leadId).eq("company_id", companyId).maybeSingle();
  if (!lead) return json({ error: "Lead ikke fundet" }, 404);

  const since = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [{ data: offerRows }, { data: icpRows }, { data: callRows }] = await Promise.all([
    client.from("tenant_offers").select("name, description, target_customers, not_included, price_note")
      .eq("company_id", companyId).eq("status", "approved").order("created_at").limit(10),
    client.from("icp_profiles").select("name, pain_points, desired_services, target_roles, is_default")
      .eq("company_id", companyId).order("is_default", { ascending: false }).limit(1),
    // Outcomes and the lead's industry and saved strategy only; no names, numbers or notes.
    client.from("power_dialer_calls")
      .select("lead_id, outcome, dialed_at, lead:customers!power_dialer_calls_lead_id_fkey(industry, ai_recommendation)")
      .eq("company_id", companyId).gte("dialed_at", since)
      .order("dialed_at", { ascending: false }).limit(5000),
  ]);
  const offers = (offerRows ?? []) as StrategyOffer[];

  // No AI call, and no quota used, when a strategy can't or mustn't be made.
  const block = strategyBlock(lead, offers);
  if (block) return json({ blocked: block });

  const { data: withinQuota } = await client.rpc("increment_usage_quota", { _company_id: companyId, _quota_type: "ai_call_script" });
  if (withinQuota === false) return json({ error: "Virksomhedens månedlige AI-grænse er nået" }, 429);

  const calls: OutcomeCall[] = ((callRows ?? []) as Array<{
    lead_id: string; outcome: string; dialed_at: string;
    lead: { industry: string | null; ai_recommendation: string | null } | null;
  }>).map((c) => ({
    lead_id: c.lead_id, outcome: c.outcome, dialed_at: c.dialed_at,
    industry: c.lead?.industry ?? null, strategy: c.lead?.ai_recommendation ?? null,
  }));
  const learning = learnFromOutcomes(calls, offers.map((o) => o.name));

  const ai = await getCompanyAI(client, companyId);
  if (!ai) return json({ error: AI_NOT_CONNECTED_MESSAGE }, 400);

  // Free models now and then send broken or cut-off JSON; one more try
  // usually gets a usable answer, often from the next model in the chain.
  let strategy: ReturnType<typeof parseStrategy> = null;
  for (let attempt = 1; attempt <= STRATEGY_ATTEMPTS && !strategy; attempt++) {
    let aiResp: Response;
    try {
      aiResp = await budgetedFetch(client, companyId, "call-strategy")(ai.url, {
        signal: AbortSignal.timeout(45_000),
        method: "POST",
        headers: { Authorization: `Bearer ${ai.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: ai.model, models: ai.models,
          temperature: 0.3,
          max_tokens: 2500,
          messages: [
            { role: "system", content: STRATEGY_SYSTEM_PROMPT },
            { role: "user", content: strategyUserPrompt(lead, offers, icpRows?.[0] ?? null, learning) },
          ],
        }),
      });
    } catch {
      return json({ error: "AI'en svarede ikke i tide. Prøv igen." }, 504);
    }
    if (!aiResp.ok) {
      const { status, message } = await describeOpenAIError(aiResp, ai.provider);
      return json({ error: message }, status);
    }
    const content = (await aiResp.json().catch(() => null))?.choices?.[0]?.message?.content;
    strategy = typeof content === "string" ? parseStrategy(content, offers, new Date(), learning?.reached ?? 0) : null;
    if (!strategy) console.warn(`lead-call-strategy: attempt ${attempt} gave an unusable answer`);
  }
  if (!strategy) return json({ error: "AI'ens svar kunne ikke bruges. Prøv igen." }, 502);

  const { error } = await client.from("customers")
    .update({ ai_recommendation: JSON.stringify(strategy), ai_recommendation_at: strategy.generated_at })
    .eq("id", lead.id).eq("company_id", companyId);
  if (error) return json({ error: "Strategien kunne ikke gemmes" }, 500);
  // Counts only: lead data is personal and commercial data.
  console.log(`lead-call-strategy: ${strategy.status}, ${strategy.questions.length} questions, ${strategy.offers.length} offers, learned from ${strategy.learned_from}`);
  return json({ strategy });
}));
