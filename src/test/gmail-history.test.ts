// MOCK TESTED: recorded-shape responses of the Gmail history API.
import { describe, expect, it } from "vitest";
import { currentHistoryId, listAddedSince } from "../../supabase/functions/_shared/gmailHistory";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("Gmail incremental sync", () => {
  it("collects added messages across pages, skips drafts and duplicates, keeps the newest history id", async () => {
    const urls: string[] = [];
    const r = await listAddedSince("t", "100", async (url) => {
      urls.push(url);
      return new URL(url).searchParams.get("pageToken")
        ? json({ history: [{ messagesAdded: [{ message: { id: "m2" } }, { message: { id: "m3" } }] }], historyId: "130" })
        : json({ history: [{ messagesAdded: [{ message: { id: "m1" } }, { message: { id: "d1", labelIds: ["DRAFT"] } }, { message: { id: "m2" } }] }], historyId: "120", nextPageToken: "p2" });
    });
    expect(r).toEqual({ kind: "changes", messageIds: ["m1", "m2", "m3"], historyId: "130" });
    expect(new URL(urls[0]).searchParams.get("historyTypes")).toBe("messageAdded");
    expect(new URL(urls[0]).searchParams.get("startHistoryId")).toBe("100");
  });
  it("asks for a full sync when the history id is too old (404), invalid, or there are too many changes", async () => {
    expect(await listAddedSince("t", "100", async () => json({}, 404))).toEqual({ kind: "full_sync_required" });
    expect(await listAddedSince("t", "abc", async () => { throw new Error("no call"); })).toEqual({ kind: "full_sync_required" });
    let n = 0;
    expect(await listAddedSince("t", "1", async () => json({ history: [{ messagesAdded: [{ message: { id: `x${n++}` } }] }], nextPageToken: "more" }), 3))
      .toEqual({ kind: "full_sync_required" });
  });
  it("reports an expired token and other failures without inventing an empty result", async () => {
    expect(await listAddedSince("t", "1", async () => json({}, 401))).toEqual({ kind: "unauthorized" });
    expect(await listAddedSince("t", "1", async () => json({}, 429))).toEqual({ kind: "error", status: 429 });
  });
  it("reads the starting point from the profile", async () => {
    expect(await currentHistoryId("t", async () => json({ historyId: "555" }))).toBe("555");
    expect(await currentHistoryId("t", async () => json({}, 500))).toBeNull();
  });
});
