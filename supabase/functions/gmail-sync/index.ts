import { withSentry } from "../_shared/sentry.ts";
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.91.0";
import { getCompanyAI } from "../_shared/aiConnection.ts";
import { requireActiveSubscription } from "../_shared/subscriptionGate.ts";
import { currentHistoryId, listAddedSince } from "../_shared/gmailHistory.ts";

interface EmailAccount {
  id: string;
  company_id: string;
  access_token: string;
  refresh_token: string;
  token_expires_at: string | null;
  email_address: string;
}

interface GmailMessageId {
  id: string;
  threadId?: string;
}

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailMessagePart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string };
  parts?: GmailMessagePart[];
}

interface SyncedEmail {
  from_name: string;
  from_address: string;
  subject: string;
  snippet?: string;
  is_read: boolean;
  ai_priority?: string | null;
  [key: string]: unknown;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(withSentry("gmail-sync", async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: { user }, error: userErr } = await supabase.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
    if (userErr || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const paywall = await requireActiveSubscription(user.id);
    if (paywall) return paywall;

    const userId = user.id;

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    // Get email account
    const { data: account, error: accErr } = await supabaseAdmin
      .from("email_accounts")
      .select("*")
      .eq("user_id", userId)
      .eq("provider", "gmail")
      .eq("status", "connected")
      .single();

    if (accErr || !account) {
      return new Response(JSON.stringify({ error: "No Gmail account connected" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Refresh token if expired
    let accessToken = account.access_token;
    if (account.token_expires_at && new Date(account.token_expires_at) < new Date()) {
      accessToken = await refreshAccessToken(account.refresh_token, supabaseAdmin, account.id);
    }

    const body = await req.json().catch(() => ({}));
    const maxResults = body.max_results || 50;

    // Fetch emails from Gmail API
    const emails = await fetchGmailMessages(accessToken, account, userId, supabaseAdmin, maxResults);

    // If we got 401 on first try, refresh and retry
    if (emails === null && account.refresh_token) {
      accessToken = await refreshAccessToken(account.refresh_token, supabaseAdmin, account.id);
      const retryEmails = await fetchGmailMessages(accessToken, account, userId, supabaseAdmin, maxResults);
      if (retryEmails === null) {
        return new Response(JSON.stringify({ error: "Gmail API error after token refresh" }), {
          status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // AI prioritize
      await aiPrioritize(retryEmails, supabaseAdmin, account.company_id);

      await supabaseAdmin
        .from("email_accounts")
        .update({ last_synced_at: new Date().toISOString() })
        .eq("id", account.id);

      return new Response(JSON.stringify({ synced: retryEmails.length }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (emails === null) {
      return new Response(JSON.stringify({ error: "Gmail API error" }), {
        status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // AI prioritize emails using the company's connected AI provider
    await aiPrioritize(emails, supabaseAdmin, account.company_id);

    // Update last_synced_at
    await supabaseAdmin
      .from("email_accounts")
      .update({ last_synced_at: new Date().toISOString() })
      .eq("id", account.id);

    return new Response(JSON.stringify({ synced: emails.length }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    if (err instanceof ReconnectRequiredError) {
      return new Response(JSON.stringify({
        error: "Gmail-forbindelsen er udløbet. Forbind Gmail igen. / The Gmail connection has expired. Reconnect Gmail.",
        code: "GMAIL_RECONNECT_REQUIRED",
      }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    console.error("gmail-sync error:", err);
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : "Unknown error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
}));

class ReconnectRequiredError extends Error {
  constructor() { super("GMAIL_RECONNECT_REQUIRED"); }
}

async function refreshAccessToken(refreshToken: string, supabaseAdmin: SupabaseClient, accountId: string): Promise<string> {
  const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID")!;
  const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET")!;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  const data = await res.json();
  if (data.error) {
    if (data.error === "invalid_grant") {
      // The refresh token was revoked or expired (Google expires them after
      // 7 days while the OAuth app is in "Testing"). No retry can fix that —
      // flag the account so the UI asks the user to reconnect.
      await supabaseAdmin.from("email_accounts").update({ status: "reconnect_required" }).eq("id", accountId);
      throw new ReconnectRequiredError();
    }
    throw new Error(`Token refresh failed: ${data.error}`);
  }

  const expiresAt = new Date(Date.now() + data.expires_in * 1000).toISOString();
  await supabaseAdmin
    .from("email_accounts")
    .update({ access_token: data.access_token, token_expires_at: expiresAt })
    .eq("id", accountId);

  return data.access_token;
}

async function fetchGmailMessages(accessToken: string, account: EmailAccount, userId: string, supabaseAdmin: SupabaseClient, maxResults: number): Promise<SyncedEmail[] | null> {
  let allMessageIds: GmailMessageId[] = [];
  let pageToken: string | null = null;
  // Incremental first: only what changed since the last history id.
  const start = (account as { gmail_history_id?: string | null }).gmail_history_id;
  let nextHistoryId: string | null = null;
  let incremental = false;
  if (start) {
    const h = await listAddedSince(accessToken, start);
    if (h.kind === "unauthorized") return null;
    if (h.kind === "changes") {
      incremental = true;
      allMessageIds = h.messageIds.map((id) => ({ id, threadId: "" }));
      nextHistoryId = h.historyId;
    } else if (h.kind === "error") {
      console.warn("Gmail history error, falling back to a full sync:", h.status);
    }
  }
  if (!incremental) nextHistoryId = await currentHistoryId(accessToken);

  if (!incremental) do {
    let url = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=100`;
    if (pageToken) url += `&pageToken=${pageToken}`;

    const listRes = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!listRes.ok) {
      console.error("Gmail list error:", listRes.status, await listRes.text());
      return null;
    }

    const listData = await listRes.json();
    allMessageIds.push(...(listData.messages || []));
    pageToken = listData.nextPageToken || null;

    if (allMessageIds.length >= maxResults) {
      allMessageIds = allMessageIds.slice(0, maxResults);
      break;
    }
  } while (pageToken);

  console.log(`Fetching details for ${allMessageIds.length} messages (${incremental ? "incremental" : "full"})...`);
  const emails: SyncedEmail[] = [];
  let missed = 0;

  // Fetch details in parallel batches of 10
  for (let i = 0; i < allMessageIds.length; i += 10) {
    const batch = allMessageIds.slice(i, i + 10);
    const results = await Promise.allSettled(
      batch.map((msg) =>
        fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}?format=full`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        ).then(r => r.ok ? r.json() : null)
      )
    );

    for (const result of results) {
      if (result.status !== "fulfilled" || !result.value) { missed++; continue; }
      const detail = result.value;

      try {
        const headers: GmailHeader[] = detail.payload?.headers || [];
        const getHeader = (name: string) => headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || "";

        const fromRaw = getHeader("From");
        const fromMatch = fromRaw.match(/^(.+?)\s*<(.+?)>$/);
        const fromName = fromMatch ? fromMatch[1].replace(/"/g, "").trim() : fromRaw;
        const fromAddress = fromMatch ? fromMatch[2] : fromRaw;

        const toRaw = getHeader("To");
        const toAddresses = toRaw ? toRaw.split(",").map((t: string) => t.trim()).filter(Boolean) : [];
        const ccRaw = getHeader("Cc");
        const ccAddresses = ccRaw ? ccRaw.split(",").map((t: string) => t.trim()).filter(Boolean) : [];

        const labels = detail.labelIds || [];
        const isRead = !labels.includes("UNREAD");
        const isStarred = labels.includes("STARRED");
        const isImportant = labels.includes("IMPORTANT");

        let bodyText = "";
        let bodyHtml = "";
        const extractBody = (part: GmailMessagePart) => {
          if (part.mimeType === "text/plain" && part.body?.data) {
            bodyText = atob(part.body.data.replace(/-/g, "+").replace(/_/g, "/"));
          }
          if (part.mimeType === "text/html" && part.body?.data) {
            bodyHtml = atob(part.body.data.replace(/-/g, "+").replace(/_/g, "/"));
          }
          if (part.parts) part.parts.forEach(extractBody);
        };
        extractBody(detail.payload);

        const hasAttachments = (detail.payload?.parts || []).some((p: GmailMessagePart) => p.filename && p.filename.length > 0);

        const dateStr = getHeader("Date");
        let receivedAt: string;
        try {
          receivedAt = new Date(dateStr).toISOString();
        } catch {
          receivedAt = new Date(parseInt(detail.internalDate)).toISOString();
        }

        emails.push({
          email_account_id: account.id,
          company_id: account.company_id,
          user_id: userId,
          gmail_id: detail.id,
          provider_message_id: detail.id,
          thread_id: detail.threadId,
          internet_message_id: getHeader("Message-ID") || null,
          in_reply_to: getHeader("In-Reply-To") || null,
          reference_ids: (getHeader("References").match(/<[^>]+>/g) || []),
          from_address: fromAddress,
          from_name: fromName,
          to_addresses: toAddresses,
          cc_addresses: ccAddresses,
          subject: getHeader("Subject") || "(Intet emne)",
          snippet: detail.snippet || "",
          body_text: bodyText.substring(0, 10000),
          body_html: bodyHtml.substring(0, 50000),
          labels,
          is_read: isRead,
          is_starred: isStarred,
          is_important: isImportant,
          has_attachments: hasAttachments,
          // Persist Gmail's authoritative direction before routing the batch.
          // This lets an inbound reply see an outbound message from the same
          // batch regardless of the order in which the routing RPCs run.
          direction: labels.includes("SENT") || fromAddress.trim().toLowerCase() === account.email_address.trim().toLowerCase()
            ? "outbound"
            : "inbound",
          received_at: receivedAt,
        });
      } catch (e) {
        console.error(`Error parsing message:`, e);
      }
    }
  }

  // Upsert emails in chunks
  if (emails.length > 0) {
    for (let i = 0; i < emails.length; i += 50) {
      const chunk = emails.slice(i, i + 50);
      const { data: persisted, error } = await supabaseAdmin
        .from("emails")
        .upsert(chunk, { onConflict: "email_account_id,gmail_id" })
        .select("id,gmail_id");
      if (error) throw new Error(`Email upsert failed: ${error.message}`);

      // Route every persisted message through the operating kernel. The RPC
      // is idempotent by Gmail message id and safely leaves ambiguous senders
      // unmatched instead of guessing a CRM contact.
      for (const email of persisted ?? []) {
        const { error: routeError } = await supabaseAdmin.rpc("route_incoming_email", {
          p_company_id: account.company_id,
          p_email_id: email.id,
        });
        if (routeError) throw new Error(`Email routing failed for ${email.gmail_id}: ${routeError.message}`);
      }
    }
    console.log(`Upserted ${emails.length} emails`);
  }

  // Advance the checkpoint only when every changed message was stored, so a
  // failed fetch is picked up again by the next sync instead of being lost.
  if (nextHistoryId && missed === 0) {
    await supabaseAdmin.from("email_accounts").update({ gmail_history_id: nextHistoryId, gmail_sync_requested_at: null }).eq("id", account.id);
  } else if (missed) {
    console.warn(`Gmail sync: ${missed} message(s) not fetched; history checkpoint kept`);
  }

  return emails;
}

async function aiPrioritize(emails: SyncedEmail[], supabaseAdmin: SupabaseClient, companyId: string) {
  if (!emails.length) return;

  const ai = await getCompanyAI(supabaseAdmin, companyId);
  if (!ai) {
    console.log("No AI provider connected for this company, skipping AI prioritization");
    return;
  }

  // Only prioritize unread emails without existing priority
  const toPrioritize = emails.filter(e => !e.is_read && !e.ai_priority);
  if (!toPrioritize.length) return;

  // Batch emails for AI analysis (max 20 at a time)
  const batch = toPrioritize.slice(0, 20);
  const emailSummaries = batch.map((e, i) =>
    `[${i}] Fra: ${e.from_name} <${e.from_address}>\nEmne: ${e.subject}\nUddrag: ${(e.snippet || "").substring(0, 200)}`
  ).join("\n---\n");

  try {
    const aiRes = await fetch(ai.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ai.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: ai.model, models: ai.models,
        reasoning: { effort: "none" },
        messages: [
          {
            role: "system",
            content: `Du er en email-prioriterings-AI for et dansk CRM-system. Analyser emails og klassificer dem.

For hver email, returner en JSON med:
- index: email-nummeret
- priority: en af "meeting", "deadline", "invoice", "contract", eller null (hvis ingen særlig prioritet)
- todo: en kort handlingsforeslåelse på dansk (eller null)

Regler:
- "meeting": mødeindkaldelser, agenda, kalenderinvitationer
- "deadline": hastende opgaver, deadlines, tidsfrister
- "invoice": fakturaer, betalinger, regninger
- "contract": kontrakter, aftaler, underskrifter
- null: nyhedsbreve, reklamer, automatiske beskeder, generelle emails

Returner KUN valid JSON array. Ingen forklaring.`
          },
          {
            role: "user",
            content: `Analyser disse emails:\n\n${emailSummaries}`
          }
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "classify_emails",
              description: "Classify emails by priority",
              parameters: {
                type: "object",
                properties: {
                  classifications: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        index: { type: "number" },
                        priority: { type: "string", enum: ["meeting", "deadline", "invoice", "contract", "none"] },
                        todo: { type: "string" }
                      },
                      required: ["index", "priority"],
                      additionalProperties: false
                    }
                  }
                },
                required: ["classifications"],
                additionalProperties: false
              }
            }
          }
        ],
        tool_choice: { type: "function", function: { name: "classify_emails" } },
      }),
    });

    if (!aiRes.ok) {
      const status = aiRes.status;
      console.error("AI prioritization error:", status);
      if (status === 429) console.error("Rate limited - skipping AI prioritization");
      if (status === 402) console.error("Payment required - skipping AI prioritization");
      return;
    }

    const aiData = await aiRes.json();
    const toolCall = aiData.choices?.[0]?.message?.tool_calls?.[0];
    if (!toolCall?.function?.arguments) {
      console.error("No tool call in AI response");
      return;
    }

    const { classifications } = JSON.parse(toolCall.function.arguments);
    if (!Array.isArray(classifications)) return;

    // Update each email with AI priority
    for (const cls of classifications) {
      if (cls.index < 0 || cls.index >= batch.length) continue;
      const email = batch[cls.index];
      const priority = cls.priority === "none" ? null : cls.priority;
      const todo = cls.todo || null;

      if (priority || todo) {
        await supabaseAdmin
          .from("emails")
          .update({ ai_priority: priority, ai_suggested_todo: todo })
          .eq("gmail_id", email.gmail_id)
          .eq("user_id", email.user_id);
      }
    }

    console.log(`AI prioritized ${classifications.filter((c) => c.priority !== "none").length} emails`);
  } catch (e) {
    console.error("AI prioritization failed:", e);
    // Don't throw - prioritization is optional
  }
}
