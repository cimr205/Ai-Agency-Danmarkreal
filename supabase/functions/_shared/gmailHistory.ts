// Incremental Gmail sync from the mailbox's last history id.
//
// Gmail API (developers.google.com/gmail/api/guides/sync): history.list from a
// startHistoryId returns what changed since then; when that id is outside the
// available range it answers 404 and "your client must perform a full sync".
// history.list costs 2 quota units, messages.list 5, messages.get 5
// (reference/quota; 6,000 units per user per minute).

export type HistoryResult =
  | { kind: "changes"; messageIds: string[]; historyId: string | null }
  | { kind: "full_sync_required" }
  | { kind: "unauthorized" }
  | { kind: "error"; status: number };

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const MAX_PAGES = 10;

/** Ids of messages added since `startHistoryId`, newest history id, oldest first, without duplicates. */
export async function listAddedSince(token: string, startHistoryId: string, fetcher: Fetcher = fetch, maxIds = 200): Promise<HistoryResult> {
  if (!/^\d{1,20}$/.test(startHistoryId)) return { kind: "full_sync_required" };
  const ids: string[] = [];
  const seen = new Set<string>();
  let pageToken: string | null = null;
  let historyId: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const u = new URL(`${BASE}/history`);
    u.searchParams.set("startHistoryId", startHistoryId);
    u.searchParams.set("historyTypes", "messageAdded");
    u.searchParams.set("maxResults", "100");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const res = await fetcher(u.toString(), { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 404) return { kind: "full_sync_required" };
    if (res.status === 401) return { kind: "unauthorized" };
    if (!res.ok) return { kind: "error", status: res.status };
    const body = await res.json() as { history?: Array<{ messagesAdded?: Array<{ message?: { id?: string; labelIds?: string[] } }> }>; historyId?: string; nextPageToken?: string };
    historyId = body.historyId ?? historyId;
    for (const h of body.history ?? []) {
      for (const m of h.messagesAdded ?? []) {
        const id = m.message?.id;
        // Drafts are not mail anyone sent.
        if (!id || seen.has(id) || m.message?.labelIds?.includes("DRAFT")) continue;
        seen.add(id);
        ids.push(id);
      }
    }
    pageToken = body.nextPageToken ?? null;
    if (!pageToken || ids.length >= maxIds) break;
  }
  // More changes than one sync takes: a full sync is cheaper and complete.
  if (pageToken && ids.length >= maxIds) return { kind: "full_sync_required" };
  return { kind: "changes", messageIds: ids, historyId };
}

/** The mailbox's current history id: the starting point after a full sync. */
export async function currentHistoryId(token: string, fetcher: Fetcher = fetch): Promise<string | null> {
  const res = await fetcher(`${BASE}/profile`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const body = await res.json() as { historyId?: string };
  return typeof body.historyId === "string" && /^\d{1,20}$/.test(body.historyId) ? body.historyId : null;
}
