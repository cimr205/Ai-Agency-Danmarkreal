import { describe, expect, it } from "vitest";
import { eventIdFor, freeBusy, runCalendarSync, upsertEvent, deleteEvent, type MeetingRow } from "../../supabase/functions/_shared/googleCalendar";

type Call = { url: string; init?: RequestInit };
function fakeFetch(routes: Array<[RegExp, (c: Call) => { status: number; body?: unknown }]>) {
  const calls: Call[] = [];
  const f = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = routes.find(([re]) => re.test(`${init?.method ?? "GET"} ${url}`));
    if (!r) throw new Error(`unexpected ${url}`);
    const { status, body } = r[1]({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { f, calls };
}

const meeting: MeetingRow = { id: "11111111-2222-3333-4444-555555555555", company_id: "c1", starts_at: "2027-02-10T08:00:00Z", ends_at: "2027-02-10T09:00:00Z",
  timezone: "Europe/Copenhagen", purpose: "Besigtigelse", location: null, attendee_email: "k@x.dk", attendee_name: "Kim", status: "booked", external_event_id: null };

describe("google calendar", () => {
  it("derives a valid, stable event id from the meeting", () => {
    expect(eventIdFor(meeting.id)).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(eventIdFor(meeting.id)).toBe(eventIdFor(meeting.id));
  });
  it("reads busy blocks and reports calendar errors", async () => {
    const ok = fakeFetch([[/POST .*freeBusy/, () => ({ status: 200, body: { calendars: { primary: { busy: [{ start: "2027-02-10T08:00:00Z", end: "2027-02-10T10:00:00Z" }] } } } })]]);
    expect(await freeBusy("t", "primary", new Date(), new Date(Date.now() + 86400_000), ok.f)).toEqual([{ start: "2027-02-10T08:00:00Z", end: "2027-02-10T10:00:00Z" }]);
    const bad = fakeFetch([[/freeBusy/, () => ({ status: 200, body: { calendars: { primary: { errors: [{ reason: "notFound" }] } } } })]]);
    await expect(freeBusy("t", "primary", new Date(), new Date(), bad.f)).rejects.toThrow(/notFound/);
  });
  it("a retried insert after a timeout does not create a second event (409 = already there)", async () => {
    const dup = fakeFetch([[/POST .*events/, () => ({ status: 409 })]]);
    expect(await upsertEvent("t", "primary", meeting, dup.f)).toBe(eventIdFor(meeting.id));
    const sent = JSON.parse(String(dup.calls[0].init?.body));
    expect(sent.id).toBe(eventIdFor(meeting.id));
    expect(sent.attendees).toBeUndefined();
    expect(dup.calls[0].url).toContain("sendUpdates=none");
  });
  it("deleting an event that is already gone counts as done", async () => {
    await expect(deleteEvent("t", "primary", "x1234", fakeFetch([[/DELETE/, () => ({ status: 410 })]]).f)).resolves.toBeUndefined();
    await expect(deleteEvent("t", "primary", "x1234", fakeFetch([[/DELETE/, () => ({ status: 500 })]]).f)).rejects.toThrow();
  });
  it("syncs busy blocks in and pending meetings out, and records each result", async () => {
    const rpcs: Array<[string, Record<string, unknown>]> = [];
    const q = (rows: unknown) => { const b: Record<string, unknown> = {}; for (const k of ["select", "eq", "in", "order", "limit", "update"]) b[k] = () => b; b.maybeSingle = async () => ({ data: rows }); b.then = (r: (x: unknown) => unknown) => r({ data: rows }); return b; };
    const db = {
      from: (t: string) => t === "booking_settings" ? q([{ company_id: "c1", calendar_id: null, max_days_ahead: 14 }])
        : t === "email_accounts" ? q([{ id: "a1", user_id: "owner", access_token: "tok", refresh_token: "r", token_expires_at: new Date(Date.now() + 3600_000).toISOString(), scopes: "" }])
        : t === "user_roles" ? q([{ user_id: "owner" }])
        : q([meeting, { ...meeting, id: "99999999-2222-3333-4444-555555555555", status: "cancelled", external_event_id: "evold1" }]),
      rpc: async (name: string, args: Record<string, unknown>) => { rpcs.push([name, args]); return { data: name === "save_calendar_busy" ? 1 : null, error: null }; },
    };
    const { f } = fakeFetch([[/freeBusy/, () => ({ status: 200, body: { calendars: { primary: { busy: [{ start: "2027-02-10T08:00:00Z", end: "2027-02-10T09:00:00Z" }] } } } })],
      [/POST .*events/, () => ({ status: 200, body: { id: eventIdFor(meeting.id) } })], [/DELETE .*evold1/, () => ({ status: 204 })]]);
    const r = await runCalendarSync(db, { clientId: "c", clientSecret: "s" }, f);
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ companies: 1, busyBlocks: 1, synced: 2, failed: 0 });
    expect(rpcs.filter(([n]) => n === "record_meeting_sync").map(([, a]) => a._ok)).toEqual([true, true]);
  });
  it("a missing calendar scope is reported, not silently ignored", async () => {
    const q = (rows: unknown) => { const b: Record<string, unknown> = {}; for (const k of ["select", "eq", "in", "order", "limit", "update"]) b[k] = () => b; b.maybeSingle = async () => ({ data: rows }); b.then = (r: (x: unknown) => unknown) => r({ data: rows }); return b; };
    const db = { from: (t: string) => t === "booking_settings" ? q([{ company_id: "c1", calendar_id: null, max_days_ahead: 14 }]) : t === "user_roles" ? q([{ user_id: "owner" }]) : q([{ id: "a1", user_id: "owner", access_token: "t", refresh_token: "r", token_expires_at: null, scopes: "https://www.googleapis.com/auth/gmail.send" }]), rpc: async () => ({ data: null, error: null }) };
    const r = await runCalendarSync(db, { clientId: "c", clientSecret: "s" }, fakeFetch([]).f);
    expect(r.errors[0]).toMatch(/calendar_scope_missing/);
  });
  it("never uses an employee's calendar, and works through companies oldest first within its time budget", async () => {
    const filters: Array<[string, string, unknown]> = [];
    const orders: unknown[] = [];
    const q = (t: string, rows: unknown) => { const b: Record<string, unknown> = {}; for (const k of ["select", "limit", "update"]) b[k] = () => b;
      b.eq = b.in = (c: string, v: unknown) => { filters.push([t, c, v]); return b; };
      b.order = (c: string, o: unknown) => { if (t === "booking_settings") orders.push([c, o]); return b; };
      b.then = (r: (x: unknown) => unknown) => r({ data: rows }); return b; };
    const db = { from: (t: string) => t === "booking_settings" ? q(t, [{ company_id: "c1", calendar_id: null, max_days_ahead: 14, updated_by: "boss" }])
      : t === "user_roles" ? q(t, [{ user_id: "boss" }]) : q(t, []), rpc: async () => ({ data: null, error: null }) };
    const r = await runCalendarSync(db, { clientId: "c", clientSecret: "s" }, fakeFetch([]).f);
    expect(r.errors[0]).toMatch(/no_connected_google_account/);
    expect(filters).toContainEqual(["email_accounts", "user_id", ["boss"]]);
    expect(orders).toEqual([["calendar_sync_attempted_at", { ascending: true, nullsFirst: true }]]);
    const out = await runCalendarSync(db, { clientId: "c", clientSecret: "s" }, fakeFetch([]).f, new Date(), 0);
    expect(out.companies).toBe(0);
  });
});
