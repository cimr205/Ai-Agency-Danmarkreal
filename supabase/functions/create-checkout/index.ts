import { withSentry } from "../_shared/sentry.ts";
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";
import { assertOnlyCheckout, assertPricesExcludeVat, CheckoutConflictError, hasHadTrial, prepareSubscriptionCheckout } from "../_shared/stripeBilling.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const PRICE_ID_DKK = "price_1TIWHDRmhuA1UO2DtPQydBJs";
const PRICE_ID_USD = "price_1TRI6CRmhuA1UO2DFwPscuN5";

// Per-module seat pricing (DKK only for now — USD equivalents not yet set up).
const MODULE_PRICE_IDS_DKK: Record<string, string> = {
  crm: "price_1U5RJgRmhuA1UO2D43qQ61hB",
  hr: "price_1U5RMdRmhuA1UO2DpbJm3pHJ",
  marketing: "price_1U5ROMRmhuA1UO2D6cZX229M",
  finance: "price_1U5RQ0RmhuA1UO2DEUz0Meg4",
};

serve(withSentry("create-checkout", async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  try {
    const authHeader = req.headers.get("Authorization")!;
    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabaseClient.auth.getUser(token);
    if (userError || !userData.user?.email) throw new Error("Not authenticated");

    const user = userData.user;

    // Get company info for seat limit
    const { data: profile } = await supabaseClient
      .from("profiles")
      .select("company_id")
      .eq("user_id", user.id)
      .single();

    if (!profile?.company_id) throw new Error("No company found");

    const { data: company } = await supabaseClient
      .from("companies")
      .select("id, name, seat_limit_trial, trial_ends_at, stripe_customer_id, stripe_subscription_id")
      .eq("id", profile.company_id)
      .single();

    if (!company) throw new Error("Company not found");

    // Only the owner/company admin may start a subscription for the
    // company. bootstrap_company() makes the creating user company_admin
    // atomically, so this doesn't block the normal onboarding flow.
    const { data: isAdmin } = await supabaseClient.rpc("is_company_admin", { _user_id: user.id });
    if (!isAdmin) {
      return new Response(JSON.stringify({ error: "Only the company owner or admin can start a subscription" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const currency = (body.currency || "dkk").toLowerCase() === "usd" ? "usd" : "dkk";
    const locale = body.locale === "en" ? "en" : "da";
    const billingMode = body.billing_mode === "per_module" ? "per_module" : "full_suite";

    // modules: { crm?: number, hr?: number, marketing?: number, finance?: number }
    const modules = (body.modules && typeof body.modules === "object") ? body.modules as Record<string, number> : {};

    let lineItems: { price: string; quantity: number }[] = [];
    let totalSeats = 0;

    if (billingMode === "per_module") {
      if (currency === "usd") {
        throw new Error("Per-module billing is only available in DKK today");
      }
      for (const [module, seats] of Object.entries(modules)) {
        const count = Number(seats) || 0;
        if (count <= 0) continue;
        const priceId = MODULE_PRICE_IDS_DKK[module];
        if (!priceId) throw new Error(`Unknown module: ${module}`);
        lineItems.push({ price: priceId, quantity: count });
        totalSeats += count;
      }
      if (lineItems.length === 0) throw new Error("Select at least one module with seats");
    } else {
      const seatLimit = body.seat_limit || company.seat_limit_trial || 5;
      const priceId = currency === "usd" ? PRICE_ID_USD : PRICE_ID_DKK;
      lineItems = [{ price: priceId, quantity: seatLimit }];
      totalSeats = seatLimit;
    }

    const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeSecretKey) throw new Error("STRIPE_SECRET_KEY not configured");
    const stripe = new Stripe(stripeSecretKey, { apiVersion: "2025-08-27.basil" });

    await assertPricesExcludeVat(stripe, lineItems.map((item) => item.price));

    // Find or create customer
    let customerId: string | null = company.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        name: company.name,
        metadata: { company_id: company.id, user_id: user.id },
      });

      // Save customer ID to company, unless a simultaneous request saved one
      // first: the checks below only work when both use the same customer.
      const { error: saveError } = await supabaseClient
        .from("companies")
        .update({ stripe_customer_id: customer.id })
        .eq("id", company.id)
        .is("stripe_customer_id", null);
      const { data: saved, error: readError } = await supabaseClient
        .from("companies")
        .select("stripe_customer_id")
        .eq("id", company.id)
        .single();
      if (saveError || readError || !saved?.stripe_customer_id) throw new Error("Could not save the Stripe customer");
      customerId = saved.stripe_customer_id as string;
    }

    // A company whose subscription has ended may buy again; one with a live
    // subscription (or when Stripe cannot confirm) may not.
    const earlierSubscriptions = await prepareSubscriptionCheckout(stripe, {
      customerId,
      storedSubscriptionId: company.stripe_subscription_id,
    });
    const hadTrial = hasHadTrial(company.trial_ends_at, earlierSubscriptions);

    const origin = req.headers.get("origin") || "https://bridge-orbit-core.lovable.app";

    // One free trial per company (3 days). A company that already had one pays from day one.
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      line_items: lineItems,
      mode: "subscription",
      payment_method_collection: "always",
      // Stripe Tax adds VAT on top of our prices, from the company's address
      // and VAT number. Both are saved on the customer for later invoices.
      automatic_tax: { enabled: true },
      billing_address_collection: "required",
      tax_id_collection: { enabled: true },
      customer_update: { address: "auto", name: "auto" },
      locale: locale === "en" ? "en" : "da",
      subscription_data: {
        ...(hadTrial ? {} : { trial_period_days: 3 }),
        metadata: { company_id: company.id, currency, billing_mode: billingMode },
      },
      success_url: `${origin}/${locale}/app/dashboard?subscription=success`,
      cancel_url: `${origin}/${locale}/app/onboarding?subscription=cancelled`,
    });

    await assertOnlyCheckout(stripe, customerId, session.id);

    // Opening checkout grants nothing by itself. check-subscription sets the
    // trial and status from Stripe once the subscription actually exists —
    // otherwise re-opening checkout (e.g. after a cancelled card entry) would
    // keep re-granting/extending the trial indefinitely.
    await supabaseClient
      .from("companies")
      .update({
        seat_limit_trial: totalSeats,
        billing_mode: billingMode,
      })
      .eq("id", company.id);

    if (billingMode === "per_module") {
      const rows = Object.entries(modules)
        .filter(([, seats]) => (Number(seats) || 0) > 0)
        .map(([module, seats]) => ({
          company_id: company.id,
          module,
          seat_count: Number(seats),
          stripe_price_id: MODULE_PRICE_IDS_DKK[module],
        }));
      if (rows.length > 0) {
        await supabaseClient.from("company_module_seats").upsert(rows, { onConflict: "company_id,module" });
      }
    }

    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("[CREATE-CHECKOUT] Error:", msg);
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: error instanceof CheckoutConflictError ? 409 : 500,
    });
  }
}));
