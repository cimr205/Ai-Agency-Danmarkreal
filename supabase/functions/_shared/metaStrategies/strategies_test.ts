import assert from "node:assert/strict";
import { countResults, evaluate, type Input, measure } from "./rules.ts";
import { type Change, type Store, tick } from "./engine.ts";

const TODAY = "2026-03-20";
const day = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const rows = (spend: number, results: number, n = 14) =>
  Array.from({ length: n }, (_, i) => ({ insight_date: day(i + 4), spend, actions: [{ action_type: "lead", value: String(results) }, { action_type: "link_click", value: "99" }] }));
const base: Input = {
  strategies: ["scale_winner", "protect_efficiency", "stop_loss"], resultAction: "lead", targetCpa: 100,
  trackingConfirmed: true, dailyBudget: 200, maxStep: 50, leadDays: [], eventDays: [day(5)], rows: rows(190, 3), today: TODAY,
};

Deno.test("a cheap campaign that uses its budget is raised one small step", () => {
  const p = evaluate(base)!;
  assert.equal(p.strategy, "scale_winner");
  assert.equal(p.newBudget, 220);
  assert.equal(evaluate({ ...base, dailyBudget: 1000, rows: rows(900, 20) })!.newBudget, 1050);
  assert.equal(evaluate({ ...base, rows: rows(50, 3) }), null, "a budget that is not used is not raised");
  assert.equal(evaluate({ ...base, rows: rows(200, 12, 1) }), null, "one good day is not sustained use");
  assert.equal(evaluate({ ...base, strategies: ["stop_loss"] }), null, "only chosen strategies act");
});

Deno.test("too few results means no decision, and the newest days are not judged", () => {
  assert.equal(evaluate({ ...base, rows: rows(190, 3, 3) }), null);
  const fresh = [1, 2, 3].map((n) => ({ insight_date: day(n), spend: 999, actions: [{ action_type: "lead", value: "99" }] }));
  assert.equal(measure(fresh, "lead", TODAY).spend, 0);
  assert.equal(countResults([{ action_type: "lead", value: "2" }, { action_type: "onsite_conversion.lead", value: "2" }], "lead"), 2);
});

Deno.test("expensive results lower the budget; no results pauses only with trusted tracking and no CRM leads", () => {
  const dear = evaluate({ ...base, rows: rows(400, 2) })!;
  assert.equal(dear.strategy, "protect_efficiency");
  assert.equal(dear.newBudget, 180);
  const nothing = { ...base, rows: rows(100, 0) };
  assert.equal(evaluate(nothing)!.kind, "pause");
  assert.equal(evaluate({ ...nothing, trackingConfirmed: false }), null);
  assert.equal(evaluate({ ...nothing, leadDays: [day(5)] }), null);
  assert.equal(evaluate({ ...nothing, leadDays: [day(25)] })!.kind, "pause", "a lead before the period does not count");
  assert.equal(evaluate({ ...nothing, eventDays: [day(25)] }), null, "silent tracking pauses nothing");
});

const change: Change = { id: "a", company_id: "c", meta_campaign_id: "m", kind: "budget", old_budget: 200, new_budget: 220 };

function run(handler: (init?: RequestInit) => Response, execute = true, over: Partial<Store> = {}) {
  const done: Array<[string, string | null]> = [];
  const writes: string[] = [];
  const queue = [change];
  const store: Store = {
    refresh: async () => {}, candidates: async () => [], propose: async () => {},
    claim: async () => queue.splice(0, 1), maySend: async () => true, unknown: async () => [], token: async () => "t",
    finish: async (_c, status, note) => void done.push([status, note]),
    ...over,
  };
  const fetcher = ((_url: string, init?: RequestInit) => {
    if (init?.method === "POST") writes.push(String(init.body));
    return Promise.resolve(handler(init));
  }) as unknown as typeof fetch;
  return tick({ store, fetch: fetcher, graphBase: "https://graph.test", today: TODAY, execute, log: () => {} })
    .then(() => ({ done, writes }));
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const current = json.bind(null, { daily_budget: "20000", status: "ACTIVE" });

Deno.test("a change is written in øre after Meta still shows the old budget", async () => {
  const r = await run((init) => init?.method === "POST" ? json({ success: true }) : current());
  assert.deepEqual(r.writes, ["daily_budget=22000"]);
  assert.deepEqual(r.done, [["applied", null]]);
});

Deno.test("nothing is written when execution is off or someone changed the budget at Meta", async () => {
  assert.equal((await run(() => current(), false)).writes.length, 0);
  const drift = await run(() => json({ daily_budget: "30000", status: "ACTIVE" }));
  assert.equal(drift.writes.length, 0);
  assert.deepEqual(drift.done, [["failed", "budget_changed_at_meta"]]);
});

Deno.test("a lost reply is never repeated, only looked up", async () => {
  const lost = await run((init) => init?.method === "POST" ? json({}, 500) : current());
  assert.equal(lost.writes.length, 1);
  assert.deepEqual(lost.done, [["unknown", "meta_no_answer"]]);
  const later = await run(() => json({ daily_budget: "22000", status: "ACTIVE" }), true, { claim: async () => [], unknown: async () => [change] });
  assert.equal(later.writes.length, 0);
  assert.deepEqual(later.done, [["applied", null]]);
});

Deno.test("the stop button also stops a change already taken from the queue", async () => {
  const r = await run(() => current(), true, { maySend: async () => false });
  assert.equal(r.writes.length, 0);
  assert.deepEqual(r.done, [["failed", "stopped"]]);
});
