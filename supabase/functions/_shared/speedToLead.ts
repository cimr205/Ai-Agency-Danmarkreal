// Sends the due replies to new Meta leads. The database decides who may be
// contacted (meta_followup_claim); this only writes the message and reports
// what happened. No URL imports (testable).

export interface FollowupJob {
  id: string;
  company_id: string;
  channel: "email" | "sms";
  email: string | null;
  phone: string | null;
  name: string | null;
  subject: string;
  body: string;
  booking_url: string;
  salesperson_id: string | null;
  sms_from: string | null;
}

/** retry only when nothing can have been sent; unknown is never sent again. */
export type SendResult =
  | { outcome: "sent"; providerId: string }
  | { outcome: "retry" | "failed" | "unknown"; reason: string };

export interface FollowupSenders {
  email(job: FollowupJob, to: string, subject: string, body: string): Promise<SendResult>;
  sms(job: FollowupJob, to: string, body: string): Promise<SendResult>;
}

// deno-lint-ignore no-explicit-any
type Db = any;

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const E164 = /^\+[1-9][0-9]{7,14}$/;

/** {name} and {booking_url} are the only placeholders. */
export function renderFollowup(template: string, job: Pick<FollowupJob, "name" | "booking_url">): string {
  const first = (job.name ?? "").trim().split(/\s+/)[0] ?? "";
  // A form without a name is stored under the address or number; do not greet with that.
  const name = /[@0-9]/.test(first) ? "" : first;
  return template
    .replace(/[ \t]*\{name\}/g, (hit) => name ? hit.replace("{name}", name) : "")
    .split("{booking_url}").join(job.booking_url)
    .trim();
}

/** What a provider answered: refused for now, refused for good, or unclear. */
export function classifyStatus(status: number, provider: string): SendResult {
  if (status === 429) return { outcome: "retry", reason: `${provider}_busy` };
  if (status >= 400 && status < 500) return { outcome: "failed", reason: `${provider}_refused_${status}` };
  return { outcome: "unknown", reason: `${provider}_status_${status}` };
}

async function send(job: FollowupJob, senders: FollowupSenders): Promise<SendResult> {
  const body = renderFollowup(job.body, job);
  if (job.channel === "email") {
    const to = (job.email ?? "").trim();
    if (!EMAIL.test(to)) return { outcome: "failed", reason: "invalid_email" };
    return senders.email(job, to, renderFollowup(job.subject, job).replace(/[\r\n]+/g, " "), body);
  }
  const to = job.phone ?? "";
  if (!E164.test(to)) return { outcome: "failed", reason: "invalid_phone" };
  return senders.sms(job, to, body);
}

export async function sendDueFollowups(db: Db, senders: FollowupSenders, limit = 20) {
  const { data, error } = await db.rpc("meta_followup_claim", { p_limit: limit });
  if (error) throw new Error(`meta_followup_claim: ${error.message}`);
  const counts = { sent: 0, retry: 0, failed: 0, unknown: 0 };
  for (const job of (data ?? []) as FollowupJob[]) {
    let result: SendResult;
    try {
      result = await send(job, senders);
    } catch (cause) {
      // We do not know how far it got.
      console.error("followup send failed", (cause as Error).message);
      result = { outcome: "unknown", reason: "sender_crashed" };
    }
    counts[result.outcome]++;
    const { error: finishError } = await db.rpc("meta_followup_finish", {
      p_id: job.id,
      p_outcome: result.outcome,
      p_provider_id: result.outcome === "sent" ? result.providerId : null,
      p_reason: result.outcome === "sent" ? null : result.reason,
    });
    if (finishError) console.error("meta_followup_finish failed", finishError.message);
  }
  return counts;
}
