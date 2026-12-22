/**
 * Growth strategist agent: proposes target segments, search queries and
 * channels for a mission from the company's confirmed knowledge. It never
 * acts; `supabase/functions/_shared/strategist.ts` keeps only what the
 * knowledge supports, and the research step searches with that.
 */
import { Agent } from "@mastra/core/agent";
import type { LanguageModel } from "ai";
import { z } from "zod";
import {
  STRATEGIST_INSTRUCTIONS, renderStrategistPrompt, type StrategyBrain, type StrategyInput,
} from "../../../../supabase/functions/_shared/strategist.ts";
import { resolveModel } from "../../model-router.ts";

export const strategySchema = z.object({
  segments: z.array(z.object({ name: z.string(), why: z.string(), fact_ids: z.array(z.string()) })),
  queries: z.array(z.object({ text: z.string().describe("2-6 Danish words"), segment: z.string(), fact_ids: z.array(z.string()) })),
  channels: z.array(z.object({ channel: z.string(), why: z.string(), fact_ids: z.array(z.string()) })),
  missing: z.array(z.object({ fact_key: z.string(), question: z.string() })),
  uncertainty: z.enum(["low", "medium", "high"]),
});

export function mastraStrategyBrain(model: LanguageModel, modelId: string): StrategyBrain {
  const agent = new Agent({ id: "growth-strategist", name: "Growth strategist", instructions: STRATEGIST_INSTRUCTIONS, model });
  return {
    id: modelId,
    async propose(input: StrategyInput) {
      const res = await agent.generate(renderStrategistPrompt(input), {
        structuredOutput: { schema: strategySchema, jsonPromptInjection: "auto" },
        modelSettings: { temperature: 0.2, maxOutputTokens: 1500 },
      });
      const u = (res as { usage?: { inputTokens?: number; outputTokens?: number } }).usage;
      return { ...res.object, usage: u ? { inputTokens: u.inputTokens, outputTokens: u.outputTokens } : undefined };
    },
  };
}

export function strategyBrainFromEnv(env: Record<string, string | undefined> = process.env): { brain: StrategyBrain | null; reason: string } {
  const r = resolveModel("complex", env);
  if (r.status !== "ok") return { brain: null, reason: r.reason };
  return { brain: mastraStrategyBrain(r.model, `${r.source}:${r.modelId}`), reason: `model ${r.modelId} (${r.modelClass})` };
}
