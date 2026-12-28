// Pure helpers for the public website-form endpoint. No I/O here, so the
// rules can be tested without a server.

export interface ParsedSubmission {
  publicKey: string;
  submissionKey: string;
  fields: Record<string, unknown>;
  consent: { contact: boolean; marketing: boolean };
  honeypot: string | null;
  elapsedMs: number | null;
  /** Set for a request from the offer portal; then there is no form key. */
  portal: PortalRequest | null;
}

export interface PortalRequest { slug: string; offerId: string; quantity: number; expectedTotal: number | null; preferredTime: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parsePortal(raw: unknown): PortalRequest | null {
  const p = (raw && typeof raw === "object") ? raw as Record<string, unknown> : {};
  if (typeof p.slug !== "string" || !/^[a-z0-9-]{3,80}$/.test(p.slug)) return null;
  if (typeof p.offer_id !== "string" || !UUID.test(p.offer_id)) return null;
  if (typeof p.quantity !== "number" || !(p.quantity > 0) || p.quantity > 10_000 || Math.round(p.quantity * 100) / 100 !== p.quantity) return null;
  const total = typeof p.expected_total === "number" && Number.isFinite(p.expected_total) ? p.expected_total : null;
  const time = typeof p.preferred_time === "string" && p.preferred_time.trim() ? p.preferred_time.trim().slice(0, 200) : null;
  return { slug: p.slug, offerId: p.offer_id, quantity: p.quantity, expectedTotal: total, preferredTime: time };
}

export type ParseResult = { ok: true; value: ParsedSubmission } | { ok: false; error: string };

const KEY = /^frm_[A-Za-z0-9_-]{24,64}$/;
const SUBMISSION_KEY = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_BODY_BYTES = 16_384;
const FIELD_LIMITS: Record<string, number> = { name: 200, email: 254, phone: 40, company: 200, message: 4000, page: 500 };

export function bodyTooLarge(contentLength: string | null, rawLength: number) {
  const declared = contentLength ? Number(contentLength) : 0;
  return declared > MAX_BODY_BYTES || rawLength > MAX_BODY_BYTES;
}

/** Validates the JSON body. Unknown fields are dropped; strings are trimmed and capped. */
export function parseSubmission(raw: unknown): ParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "invalid_body" };
  const b = raw as Record<string, unknown>;
  const portal = b.portal === undefined ? null : parsePortal(b.portal);
  if (b.portal !== undefined && !portal) return { ok: false, error: "invalid_portal" };
  if (!portal && (typeof b.form !== "string" || !KEY.test(b.form))) return { ok: false, error: "invalid_form_key" };
  if (typeof b.submission_id !== "string" || !SUBMISSION_KEY.test(b.submission_id)) return { ok: false, error: "invalid_submission_id" };
  const input = (b.fields && typeof b.fields === "object" && !Array.isArray(b.fields)) ? b.fields as Record<string, unknown> : {};
  const fields: Record<string, unknown> = {};
  for (const [name, limit] of Object.entries(FIELD_LIMITS)) {
    const v = input[name];
    if (typeof v === "string" && v.trim()) fields[name] = v.trim().slice(0, limit);
  }
  const utm = input.utm;
  if (utm && typeof utm === "object" && !Array.isArray(utm)) {
    const clean: Record<string, string> = {};
    for (const k of ["source", "medium", "campaign", "term", "content"]) {
      const v = (utm as Record<string, unknown>)[k];
      if (typeof v === "string" && v.trim()) clean[k] = v.trim().slice(0, 120);
    }
    if (Object.keys(clean).length) fields.utm = clean;
  }
  const consentRaw = (b.consent && typeof b.consent === "object") ? b.consent as Record<string, unknown> : {};
  const elapsed = typeof b.elapsed_ms === "number" && Number.isFinite(b.elapsed_ms) ? Math.max(0, Math.round(b.elapsed_ms)) : null;
  return {
    ok: true,
    value: {
      publicKey: portal ? "" : b.form as string,
      portal,
      submissionKey: b.submission_id,
      fields,
      // The portal never asks about marketing, so it can never record a yes.
      consent: { contact: consentRaw.contact === true, marketing: !portal && consentRaw.marketing === true },
      honeypot: typeof b.website === "string" ? b.website : null,
      elapsedMs: elapsed,
    },
  };
}

/** The status the browser sees. Spam and rate limits look like success to the sender, so bots learn nothing. */
export function publicResponse(status: string): { http: number; body: Record<string, unknown> } {
  switch (status) {
    case "accepted":
    case "rejected_spam":
      return { http: 202, body: { received: true } };
    case "rate_limited":
      return { http: 429, body: { received: false, error: "rate_limited" } };
    case "invalid":
      return { http: 422, body: { received: false, error: "invalid" } };
    case "price_changed":
      return { http: 409, body: { received: false, error: "price_changed" } };
    case "unknown_form":
    case "origin_not_allowed":
      return { http: 403, body: { received: false, error: "forbidden" } };
    default:
      return { http: 500, body: { received: false, error: "unavailable" } };
  }
}

/** Origin header normalised the same way the database stores allowed origins. */
export function normaliseOrigin(origin: string | null): string | null {
  if (!origin) return null;
  try {
    const u = new URL(origin);
    if (u.protocol !== "https:") return null;
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return null;
  }
}

export async function hashIp(ip: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** First client IP from the proxy headers Supabase edge sets. */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return headers.get("cf-connecting-ip") ?? headers.get("x-real-ip") ?? "unknown";
}
