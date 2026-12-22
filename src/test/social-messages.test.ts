// MOCK TESTED: recorded-shape Meta webhook payloads and Send API answers.
import { describe, expect, it } from "vitest";
import { parseMessagingWebhook } from "../../supabase/functions/_shared/socialComments";
import { MetaSocialProvider } from "../../supabase/functions/_shared/journey/providers";

describe("Messenger and Instagram direct messages", () => {
  it("keeps what the person wrote and skips echoes, reads and our own account", () => {
    const events = parseMessagingWebhook({ object: "page", entry: [{ id: "111", messaging: [
      { sender: { id: "900" }, recipient: { id: "111" }, timestamp: 1798000000000, message: { mid: "m_1", text: "Hej, hvad koster et badeværelse?" } },
      { sender: { id: "111" }, recipient: { id: "900" }, message: { mid: "m_2", text: "svar", is_echo: true } },
      { sender: { id: "900" }, recipient: { id: "111" }, read: { watermark: 1 } },
      { sender: { id: "900" }, recipient: { id: "111" }, message: { mid: "m_3", attachments: [{}] } },
    ] }] });
    expect(events).toEqual([{ platform: "facebook", accountId: "111", contactId: "900", externalId: "m_1", text: "Hej, hvad koster et badeværelse?", at: new Date(1798000000000).toISOString() }]);
    expect(parseMessagingWebhook({ object: "instagram", entry: [{ id: "222", messaging: [{ sender: { id: "901" }, message: { mid: "ig_1", text: "Pris?" } }] }] })[0])
      .toMatchObject({ platform: "instagram", accountId: "222", contactId: "901" });
    expect(parseMessagingWebhook({ object: "whatsapp_business_account", entry: [] })).toEqual([]);
  });
});

describe("Meta Send API provider", () => {
  const db = { rpc: async (fn: string, args: unknown) => { calls.push({ fn, args }); return { error: null }; } } as never;
  let calls: Array<{ fn: string; args: unknown }> = [];
  const base = { companyId: "c1", customerId: "u1", platform: "facebook" as const, accountId: "111", recipientId: "900", commentId: null, commentEventId: null, text: "Hej", actionId: "a1" };

  it("answers inside the window as a RESPONSE to the person and records the message", async () => {
    calls = [];
    let sent: { url: string; body: Record<string, unknown> } | null = null;
    const p = new MetaSocialProvider(db, async () => ({ pageId: "111", token: "tok" }), "v26.0", (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ recipient_id: "900", message_id: "m_out" }));
    }) as typeof fetch);
    expect(await p.send({ ...base, mode: "standard" })).toEqual({ providerMessageId: "m_out" });
    expect(sent!.url).toBe("https://graph.facebook.com/v26.0/111/messages");
    expect(sent!.body).toEqual({ recipient: { id: "900" }, messaging_type: "RESPONSE", message: { text: "Hej" } });
    expect(calls[0]).toMatchObject({ fn: "record_social_message", args: { _message: { direction: "outbound", externalId: "m_out", kind: "message", customerId: "u1" } } });
  });

  it("sends the private reply to the comment, not to the person, and refuses one without a comment", async () => {
    calls = [];
    let body: Record<string, unknown> = {};
    const p = new MetaSocialProvider(db, async () => ({ pageId: "111", token: "tok" }), "v26.0", (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ message_id: "m_pr" }));
    }) as typeof fetch);
    await p.send({ ...base, mode: "private_reply", commentId: "123_456", commentEventId: "e1" });
    expect(body.recipient).toEqual({ comment_id: "123_456" });
    expect(calls[0]).toMatchObject({ args: { _message: { kind: "private_reply", commentEventId: "e1" } } });
    await expect(p.send({ ...base, mode: "private_reply" })).rejects.toThrow(/comment id/);
  });

  it("reports Meta's error and records nothing when the send fails", async () => {
    calls = [];
    const p = new MetaSocialProvider(db, async () => ({ pageId: "111", token: "tok" }), "v26.0",
      (async () => new Response(JSON.stringify({ error: { code: 10, message: "outside of allowed window" } }), { status: 400 })) as typeof fetch);
    await expect(p.send({ ...base, mode: "standard" })).rejects.toThrow(/400 10 outside of allowed window/);
    expect(calls).toHaveLength(0);
  });
});
