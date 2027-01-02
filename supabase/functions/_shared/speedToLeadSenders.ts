// The real channels: the salesperson's own Gmail, and SMS from the company's
// own number through the platform Twilio account.
import { GmailReconnectRequired, gmailAccessToken } from "./gmailToken.ts";
import { memberGmailAccount } from "./memberMailbox.ts";
import { buildRawEmail } from "./journey/providers.ts";
import { classifyStatus, type FollowupSenders, type SendResult } from "./speedToLead.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

const post = async (provider: string, url: string, init: RequestInit, id: (body: Record<string, unknown>) => unknown): Promise<SendResult> => {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch {
    return { outcome: "unknown", reason: `${provider}_no_answer` };
  }
  if (!response.ok) return classifyStatus(response.status, provider);
  const providerId = id(await response.json().catch(() => ({})));
  return typeof providerId === "string"
    ? { outcome: "sent", providerId }
    : { outcome: "unknown", reason: `${provider}_no_id` };
};

export function followupSenders(db: Db): FollowupSenders {
  return {
    async email(job, to, subject, body) {
      let from: string;
      let token: string;
      try {
        const account = job.salesperson_id ? await memberGmailAccount(db, job.salesperson_id, job.company_id) : null;
        if (!account) return { outcome: "failed", reason: "no_gmail_connected" };
        from = account.email_address;
        token = await gmailAccessToken(db, account, {
          clientId: Deno.env.get("GOOGLE_CLIENT_ID")!,
          clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
        });
      } catch (cause) {
        if (cause instanceof GmailReconnectRequired) return { outcome: "failed", reason: "gmail_reconnect" };
        return { outcome: "retry", reason: "gmail_unavailable" };
      }
      const raw = buildRawEmail(from, {
        companyId: job.company_id, to, subject, body, messageId: `<followup-${job.id}@aiagencydanmark.dk>`,
      } as Parameters<typeof buildRawEmail>[1]);
      return post("gmail", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ raw }),
      }, (r) => r.id);
    },

    sms(job, to, body) {
      const sid = Deno.env.get("TWILIO_SID");
      const token = Deno.env.get("TWILIO_TOKEN");
      if (!sid || !token || !job.sms_from) return Promise.resolve({ outcome: "failed", reason: "sms_not_configured" });
      return post("twilio", `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST",
        headers: { authorization: `Basic ${btoa(`${sid}:${token}`)}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ From: job.sms_from, To: to, Body: body }).toString(),
      }, (r) => r.sid);
    },
  };
}
