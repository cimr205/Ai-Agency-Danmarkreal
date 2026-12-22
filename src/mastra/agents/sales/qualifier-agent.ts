/**
 * Lead qualifier agent: judges a researched candidate's fit from confirmed
 * knowledge and documented evidence. `supabase/functions/_shared/leadQualifier.ts`
 * checks its citations and keeps the hard rules binding.
 */
import { Agent } from "@mastra/core/agent";
import type { LanguageModel } from "ai";
import { z } from "zod";
import { QUALIFIER_INSTRUCTIONS, type QualifierBrain, type QualifierInput, renderQualifierPrompt } from "../../../../supabase/functions/_shared/leadQualifier.ts";
import { resolveModel } from "../../model-router.ts";

export const qualificationSchema = z.object({
  verdict: z.enum(["qualified", "not_qualified", "unsure"]),
  score: z.number().min(0).max(100),
  reasons: z.array(z.object({ text: z.string(), evidence_ids: z.array(z.string()), fact_ids: z.array(z.string()) })),
  risks: z.array(z.string()),
  missing: z.array(z.string()),
});

export function mastraQualifierBrain(model: LanguageModel, modelId: string): QualifierBrain {
  const agent = new Agent({ id: "lead-qualifier", name: "Lead qualifier", instructions: QUALIFIER_INSTRUCTIONS, model });
  return {
    id: modelId,
    async judge(input: QualifierInput) {
      const res = await agent.generate(renderQualifierPrompt(input), {
        structuredOutput: { schema: qualificationSchema, jsonPromptInjection: "auto" },
        modelSettings: { temperature: 0.1, maxOutputTokens: 600 },
      });
      const u = (res as { usage?: { inputTokens?: number; outputTokens?: number } }).usage;
      return { result: res.object, usage: u ? { inputTokens: u.inputTokens, outputTokens: u.outputTokens } : undefined };
    },
  };
}

export function qualifierBrainFromEnv(env: Record<string, string | undefined> = process.env): { brain: QualifierBrain | null; reason: string } {
  const r = resolveModel("complex", env);
  if (r.status !== "ok") return { brain: null, reason: r.reason };
  return { brain: mastraQualifierBrain(r.model, `${r.source}:${r.modelId}`), reason: `model ${r.modelId} (${r.modelClass})` };
}
