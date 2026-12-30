import { withSentry } from "../_shared/sentry.ts";
import { contactEmail } from "../_shared/emailRecipients.ts";
import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { corsHeaders } from "../_shared/cors.ts";
import { assertSupportedVat, netLines, pushOnce } from "../_shared/accountingPush.ts";
import { requireCompanyAuth } from "../_shared/auth.ts";
import { isCompanyManager } from "../_shared/roles.ts";

const DINERO_TOKEN_URL = "https://connect.visma.com/connect/token";
const DINERO_API_BASE = "https://api.dinero.dk/v1";

type DineroConnection = {
  id: string;
  company_id: string;
  dinero_organization_id: string;
  access_token: string;
  refresh_token: string;
  token_expires_at: string;
};

async function getValidAccessToken(supabase: SupabaseClient, conn: DineroConnection): Promise<string> {
  const expiresAt = new Date(conn.token_expires_at).getTime();
  if (expiresAt - Date.now() > 60_000) return conn.access_token;

  const clientId = Deno.env.get("DINERO_CLIENT_ID")!;
  const clientSecret = Deno.env.get("DINERO_CLIENT_SECRET")!;
  const basicAuth = btoa(`${clientId}:${clientSecret}`);

  const res = await fetch(DINERO_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basicAuth}` },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: conn.refresh_token }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    await supabase.from("dinero_connections").update({ status: "error", last_sync_error: "refresh_failed" }).eq("id", conn.id);
    throw new Error("Failed to refresh Dinero token — reconnect required");
  }

  const newExpiresAt = new Date(Date.now() + data.expires_in * 1000).toISOString();
  await supabase
    .from("dinero_connections")
    .update({
      access_token: data.access_token,
      refresh_token: data.refresh_token || conn.refresh_token,
      token_expires_at: newExpiresAt,
      status: "connected",
    })
    .eq("id", conn.id);

  return data.access_token;
}

async function dineroFetch(token: string, orgId: string, path: string, init?: RequestInit) {
  const res = await fetch(`${DINERO_API_BASE}/${orgId}${path}`, {
    ...init,
    headers: { ...(init?.headers || {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const text = await res.text();
  // The status must survive an error page that is not JSON.
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { if (res.ok) throw e; data = text.slice(0, 500); }
  if (!res.ok) throw Object.assign(new Error(`Dinero API ${path} failed: ${res.status} ${JSON.stringify(data)}`), { status: res.status });
  return data;
}

Deno.serve(withSentry("dinero-sync", async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const ctx = await requireCompanyAuth(req);
    if (ctx instanceof Response) return ctx;
    const { supabase, user, companyId } = ctx;
    if (!(await isCompanyManager(ctx.supabase, ctx.user.id))) {
      return new Response(JSON.stringify({ error: "Only an owner or admin can manage accounting" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const { action, customer_id, invoice_id, retry_unconfirmed } = await req.json();

    const { data: conn } = await supabase.from("dinero_connections").select("*").eq("company_id", companyId).single();
    if (!conn || conn.status !== "connected") {
      return new Response(JSON.stringify({ error: "Dinero not connected" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const token = await getValidAccessToken(supabase, conn as DineroConnection);
    const orgId = conn.dinero_organization_id;

    if (action === "push_customer") {
      const { data: customer, error } = await supabase.from("customers").select("*").eq("id", customer_id).eq("company_id", companyId).single();
      if (error || !customer) throw new Error("Customer not found");

      const payload = {
        name: customer.name,
        email: contactEmail(customer.email) ?? undefined,
        phone: customer.phone || undefined,
        address: customer.address || undefined,
        vatNumber: customer.vat_number || undefined,
        isPerson: customer.customer_type !== "business",
      };

      let dinero;
      if (customer.dinero_contact_guid) {
        dinero = await dineroFetch(token, orgId, `/contacts/${customer.dinero_contact_guid}`, { method: "PUT", body: JSON.stringify(payload) });
      } else {
        dinero = await dineroFetch(token, orgId, `/contacts`, { method: "POST", body: JSON.stringify(payload) });
      }

      await supabase.from("customers").update({
        dinero_contact_guid: dinero.ContactGuid || dinero.contactGuid || customer.dinero_contact_guid,
        accounting_synced_at: new Date().toISOString(),
      }).eq("id", customer_id);

      return new Response(JSON.stringify({ success: true, dinero_contact: dinero }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (action === "push_invoice") {
      const { data: invoice, error } = await supabase.from("invoices").select("*, customers(*)").eq("id", invoice_id).eq("company_id", companyId).single();
      if (error || !invoice) throw new Error("Invoice not found");
      if (invoice.dinero_voucher_guid) {
        return new Response(JSON.stringify({ success: true, already_synced: true, external_ref: String(invoice.dinero_voucher_guid) }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      // Before anything is created at the provider.
      assertSupportedVat(invoice);

      let contactGuid = invoice.customers?.dinero_contact_guid;
      if (!contactGuid && invoice.customers) {
        const contact = await dineroFetch(token, orgId, `/contacts`, {
          method: "POST",
          body: JSON.stringify({ name: invoice.customers.name, email: contactEmail(invoice.customers.email) ?? undefined, vatNumber: invoice.customers.vat_number }),
        });
        contactGuid = contact.ContactGuid || contact.contactGuid;
        await supabase.from("customers").update({ dinero_contact_guid: contactGuid }).eq("id", invoice.customer_id);
      }

      const payload = {
        contactGuid,
        date: invoice.issued_at,
        currency: invoice.currency,
        dueDate: invoice.due_date || undefined,
        productLines: netLines(invoice),
      };

      let dinero: Record<string, unknown> | null = null;
      const pushed = await pushOnce(supabase, { companyId, invoiceId: invoice_id, provider: "dinero", retryUnconfirmed: retry_unconfirmed === true }, async () => {
        dinero = await dineroFetch(token, orgId, `/invoices`, { method: "POST", body: JSON.stringify(payload) });
        return (dinero?.Guid || dinero?.guid || null) as string | null;
      });

      await supabase.from("invoices").update({
        dinero_voucher_guid: pushed.externalRef,
        accounting_synced_at: new Date().toISOString(),
      }).eq("id", invoice_id);

      return new Response(JSON.stringify({ success: true, dinero_invoice: dinero, already_synced: pushed.replay }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (action === "pull_customers") {
      const contacts = await dineroFetch(token, orgId, `/contacts`);
      const list = Array.isArray(contacts) ? contacts : contacts?.Collection || [];

      let imported = 0;
      for (const c of list) {
        const guid = c.ContactGuid || c.contactGuid;
        if (!guid || !c.Name) continue;
        const { data: existing } = await supabase.from("customers").select("id").eq("company_id", companyId).eq("dinero_contact_guid", guid).maybeSingle();
        if (existing) continue;

        await supabase.from("customers").insert({
          company_id: companyId,
          name: c.Name || c.name,
          email: c.Email || c.email || `${(c.Name || "kunde").toLowerCase().replace(/\s+/g, ".")}@ukendt.dk`,
          phone: c.Phone || c.phone || null,
          vat_number: c.VatNumber || c.vatNumber || null,
          dinero_contact_guid: guid,
          created_by: user.id,
          accounting_synced_at: new Date().toISOString(),
        });
        imported++;
      }

      return new Response(JSON.stringify({ success: true, imported }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    console.error("dinero-sync error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
}));
