import { describe, expect, it, vi } from "vitest";
import { buildCapiEvent, classifyCapiResponse, sendCapiEvent } from "../../supabase/functions/_shared/metaCapi";

const job = {
  id: "6f1c8f0e-0000-4000-8000-000000000001",
  meta_lead_id: "900000000000000001",
  event_name: "Won" as const,
  occurred_at: "2027-01-01T12:00:00Z",
  email: " Mette@Kunde.test ",
  phone: "+45 12 34 56 78",
};
const sha = async (v: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))), (b) => b.toString(16).padStart(2, "0")).join("");

describe("buildCapiEvent", () => {
  it("sends hashes, the lead id as text and a stable event id", async () => {
    const event = await buildCapiEvent(job);
    expect(event.event_id).toBe(job.id);
    expect(event.event_time).toBe(1798804800);
    expect(event.user_data).toEqual({
      lead_id: "900000000000000001",
      em: [await sha("mette@kunde.test")],
      ph: [await sha("4512345678")],
    });
    expect(JSON.stringify(event)).not.toMatch(/kunde|12345678/i);
  });

  it("leaves out what the contact does not have", async () => {
    const event = await buildCapiEvent({ ...job, email: "", phone: null });
    expect(event.user_data).toEqual({ lead_id: job.meta_lead_id });
  });
});

describe("classifyCapiResponse", () => {
  it.each([
    [200, { events_received: 1 }, "sent"],
    [200, {}, "retry"],
    [400, { error: { code: 190, message: "expired" } }, "pause"],
    [400, { error: { code: 100, message: "bad parameter" } }, "dead"],
    [400, { error: { code: 4, message: "rate limit" } }, "retry"],
    [429, {}, "retry"],
    [500, {}, "retry"],
  ])("%s %j -> %s", (status, body, outcome) => {
    expect(classifyCapiResponse(status, body).outcome).toBe(outcome);
  });
});

describe("sendCapiEvent", () => {
  // jsdom lacks AbortSignal.timeout; the edge runtime has it.
  AbortSignal.timeout ??= () => new AbortController().signal;

  it("keeps the token out of the URL and out of stored errors", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ error: { code: 100, message: "bad secret-token" } }), { status: 400 }));
    const result = await sendCapiEvent("123456789", "secret-token", {}, { version: "v26.0", fetchFn: fetchFn as unknown as typeof fetch });
    const [url] = fetchFn.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://graph.facebook.com/v26.0/123456789/events");
    expect(result.error).toBe("bad [token]");
  });

  it("retries when Meta cannot be reached", async () => {
    const fetchFn = vi.fn(async () => { throw new Error("offline"); });
    const result = await sendCapiEvent("123456789", "t", {}, { version: "v26.0", fetchFn: fetchFn as unknown as typeof fetch });
    expect(result.outcome).toBe("retry");
  });
});
