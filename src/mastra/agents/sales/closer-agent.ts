/**
 * AI Closer agent: the Mastra side of the sales dialogue.
 *
 * The agent reads the situation that the conductor assembles (company,
 * confirmed knowledge, offers, journey state, conversation) and returns a
 * structured decision. It never acts: the conductor validates the decision on
 * the server (`supabase/functions/_shared/journey/brain.ts`) and only then
 * runs the move through the policy gate. The model comes from the shared
 * router as a `complex` task, so the small local model is never used for it.
 */
import { Agent } from "@mastra/core/agent";
import type { LanguageModel } from "ai";
import { z } from "zod";
import {
  BRAIN_INTENTS, BRAIN_MOVES, CLOSER_INSTRUCTIONS, type BrainInput, type CloserBrain, renderCloserPrompt,
} from "../../../../supabase/functions/_shared/journey/brain.ts";
import { resolveModel } from "../../model-router.ts";

export const brainDecisionSchema = z.object({
  intent: z.enum(BRAIN_INTENTS).describe("What the customer's newest message means"),
  move: z.enum(BRAIN_MOVES).describe("The single next move"),
  reasoning: z.string().describe("Short reason for the move, for the owner's audit"),
  uncertainty: z.enum(["low", "medium", "high"]),
  offer_id: z.string().nullable().optional().describe("Id of the offer the customer means, from YDELSER"),
  needs: z.array(z.object({ key: z.string(), value: z.string(), quote: z.string().describe("The customer's exact words") })).optional(),
  slot_index: z.number().int().nullable().optional(),
  requested_discount_pct: z.number().nullable().optional(),
  objection_kind: z.enum(["price", "timing", "competitor", "trust", "scope"]).nullable().optional(),
  follow_up_days: z.number().int().nullable().optional(),
  reply: z.string().nullable().optional().describe("Message body to the customer, without greeting or signature"),
  cited_knowledge: z.array(z.string()).optional().describe("Ids from VIDEN used in the reply"),
  missing_information: z.array(z.string()).optional(),
  escalation: z.object({ title: z.string(), why: z.string(), fact_key: z.string().nullable().optional() }).nullable().optional(),
});
export type BrainDecisionOutput = z.infer<typeof brainDecisionSchema>;

export function createCloserAgent(model: LanguageModel): Agent {
  return new Agent({ id: "ai-closer", name: "AI Closer", instructions: CLOSER_INSTRUCTIONS, model });
}

/** Wraps the Mastra agent in the port the conductor calls. */
export function mastraCloserBrain(model: LanguageModel, modelId: string, opts: { temperature?: number; maxOutputTokens?: number } = {}): CloserBrain {
  const agent = createCloserAgent(model);
  return {
    id: modelId,
    async decide(input: BrainInput) {
      const res = await agent.generate(renderCloserPrompt(input), {
        structuredOutput: { schema: brainDecisionSchema, jsonPromptInjection: "auto" },
        modelSettings: { temperature: opts.temperature ?? 0.2, maxOutputTokens: opts.maxOutputTokens ?? 900 },
      });
      const usage = (res as { usage?: { inputTokens?: number; outputTokens?: number } }).usage;
      return { decision: res.object, usage: usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : undefined };
    },
  };
}

/**
 * The closer brain from env (MASTRA_STANDARD_LLM_* or MASTRA_ADVANCED_LLM_*).
 * Null with a reason when no eligible model is configured: the conductor then
 * answers with the deterministic closer and records that it did.
 */
export function closerBrainFromEnv(env: Record<string, string | undefined> = process.env): { brain: CloserBrain | null; reason: string } {
  const r = resolveModel("complex", env);
  if (r.status !== "ok") return { brain: null, reason: r.reason };
  return { brain: mastraCloserBrain(r.model, `${r.source}:${r.modelId}`), reason: `model ${r.modelId} (${r.modelClass})` };
}
