// Public sitemap for the offer portal (verify_jwt = false), served as
// /sitemap-portal.xml on the website. Read live, so a company that leaves the
// portal disappears without a new deploy.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { withSentry } from "../_shared/sentry.ts";
import { portalSitemap } from "../_shared/portalSitemap.ts";

Deno.serve(withSentry("portal-sitemap", async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc("portal_listings");
  if (error) {
    console.error("portal-sitemap", error.message);
    return new Response("unavailable", { status: 503 });
  }
  return new Response(portalSitemap("https://www.aiagencydanmark.dk", data ?? []), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}));
