// Google Calendar sync for meeting booking (Calendar API v3).
//
// In:  free/busy for the company's calendar over the booking horizon, stored
//      as calendar_busy_blocks, so the booker never offers a time the owner
//      is busy (POST /calendar/v3/freeBusy).
// Out: booked meetings become events, cancelled ones are deleted
//      (POST /calendars/{id}/events, DELETE /calendars/{id}/events/{eventId}).
//      The event id is derived from the meeting id, so a retry after a timeout
//      can never create a second event: Google answers 409 for a known id.
// Uses the company's connected Google account (the Gmail OAuth connection
// with the calendar scopes added). No URL imports: Deno and Node.

// deno-lint-ignore no-explicit-any
type Db = any;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const API = "https://www.googleapis.com/calendar/v3";
export const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.freebusy", "https://www.googleapis.com/auth/calendar.events"];

/** Google event ids use base32hex (0-9, a-v), 5-1024 chars; a uuid's hex digits qualify. */
export function eventIdFor(meetingId: string): string {
  return `aad${meetingId.replace(/-/g, "").toLowerCase()}`;
}

export async function googleAccessToken(db: Db, acc: { id: string; access_token: string | null; refresh_token: string | null; token_expires_at: string | null },
  google: { clientId: string; clientSecret: string }, fetchFn: Fetch = fetch): Promise<string> {
  if (acc.access_token && acc.token_expires_at && new Date(acc.token_expires_at).getTime() > Date.now() + 60_000) return acc.access_token;
  if (!acc.refresh_token) throw new Error("google_token_expired");
  const res = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: google.clientId, client_secret: google.clientSecret, refresh_token: acc.refresh_token, grant_type: "refresh_token" }).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`google_token_refresh_failed:${res.status}`);
  await db.from("email_accounts").update({ access_token: body.access_token, token_expires_at: new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString() }).eq("id", acc.id);
  return body.access_token;
}

export async function freeBusy(token: string, calendarId: string, from: Date, to: Date, fetchFn: Fetch = fetch): Promise<Array<{ start: string; end: string }>> {
  const res = await fetchFn(`${API}/freeBusy`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: calendarId }] }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`calendar_freebusy_failed:${res.status}`);
  const cal = body?.calendars?.[calendarId];
  if (cal?.errors?.length) throw new Error(`calendar_freebusy_error:${cal.errors[0]?.reason ?? "unknown"}`);
  return (cal?.busy ?? []).filter((b: { start?: string; end?: string }) => b.start && b.end).map((b: { start: string; end: string }) => ({ start: b.start, end: b.end }));
}

export interface MeetingRow {
  id: string; company_id: string; starts_at: string; ends_at: string; timezone: string; purpose: string; location: string | null;
  attendee_email: string | null; attendee_name: string | null; status: string; external_event_id: string | null;
}

/** Creates the event once. 409 means it already exists from an earlier attempt. */
export async function upsertEvent(token: string, calendarId: string, m: MeetingRow, fetchFn: Fetch = fetch): Promise<string> {
  const id = m.external_event_id ?? eventIdFor(m.id);
  const res = await fetchFn(`${API}/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=none`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      id, summary: m.purpose, location: m.location ?? undefined,
      description: `Booket via AI Agency Danmark${m.attendee_name ? ` med ${m.attendee_name}` : ""}.`,
      start: { dateTime: m.starts_at, timeZone: m.timezone }, end: { dateTime: m.ends_at, timeZone: m.timezone },
      // The customer is not invited from the owner's calendar: the confirmation mail is ours, sent through the policy gate.
    }),
  });
  if (res.ok || res.status === 409) return id;
  throw new Error(`calendar_insert_failed:${res.status}`);
}

/** Deletes the event. Already gone (404/410) counts as done. */
export async function deleteEvent(token: string, calendarId: string, eventId: string, fetchFn: Fetch = fetch): Promise<void> {
  const res = await fetchFn(`${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`, {
    method: "DELETE", headers: { authorization: `Bearer ${token}` },
  });
  if (!(res.ok || res.status === 404 || res.status === 410)) throw new Error(`calendar_delete_failed:${res.status}`);
}

export interface CalendarSyncResult { companies: number; busyBlocks: number; synced: number; failed: number; errors: string[] }

const COMPANIES_PER_RUN = 100;

/**
 * The calendar of the person who set up booking, otherwise another owner or
 * admin. Never an employee's: their private calendar would be read and get
 * the company's meetings written into it.
 */
