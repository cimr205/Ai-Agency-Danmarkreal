// MOCK TESTED: recorded-shape model answers and Meta API responses.
import { describe, expect, it } from "vitest";
import { sendCommentReplies, type CommentLead } from "../../supabase/functions/_shared/commentReply";
import { captionWithLink, CONTENT_PLATFORMS, parseVariants, trackedLink, validFrames } from "../../supabase/functions/_shared/contentEngine";
import { frameTimes } from "../lib/videoFrames";

describe("one brief, all platforms", () => {
  const full = Object.fromEntries(CONTENT_PLATFORMS.map((p) => [p, { text: `tekst ${p}`, hashtags: ["#bad værelse", "x", 4] }]));

  it("keeps one capped draft per platform", () => {
    const v = parseVariants(`Here you go: ${JSON.stringify(full)}`);
    expect(Object.keys(v)).toEqual([...CONTENT_PLATFORMS]);
    expect(v.instagram).toEqual({ text: "tekst instagram", hashtags: ["#badværelse", "#x"] });
    expect(v.google_business.hashtags).toEqual([]);
  });

  it("refuses an answer that skips a platform", () => {
    expect(() => parseVariants(JSON.stringify({ ...full, tiktok: { text: " " } }))).toThrow("No draft for tiktok");
  });

  it("tags the offer link with the platform and campaign", () => {
    expect(trackedLink("https://firma.dk/pris?a=1", "linkedin", "12345678-aaaa")).toBe(
      "https://firma.dk/pris?a=1&utm_source=linkedin&utm_medium=organic&utm_campaign=12345678");
  });
});

interface World { claim?: string; claimError?: boolean; messageFails?: boolean }

function world(w: World = {}) {
  const calls: string[] = [];
  const errors: string[] = [];
  const db = {
    rpc: async (fn: string) => {
      if (fn !== "claim_comment_reply") return { error: null };
      return w.claimError ? { data: null, error: { message: "down" } } : { data: w.claim ?? "claimed", error: null };
    },
    from: () => ({
      update: (patch: Record<string, unknown>) => {
        if (patch.reply_error) errors.push(String(patch.reply_error));
        const q = { eq: () => q, then: (ok: (v: unknown) => unknown) => ok({ error: null }) };
        return q;
      },
    }),
  };
  const fetchFn = (async (url: string) => {
    calls.push(url.replace("https://graph.facebook.com/v26.0/", ""));
    if (w.messageFails && url.endsWith("/messages")) return new Response("{}", { status: 400 });
    return new Response(JSON.stringify({ message_id: "m1", id: "r1" }));
  }) as typeof fetch;
  const lead: CommentLead = { event_id: "e1", company_id: "c1", customer_id: "u1", campaign_id: "k1", public_reply: "Sendt!", private_message: "Her er den" };
  const send = () => sendCommentReplies(db, lead, { platform: "instagram", accountId: "222", commentId: "333", fromId: "900" },
    async () => ({ pageId: "111", token: "tok" }), "v26.0", fetchFn);
  return { send, calls, errors };
}

describe("automatic replies to a comment", () => {
  it("sends the direct message first, then the public reply", async () => {
    const w = world();
    expect(await w.send()).toBe("sent");
    expect(w.calls).toEqual(["111/messages", "333/replies"]);
  });

  it.each([
    ["the emergency stop is on", { claim: "emergency_stop" }],
    ["the person already got an answer", { claim: "already_answered" }],
    ["the person has opted out", { claim: "opted_out" }],
    ["the database cannot be asked", { claimError: true }],
  ])("sends nothing when %s", async (_name, state) => {
    const w = world(state);
    expect(await w.send()).toBe("skipped");
    expect(w.calls).toEqual([]);
  });

  it("does not claim publicly that a failed message was sent", async () => {
    const w = world({ messageFails: true });
    expect(await w.send()).toBe("failed");
    expect(w.calls).toEqual(["111/messages"]);
    expect(w.errors[0]).toContain("Meta send failed");
  });
});

describe("publishing and video stills", () => {
  it("adds the tracked link only where it can be clicked", () => {
    expect(captionWithLink("Hej", "linkedin", "https://firma.dk", "12345678-a")).toContain("utm_source=linkedin");
    expect(captionWithLink("Hej", "instagram", "https://firma.dk", "12345678-a")).toBe("Hej");
    expect(captionWithLink("Hej", "facebook", null, "12345678-a")).toBe("Hej");
  });

  it("accepts only a few small base64 JPEG frames", () => {
    expect(validFrames(undefined)).toEqual([]);
    expect(validFrames(["/9j/4AAQ=="])).toEqual(["/9j/4AAQ=="]);
    for (const bad of ["x", ["iVBORw0KGgo="], ["/9j/<script>"], Array(7).fill("/9j/4A=="), [`/9j/${"A".repeat(700_000)}`]]) {
      expect(validFrames(bad)).toBeNull();
    }
  });

  it("spreads the stills evenly inside the video", () => {
    expect(frameTimes(12, 3)).toEqual([2, 6, 10]);
    expect(frameTimes(Infinity)).toEqual([]);
    expect(frameTimes(0)).toEqual([]);
  });
});
