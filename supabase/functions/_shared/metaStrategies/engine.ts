// One tick: propose from fresh numbers, then send what the database lets through.

import { type DayRow, evaluate, type Proposal, type Strategy } from "./rules.ts";

export interface Candidate {
  company_id: string;
  config_id: string;
  meta_campaign_id: string;
  strategies: Strategy[];
  resultAction: string;
  targetCpa: number;
  trackingConfirmed: boolean;
  dailyBudget: number;
  maxStep: number;
  rulesVersion: number;
  leadDays: string[];
  eventDays: string[];
  rows: DayRow[];
}

export interface Change {
  id: string;
  company_id: string;
  meta_campaign_id: string;
  kind: "budget" | "pause";
  old_budget: number;
  new_budget: number | null;
}

export interface Store {
  /** Syncs companies whose numbers are old, so rules never run on stale data. */
  refresh(): Promise<void>;
  /** Active DKK campaigns under rules, only for companies with fresh data. */
  candidates(): Promise<Candidate[]>;
  propose(c: Candidate, p: Proposal): Promise<void>;
  claim(limit: number): Promise<Change[]>;
  /** Still switched on, approved and under the same rules? */
  maySend(change: Change): Promise<boolean>;
  unknown(limit: number): Promise<Change[]>;
  token(companyId: string): Promise<string | null>;
  finish(change: Change, status: "applied" | "failed" | "unknown", note: string | null): Promise<void>;
}

export interface Deps {
  store: Store;
  fetch: typeof fetch;
  graphBase: string;
  today: string;
  /** false: proposals only, nothing is ever sent to Meta. */
  execute: boolean;
  log: (message: string) => void;
}

const minor = (n: number) => Math.round(n * 100);

async function read(deps: Deps, token: string, id: string): Promise<{ daily_budget?: string; status?: string }> {
  const res = await deps.fetch(`${deps.graphBase}/${encodeURIComponent(id)}?fields=daily_budget,status`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`meta_read_${res.status}`);
  return await res.json();
}

const isDone = (change: Change, now: { daily_budget?: string; status?: string }) =>
  change.kind === "pause" ? now.status === "PAUSED" : Number(now.daily_budget) === minor(change.new_budget!);

async function send(deps: Deps, change: Change) {
  const { store } = deps;
  let token: string | null = null;
  try {
    token = await store.token(change.company_id);
    if (!token) return await store.finish(change, "failed", "reconnect_meta");
    const current = await read(deps, token, change.meta_campaign_id);
    // someone changed it at Meta since the proposal: their change wins
    if (change.kind === "budget" && Number(current.daily_budget) !== minor(change.old_budget)) {
      return await store.finish(change, "failed", "budget_changed_at_meta");
    }
    if (current.status !== "ACTIVE") return await store.finish(change, "failed", "not_active");
    if (!(await store.maySend(change))) return await store.finish(change, "failed", "stopped");
  } catch (e) {
    // nothing was written yet
    deps.log(`ads ${change.id}: ${e instanceof Error ? e.message : "error"}`);
    return await store.finish(change, "failed", "meta_unreadable");
  }
  try {
    const form = new URLSearchParams(change.kind === "pause" ? { status: "PAUSED" } : { daily_budget: String(minor(change.new_budget!)) });
    const res = await deps.fetch(`${deps.graphBase}/${encodeURIComponent(change.meta_campaign_id)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.success === true) return await store.finish(change, "applied", null);
    if (res.status >= 400 && res.status < 500) return await store.finish(change, "failed", String(body?.error?.message ?? "meta_refused").slice(0, 200));
    await store.finish(change, "unknown", "meta_no_answer");
  } catch (e) {
    deps.log(`ads ${change.id}: ${e instanceof Error ? e.message : "error"}`);
    // the write may have arrived: never repeat it, look instead
    await store.finish(change, "unknown", "meta_no_answer");
  }
}

async function reconcile(deps: Deps, change: Change) {
  const token = await deps.store.token(change.company_id);
  if (!token) return;
  try {
    const current = await read(deps, token, change.meta_campaign_id);
    await deps.store.finish(change, isDone(change, current) ? "applied" : "failed", isDone(change, current) ? null : "not_applied");
  } catch (e) {
    deps.log(`ads ${change.id}: ${e instanceof Error ? e.message : "error"}`);
  }
}

export async function tick(deps: Deps): Promise<void> {
  const { store } = deps;
  await store.refresh();
  for (const c of await store.candidates()) {
    const proposal = evaluate({ ...c, today: deps.today });
    if (proposal) await store.propose(c, proposal);
  }
  if (!deps.execute) return;
  for (const change of await store.unknown(10)) await reconcile(deps, change);
  // one at a time: a crash leaves one change to look up, not a batch
  for (let sent = 0; sent < 20; sent++) {
    const [change] = await store.claim(1);
    if (!change) break;
    await send(deps, change);
  }
}