async function calendarAccount(db: Db, companyId: string, setBy: string | null) {
  const { data: admins, error } = await db.from("user_roles").select("user_id").eq("company_id", companyId).in("role", ["owner", "company_admin"]);
  if (error) throw new Error(error.message);
  const ids = ((admins ?? []) as Array<{ user_id: string }>).map((a) => a.user_id);
  if (!ids.length) throw new Error("no_connected_google_account");
  const { data: accounts, error: accountError } = await db.from("email_accounts").select("id,user_id,access_token,refresh_token,token_expires_at,scopes,provider")
    .eq("company_id", companyId).eq("status", "connected").in("provider", ["gmail", "google"]).in("user_id", ids).order("connected_at", { ascending: true });
  if (accountError) throw new Error(accountError.message);
  const rows = (accounts ?? []) as Array<{ id: string; user_id: string; access_token: string | null; refresh_token: string | null; token_expires_at: string | null; scopes: string | null }>;
  return rows.find((a) => a.user_id === setBy) ?? rows[0] ?? null;
}

/**
 * One sync pass, least recently attempted company first, for as long as the
 * time budget allows. The rest come first on the next run.
 */
export async function runCalendarSync(db: Db, google: { clientId: string; clientSecret: string }, rawFetch: Fetch = fetch, now = new Date(), budgetMs = 90_000): Promise<CalendarSyncResult> {
  const out: CalendarSyncResult = { companies: 0, busyBlocks: 0, synced: 0, failed: 0, errors: [] };
  const started = Date.now();
  const fetchFn: Fetch = (input, init) => rawFetch(input, { ...init, signal: AbortSignal.timeout?.(20_000) });
  const { data: settings, error: settingsError } = await db.from("booking_settings").select("company_id,calendar_id,max_days_ahead,updated_by").eq("provider", "google")
    .order("calendar_sync_attempted_at", { ascending: true, nullsFirst: true }).limit(COMPANIES_PER_RUN);
  if (settingsError) throw new Error(settingsError.message);
  for (const s of (settings ?? []) as Array<{ company_id: string; calendar_id: string | null; max_days_ahead: number; updated_by: string | null }>) {
    if (Date.now() - started >= budgetMs) break;
    out.companies++;
    try {
      // Stamped before the work, so a company that hangs or fails goes to the back.
      await db.from("booking_settings").update({ calendar_sync_attempted_at: new Date().toISOString() }).eq("company_id", s.company_id);
      const acc = await calendarAccount(db, s.company_id, s.updated_by);
      if (!acc) throw new Error("no_connected_google_account");
      if (acc.scopes && !CALENDAR_SCOPES.every((sc) => String(acc.scopes).includes(sc))) throw new Error("calendar_scope_missing");
      const token = await googleAccessToken(db, acc, google, fetchFn);
      const calendarId = s.calendar_id || "primary";
      const to = new Date(now.getTime() + Math.max(1, s.max_days_ahead) * 86_400_000);
      const busy = await freeBusy(token, calendarId, now, to, fetchFn);
      const { data: n, error } = await db.rpc("save_calendar_busy", { _company_id: s.company_id, _from: now.toISOString(), _to: to.toISOString(), _busy: busy });
      if (error) throw new Error(error.message);
      out.busyBlocks += Number(n ?? 0);
      const { data: pending } = await db.from("meetings").select("id,company_id,starts_at,ends_at,timezone,purpose,location,attendee_email,attendee_name,status,external_event_id")
        .eq("company_id", s.company_id).eq("provider", "google").in("sync_status", ["pending", "failed"]).limit(50);
      for (const m of (pending ?? []) as MeetingRow[]) {
        try {
          if (m.status === "cancelled") { await deleteEvent(token, calendarId, m.external_event_id ?? eventIdFor(m.id), fetchFn); await db.rpc("record_meeting_sync", { _meeting_id: m.id, _ok: true }); }
          else { const id = await upsertEvent(token, calendarId, m, fetchFn); await db.rpc("record_meeting_sync", { _meeting_id: m.id, _ok: true, _external_event_id: id }); }
          out.synced++;
        } catch (e) {
          out.failed++;
          await db.rpc("record_meeting_sync", { _meeting_id: m.id, _ok: false });
          out.errors.push(`${m.id}:${(e as Error).message}`);
        }
      }
    } catch (e) {
      out.errors.push(`${s.company_id}:${(e as Error).message}`);
    }
  }
  return out;
}
