import { describe, expect, it } from "vitest";
import { GmailEmailProvider } from "../../supabase/functions/_shared/journey/providers";

function fakeDb() {
  const inserted: Array<Record<string, unknown>> = [];
  const acc = { id: "a1", user_id: "u1", email_address: "salg@firma.dk", access_token: "tok", refresh_token: "r", token_expires_at: new Date(Date.now() + 3600_000).toISOString(), provider: "gmail" };
  const chain = (table: string) => {
    const rows = table === "profiles" ? [{ user_id: "u1" }] : [acc];
    const b: Record<string, unknown> = {};
    for (const k of ["select", "eq", "order", "in"]) b[k] = () => b;
    b.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
    return b;
  };
  return { inserted, db: { from: (table: string) => ({ ...chain(table), insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null }; } }) } };
}
const mail = { companyId: "c1", customerId: "k1", to: "kunde@x.dk", subject: "Hej", body: "Tekst", messageId: "<journey-abc@ai-agency.dk>", actionId: "abc" };

describe("Gmail reconciliation by Message-ID", () => {
  it("finds a sent mail with rfc822msgid and records it once", async () => {
    const { db, inserted } = fakeDb();
    const urls: string[] = [];
    const p = new GmailEmailProvider(db as never, { clientId: "c", clientSecret: "s" }, (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ messages: [{ id: "g123", threadId: "t9" }] }), { status: 200 });
    }) as typeof fetch);
    expect(await p.findSent(mail)).toEqual({ providerMessageId: "g123" });
    expect(decodeURIComponent(urls[0])).toContain("q=rfc822msgid:journey-abc@ai-agency.dk");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ provider_message_id: "g123", message_id_header: "<journey-abc@ai-agency.dk>", thread_id: "t9", direction: "outbound" });
  });
  it("returns null when Gmail has no such mail, and throws on an API error", async () => {
    const { db } = fakeDb();
    const none = new GmailEmailProvider(db as never, { clientId: "c", clientSecret: "s" }, (async () => new Response(JSON.stringify({ resultSizeEstimate: 0 }), { status: 200 })) as typeof fetch);
    expect(await none.findSent(mail)).toBeNull();
    const err = new GmailEmailProvider(db as never, { clientId: "c", clientSecret: "s" }, (async () => new Response("{}", { status: 403 })) as typeof fetch);
    await expect(err.findSent(mail)).rejects.toThrow(/403/);
  });
});
