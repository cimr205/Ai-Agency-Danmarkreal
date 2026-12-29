// Drafts a topic and script for one calendar video. Returns the draft only:
// nothing is stored until a person saves it (ugc_update_item).
//
// body: { item_id, topic? }

import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { requireActiveCompany } from "../_shared/subscriptionGate.ts";
import { COMPOSER_ROLES, env, forbidden, hasAny, json, socialAuth } from "../_shared/socialEdge.ts";
import { draftScript, modelsFor } from "../_shared/ugc/draft.ts";

Deno.serve(withSentry("ugc-draft", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ctx = await socialAuth(req);
  if (ctx instanceof Response) return ctx;
  if (!hasAny(ctx, COMPOSER_ROLES)) return forbidden();
  const gate = await requireActiveCompany(ctx.companyId);
  if (gate) return gate;

  const body = await req.json().catch(() => ({}));
  const { data: item } = await ctx.db.from("ugc_items").select("id,topic")
    .eq("id", String(body.item_id ?? "")).eq("company_id", ctx.companyId).neq("status", "cancelled").maybeSingle();
  if (!item) return json({ error: "not_found" }, 404);

  const apiKey = env("OPENROUTER_API_KEY");
  if (!apiKey) return json({ error: "ai_not_configured" }, 503);

  // Shared free quota: one company must not use it up for the others.
  const { data: withinQuota, error: quotaError } = await ctx.db.rpc("increment_usage_quota", { _company_id: ctx.companyId, _quota_type: "ugc_drafts" });
  if (quotaError) return json({ error: "quota_unavailable" }, 503);
  if (withinQuota === false) return json({ error: "ai_limit" }, 429);

  const [{ data: plan }, { data: company }, { data: others }] = await Promise.all([
    ctx.db.from("ugc_plans").select("brief,language,trend_notes").eq("company_id", ctx.companyId).maybeSingle(),
    ctx.db.from("companies").select("name").eq("id", ctx.companyId).maybeSingle(),
    ctx.db.from("ugc_items").select("topic").eq("company_id", ctx.companyId).neq("id", item.id).neq("topic", "").neq("status", "cancelled")
      .order("updated_at", { ascending: false }).limit(10),
  ]);

  const result = await draftScript(
    {
      companyName: company?.name ?? "",
      brief: plan?.brief ?? "",
      topic: typeof body.topic === "string" && body.topic.trim() ? body.topic.trim().slice(0, 200) : item.topic,
      language: plan?.language ?? "da",
      trendNotes: plan?.trend_notes ?? "",
      recentTopics: (others ?? []).map((r: { topic: string }) => r.topic),
    },
    { apiKey, models: modelsFor("script", env("UGC_SCRIPT_MODELS")) },
    { fetch, now: Date.now, log: (m) => console.warn(m) },
  );
  if (!result.ok) return json({ error: result.error }, result.error === "ai_busy" ? 429 : 502);
  return json(result);
}));
