/// <reference types="node" />
/**
 * Conductor loop: claims due journeys fairly across tenants, runs each one
 * through the Mastra sales-journey workflow with bounded concurrency, and
 * keeps a status object for /health. A crash loses nothing: leases expire
 * and another worker repeats the same idempotent action.
 */
import { claimDueJourneys, type ConductorPorts } from "../../supabase/functions/_shared/journey/conductor.ts";
import { createSalesJourneyWorkflow, runJourneyWorkflow, type SalesJourneyOutcome } from "../../src/mastra/workflows/sales-journey.ts";

export interface ConductorStatus {
  worker: string;
  state: "starting" | "running" | "stopping" | "stopped" | "error";
  started_at: string;
  last_poll_at: string | null;
  last_success_at: string | null;
  processed: number;
  outcomes: Record<string, number>;
  last_error: string | null;
  in_flight: number;
}

export function newStatus(worker: string): ConductorStatus {
  return { worker, state: "starting", started_at: new Date().toISOString(), last_poll_at: null, last_success_at: null, processed: 0, outcomes: {}, last_error: null, in_flight: 0 };
}

/** One poll: claim and run. Returns the outcomes (used by tests and the benchmark). */
export async function pollOnce(ports: ConductorPorts, status: ConductorStatus, opts: { limit?: number; perTenant?: number; concurrency?: number; leaseSeconds?: number } = {}): Promise<SalesJourneyOutcome[]> {
  const workflow = createSalesJourneyWorkflow(ports);
  status.last_poll_at = new Date().toISOString();
  const claims = await claimDueJourneys(ports, opts.limit ?? 20, opts.perTenant ?? 5, opts.leaseSeconds ?? 120);
  status.last_success_at = new Date().toISOString();
  const out: SalesJourneyOutcome[] = [];
  const queue = [...claims];
  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 5, queue.length || 1)) }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      status.in_flight++;
      try {
        const r = await runJourneyWorkflow(workflow, c);
        out.push(r);
        status.outcomes[r.outcome] = (status.outcomes[r.outcome] ?? 0) + 1;
      } catch (e) {
        // The lease expires and the action is retried; the error is visible.
        status.last_error = (e as Error).message;
        status.outcomes.crashed = (status.outcomes.crashed ?? 0) + 1;
      } finally {
        status.in_flight--;
        status.processed++;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

export async function runLoop(ports: ConductorPorts, status: ConductorStatus, opts: { pollMs: number; idleMs?: number; signal: AbortSignal; concurrency?: number }) {
  status.state = "running";
  let backoff = 0;
  while (!opts.signal.aborted) {
    try {
      const done = await pollOnce(ports, status, { concurrency: opts.concurrency });
      backoff = 0;
      // Busy: poll again at once. Idle: short sleep keeps first-action latency low.
      if (!done.length) await sleep(opts.pollMs, opts.signal);
    } catch (e) {
      status.last_error = (e as Error).message;
      backoff = Math.min(30_000, Math.max(1000, backoff * 2));
      await sleep(backoff, opts.signal);
    }
  }
  status.state = "stopped";
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

/** Healthy only when the database answered recently; reports the real queue. */
export function healthOf(status: ConductorStatus, queue: Record<string, unknown> | null, now = Date.now()) {
  const fresh = status.last_success_at && now - new Date(status.last_success_at).getTime() < 30_000;
  const healthy = status.state === "running" && !!fresh;
  return { status: healthy ? 200 : 503, body: { ok: healthy, ...status, queue } };
}
