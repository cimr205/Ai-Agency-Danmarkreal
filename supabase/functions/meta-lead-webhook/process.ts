// Business logic of meta-lead-webhook, after the Meta signature has been
// verified in index.ts. Kept free of URL imports so it can be tested.

import { claimWebhookReceipt, settleWebhookReceipt } from "../_shared/webhookReceipt.ts";

export interface MetaLeadPayload {
  entry?: Array<{ id?: string; changes?: Array<{ field?: string; value?: { leadgen_id?: string; form_id?: string; ad_id?: string; page_id?: string } }> }>;
}

export interface MetaLead {
  id?: string;
  created_time?: string;
  field_data?: Array<{ name?: string; values?: unknown[] }>;
  campaign_id?: string;
  adset_id?: string;
  ad_id?: string;
  form_id?: string;
}

interface MetaDeps {
  // deno-lint-ignore no-explicit-any
  db: any;
  /** Decrypts the stored page token and fetches the lead from the Graph API; throws on any failure. */
  fetchLead: (leadId: string, connection: { access_token_ciphertext: string; token_iv: string }) => Promise<MetaLead>;
}

export type LeadOutcome = { lead_id: string; status: "processed" | "duplicate" | "in_progress" | "failed" | "unresolved_page" | "unresolved_connection"; result?: unknown };

/** Meta retries a delivery that is not answered 2xx; outcomes that need another attempt make the whole delivery non-2xx. */
export function deliveryStatus(outcomes: LeadOutcome[]): number {
  return outcomes.some((o) => o.status === "failed" || o.status === "in_progress") ? 500 : 200;
}

export async function processMetaLeadPayload(payload: MetaLeadPayload, { db, fetchLead }: MetaDeps): Promise<LeadOutcome[]> {
  const outcomes: LeadOutcome[] = [];
  for (const entry of payload.entry ?? []) for (const change of entry.changes ?? []) {
    if (change.field !== "leadgen") continue;
    const leadId = change.value?.leadgen_id;
    const pageId = change.value?.page_id ?? entry.id;
    if (!leadId || !pageId) continue;

    const { data: source, error: sourceError } = await db.from("meta_webhook_sources")
      .select("company_id,ad_account_id,meta_connections!inner(access_token_ciphertext,token_iv,status)")
      .eq("page_id", pageId).maybeSingle();
    // A lookup error is not "page not connected": answer non-2xx so Meta retries.
    if (sourceError) { outcomes.push({ lead_id: leadId, status: "failed" }); continue; }
    if (!source) { outcomes.push({ lead_id: leadId, status: "unresolved_page" }); continue; }

    const claim = await claimWebhookReceipt(db, { provider: "meta", externalEventId: `meta:${pageId}:${leadId}`, companyId: source.company_id, payload: change });
    if (claim.kind === "duplicate") { outcomes.push({ lead_id: leadId, status: "duplicate" }); continue; }
    if (claim.kind === "in_progress") { outcomes.push({ lead_id: leadId, status: "in_progress" }); continue; }

    try {
      const connection = Array.isArray(source.meta_connections) ? source.meta_connections[0] : source.meta_connections;
      if (!connection?.access_token_ciphertext || !connection.token_iv || connection.status !== "connected") {
        // Final until the customer reconnects Meta; retrying would only make
        // the endpoint fail for every redelivery.
        await settleWebhookReceipt(db, claim, "unresolved", { error: "Meta connection unavailable" });
        outcomes.push({ lead_id: leadId, status: "unresolved_connection" });
        continue;
      }
      // Lead forms belong to the Page, so its own token reads the submission.
      const { data: page, error: pageError } = await db.from("meta_pages")
        .select("page_access_token_ciphertext,page_token_iv").eq("page_id", pageId).eq("company_id", source.company_id).maybeSingle();
      if (pageError) throw pageError;
      const lead = await fetchLead(leadId, page?.page_access_token_ciphertext && page.page_token_iv
        ? { access_token_ciphertext: page.page_access_token_ciphertext, token_iv: page.page_token_iv }
        : connection);
      const fields = Array.isArray(lead.field_data) ? lead.field_data : [];
      const value = (...names: string[]) => {
        const row = fields.find((f) => names.includes(String(f.name ?? "").toLowerCase()));
        return row?.values?.[0] == null ? null : String(row.values[0]);
      };
      const email = value("email", "email_address");
      const name = value("full_name", "name") ?? ([value("first_name"), value("last_name")].filter(Boolean).join(" ") || email || "Meta lead");
      // ingest_meta_lead is idempotent on the external lead id (advisory lock +
      // identity lookup), so re-running it on a retry cannot create a duplicate.
      const { data, error } = await db.rpc("ingest_meta_lead", {
        p_company_id: source.company_id, p_account_id: source.ad_account_id, p_external_lead_id: leadId, p_name: name, p_email: email,
        p_phone: value("phone_number", "phone"), p_campaign_id: lead.campaign_id ?? null, p_adset_id: lead.adset_id ?? null,
        p_ad_id: lead.ad_id ?? change.value?.ad_id ?? null, p_form_id: lead.form_id ?? change.value?.form_id ?? null,
        p_created_at: lead.created_time ?? new Date().toISOString(), p_raw: lead,
      });
      if (error) throw error;
      await settleWebhookReceipt(db, claim, "processed");
      outcomes.push({ lead_id: leadId, status: "processed", result: data });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String((cause as { message?: string })?.message ?? cause);
      try { await settleWebhookReceipt(db, claim, "failed", { error: message }); } catch (settleError) {
        console.error("Receipt could not be marked failed; the lease will expire instead", settleError);
      }
      outcomes.push({ lead_id: leadId, status: "failed" });
    }
  }
  return outcomes;
}
