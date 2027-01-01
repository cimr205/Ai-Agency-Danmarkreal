// Conversions API for CRM: what we send Meta, and how its answer is read.
// Only the Meta lead id and SHA-256 hashes of e-mail and phone leave the CRM.

export type CapiEventName = "QualifiedLead" | "Won" | "Paid";

export interface CapiJob {
  id: string;
  meta_lead_id: string;
  event_name: CapiEventName;
  occurred_at: string;
  email: string | null;
  phone: string | null;
}

export interface CapiResult {
  outcome: "sent" | "retry" | "dead" | "pause";
  error?: string;
  trace?: string;
}

export const LEAD_EVENT_SOURCE = "AI Agency Danmark CRM";

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildCapiEvent(job: CapiJob) {
  const email = job.email?.trim().toLowerCase();
  const phone = job.phone?.replace(/\D/g, "");
  return {
    event_name: job.event_name,
    event_time: Math.floor(new Date(job.occurred_at).getTime() / 1000),
    event_id: job.id,
    action_source: "system_generated",
    // lead_id stays a string: Meta's ids are longer than a JavaScript number holds.
    user_data: {
      lead_id: job.meta_lead_id,
      ...(email ? { em: [await sha256(email)] } : {}),
      ...(phone ? { ph: [await sha256(phone)] } : {}),
    },
    custom_data: { event_source: "crm", lead_event_source: LEAD_EVENT_SOURCE },
  };
}

export function classifyCapiResponse(status: number, body: unknown): CapiResult {
  const data = (body ?? {}) as {
    events_received?: number;
    fbtrace_id?: string;
    error?: { message?: string; code?: number; is_transient?: boolean; fbtrace_id?: string };
  };
  const trace = data.fbtrace_id ?? data.error?.fbtrace_id;
  if (status >= 200 && status < 300 && data.events_received === 1) return { outcome: "sent", trace };
  const code = data.error?.code;
  const error = data.error?.message ?? `Meta answered ${status} without receiving the event`;
  // 190 expired or revoked token; 10 and 200 missing permission.
  if (status === 401 || status === 403 || code === 190 || code === 10 || code === 200) return { outcome: "pause", error, trace };
  // 4, 17, 32, 613: rate limits.
  if (status === 429 || status >= 500 || data.error?.is_transient || [1, 2, 4, 17, 32, 613].includes(code ?? 0)) {
    return { outcome: "retry", error, trace };
  }
  return { outcome: status >= 400 ? "dead" : "retry", error, trace };
}

/** Sends one event. The token goes in the body, never in the URL. */
export async function sendCapiEvent(
  datasetId: string,
  token: string,
  event: unknown,
  options: { version: string; testEventCode?: string; fetchFn?: typeof fetch },
): Promise<CapiResult> {
  try {
    const res = await (options.fetchFn ?? fetch)(
      `https://graph.facebook.com/${options.version}/${datasetId}/events`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: [event],
          access_token: token,
          ...(options.testEventCode ? { test_event_code: options.testEventCode } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const result = classifyCapiResponse(res.status, await res.json().catch(() => ({})));
    // Error text is stored and shown; the token must not be in it.
    return result.error ? { ...result, error: result.error.split(token).join("[token]") } : result;
  } catch {
    return { outcome: "retry", error: "Meta could not be reached" };
  }
}
