import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { budgetGate } from "../../growth-os/conductor/usage";
import { withLease } from "../../growth-os/conductor/lease";
import { aiBudgetAllows } from "../../supabase/functions/_shared/aiBudget";
import { claimOneByOne } from "../../supabase/functions/workflow-runner/claim";
import { refusesSalesJourneyOperation } from "../../supabase/functions/ai-operating-manager/journeyGuard";

const rpcDb = (data: unknown, error: { message: string } | null = null) =>
  ({ rpc: vi.fn(async () => ({ data, error })) }) as unknown as Parameters<typeof budgetGate>[0];
const noPrices = () => undefined;

describe("AI budget", () => {
  it("lets a limited company use models without AI_PRICE_* when the database estimates the cost", async () => {
    expect(await budgetGate(rpcDb({ allowed: true, limit_dkk: 100, estimated_dkk: 2 }), noPrices)("c1")).toBe(true);
    // Before the migration there is no estimate: a limit cannot be enforced, so no model.
    expect(await budgetGate(rpcDb({ allowed: true, limit_dkk: 100 }), noPrices)("c1")).toBe(false);
  });

  it("fails closed when the budget is used up or cannot be read", async () => {
    for (const db of [rpcDb({ allowed: false, limit_dkk: 100, estimated_dkk: 101 }), rpcDb(null, { message: "down" })]) {
      expect(await budgetGate(db, noPrices)("c1")).toBe(false);
      expect(await aiBudgetAllows(db, "c1")).toBe(false);
    }
    expect(await aiBudgetAllows(rpcDb({ allowed: true }), "c1")).toBe(true);
  });
});

describe("background work", () => {
  it("runs a loop only in the replica that holds the lease", async () => {
    const work = vi.fn(async () => {});
    expect(await withLease(rpcDb(false), "learning", "w2", 10, work)).toBe(false);
    expect(work).not.toHaveBeenCalled();
    expect(await withLease(rpcDb(true), "learning", "w1", 10, work)).toBe(true);
    expect(work).toHaveBeenCalledOnce();
    await expect(withLease(rpcDb(null, { message: "down" }), "learning", "w1", 10, work)).rejects.toThrow("down");
    expect(work).toHaveBeenCalledOnce();
  });

  it("claims a workflow step only when the previous one is done, within a time budget", async () => {
    const log: string[] = [];
    let n = 0;
    let clock = 0;
    const claim = async () => { log.push(`claim${++n}`); return n; };
    for await (const step of claimOneByOne(claim, 25, 100, () => clock)) { log.push(`run${step}`); clock += 40; }
    expect(log).toEqual(["claim1", "run1", "claim2", "run2", "claim3", "run3"]);
    const left = [1];
    const seen: number[] = [];
    for await (const step of claimOneByOne(async () => left.shift() ?? null, 25)) seen.push(step);
    expect(seen).toEqual([1]);
  });
});

describe("sales journey actions", () => {
  it("can only be approved or rejected", () => {
    for (const op of ["edit", "retry", "anything"]) expect(refusesSalesJourneyOperation("sales_journey", op)).toBe(true);
    for (const op of ["approve", "reject"]) expect(refusesSalesJourneyOperation("sales_journey", op)).toBe(false);
    expect(refusesSalesJourneyOperation("customer", "retry")).toBe(false);
  });
});

describe("edge function config", () => {
  it("states verify_jwt for every function, so no deploy depends on the platform default", () => {
    const config = readFileSync("supabase/config.toml", "utf-8");
    const functions = readdirSync("supabase/functions", { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name !== "_shared").map((d) => d.name);
    const missing = functions.filter((name) => !new RegExp(`\\[functions\\.${name}\\]\\s*\\n(?:[^\\[]*\\n)?\\s*verify_jwt\\s*=`).test(config));
    expect(missing).toEqual([]);
  });
});
