/// <reference types="node" />
/**
 * Sales journey workflow (Mastra). One run = one tick of one claimed
 * journey: validate the claim, execute the planned action through the
 * policy gate, record the outcome. Durable state lives in Supabase (stage,
 * plan, lease, Control Room requests), so a crash between steps is recovered
 * by the lease expiring and the next worker re-running the same idempotent
 * action. No Mastra storage is required.
 */
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import {
  type ClaimedRun, type ConductorPorts, executeClaimedJourney, recordRunOutcome, type StepOutcome,
} from "../../../supabase/functions/_shared/journey/conductor.ts";

// guid, not uuid: the database accepts any 128-bit id, so RFC version bits must not crash a run.
const journeySchema = z.object({
  id: z.guid(),
  company_id: z.guid(),
  customer_id: z.guid(),
  stage: z.string(),
  next_action: z.string().nullable(),
  attempts: z.number().int(),
}).passthrough();

const claimSchema = z.object({ run_id: z.guid(), journey: journeySchema });
const outcomeSchema = z.object({
  run_id: z.string(),
  journey_id: z.string(),
  action: z.string().nullable(),
  outcome: z.enum(["done", "waiting", "retry", "blocked", "skipped"]),
  detail: z.record(z.string(), z.unknown()).optional(),
  errorClass: z.string().optional(),
  blockedReason: z.string().optional(),
});

export function createSalesJourneyWorkflow(ports: ConductorPorts) {
  const execute = createStep({
    id: "execute-planned-action",
    description: "Runs the journey's planned action behind the owner's policy gate",
    inputSchema: claimSchema,
    outputSchema: z.object({ run: claimSchema, result: z.custom<StepOutcome>() }),
    execute: async ({ inputData }) => {
      const run = inputData as unknown as ClaimedRun;
      return { run: inputData, result: await executeClaimedJourney(ports, run) };
    },
  });

  const record = createStep({
    id: "record-outcome",
    description: "Releases the lease and lets the database plan the next action",
    inputSchema: z.object({ run: claimSchema, result: z.custom<StepOutcome>() }),
    outputSchema: outcomeSchema,
    execute: async ({ inputData }) => {
      const run = inputData.run as unknown as ClaimedRun;
      const result = inputData.result as StepOutcome;
      await recordRunOutcome(ports, run, result);
      return {
        run_id: run.run_id, journey_id: run.journey.id, action: run.journey.next_action, outcome: result.outcome,
        detail: result.detail, errorClass: result.errorClass, blockedReason: result.blockedReason,
      };
    },
  });

  return createWorkflow({ id: "sales-journey-tick", inputSchema: claimSchema, outputSchema: outcomeSchema })
    .then(execute)
    .then(record)
    .commit();
}

export type SalesJourneyOutcome = z.infer<typeof outcomeSchema>;

/** Runs one claimed journey through the workflow; a failed run is reported, never hidden. */
export async function runJourneyWorkflow(workflow: ReturnType<typeof createSalesJourneyWorkflow>, claim: ClaimedRun): Promise<SalesJourneyOutcome> {
  const run = await workflow.createRun();
  const res = await run.start({ inputData: claim as unknown as z.infer<typeof claimSchema> });
  if (res.status !== "success") {
    const err = (res as { error?: unknown }).error;
    throw new Error(`workflow ${res.status}: ${err instanceof Error ? err.message : String(err ?? "")}`);
  }
  return res.result as SalesJourneyOutcome;
}
