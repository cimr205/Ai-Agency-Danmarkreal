import { withSentry } from "../_shared/sentry.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import {
  isMalformedCvr,
  lookupCompanyByCvr,
  LookupUnavailableError,
  normalizeCvr,
  searchCompaniesByName,
} from "../_shared/companyLookup.ts";
import { companyLookupDeps } from "../_shared/companyLookupCache.ts";

// Per user and per isolate. Leaves room for autocomplete while typing.
const rateLimits = new Map<string, number[]>();
const RATE_LIMIT_WINDOW = 60_000;
const RATE_LIMIT_MAX = 40;
const MIN_NAME_LENGTH = 3;
const MAX_SEARCH_LENGTH = 200;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const hits = (rateLimits.get(userId) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW);
  if (hits.length >= RATE_LIMIT_MAX) return false;
  hits.push(now);
  rateLimits.set(userId, hits);
  return true;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/**
 * POST { search } where search is a CVR number (with or without DK) or a
 * company name. Read-only: it never creates or changes a customer.
 */
Deno.serve(withSentry("cvr-search", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader) return json({ error: "Ikke autoriseret" }, 401);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: { user }, error: authError } = await supabase.auth.getUser(
      authHeader.replace(/^Bearer\s+/i, ""),
    );
    if (authError || !user) return json({ error: "Ikke autoriseret" }, 401);

    // Rate-limited per user, not per company: CVR lookup is used during
    // onboarding, before a company (and therefore profile.company_id)
    // exists yet. The data is public registry data, so there is nothing
    // tenant-specific to scope here; any authenticated user is fine.
    if (!checkRateLimit(user.id)) {
      return json({ error: "For mange forespørgsler. Vent venligst et minut.", code: "RATE_LIMITED" }, 429);
    }

    let body: { search?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Ugyldig request body", code: "INVALID_INPUT" }, 400);
    }

    const search = typeof body?.search === "string" ? body.search.trim() : "";
    if (search.length > MAX_SEARCH_LENGTH) {
      return json({ error: "Søgningen er for lang (max 200 tegn)", code: "INVALID_INPUT" }, 400);
    }
    if (isMalformedCvr(search)) {
      return json({ error: "Et CVR-nummer skal have 8 cifre", code: "INVALID_CVR" }, 400);
    }

    const cvr = normalizeCvr(search);
    if (!cvr && search.length < MIN_NAME_LENGTH) {
      return json({ error: "Søgning skal indeholde mindst 3 tegn", code: "INVALID_INPUT" }, 400);
    }

    const deps = companyLookupDeps(supabase);
    return json(cvr ? await lookupCompanyByCvr(cvr, deps) : await searchCompaniesByName(search, deps));
  } catch (err) {
    if (err instanceof LookupUnavailableError) {
      return json({
        error: "Virksomhedsopslaget er ikke tilgængeligt lige nu. Du kan udfylde felterne manuelt.",
        code: "LOOKUP_UNAVAILABLE",
      }, 503);
    }
    console.error("CVR search error:", err instanceof Error ? err.message : "Unknown error");
    return json({ error: "Intern fejl. Prøv igen.", code: "INTERNAL_ERROR" }, 500);
  }
}));
