/**
 * Outreach writer agent: drafts the first personal mail to a researched lead.
 * It never sends; `supabase/functions/_shared/journey/outreachWriter.ts`
 * validates the draft and the conductor sends it through the policy gate.
 */
import { Agent } from "@mastra/core/agent";
import type { LanguageModel } from "ai";
import { z } from "zod";
import { OUTREACH_INSTRUCTIONS, type OutreachBrain, type OutreachInput, renderOutreachPrompt } from "../../../../supabase/functions/_shared/journey/outreachWriter.ts";
import { resolveModel } from "../../model-router.ts";

export const outreachSchema = z.object({
  subject: z.string(),
  body: z.string().describe("Brødtekst uden hilsen og underskrift"),
  cited_knowledge: z.array(z.string()),
  cited_evidence: z.array(z.string()),
  personalization: z.string().describe("Hvad i dokumentationen mailen bygger på"),
  uncertainty: z.enum(["low", "medium", "high"]),
});

export function mastraOutreachBrain(model: LanguageModel, modelId: string): OutreachBrain {
  const agent = new Agent({ id: "outreach-writer", name: "Outreach writer", instructions: OUTREACH_INSTRUCTIONS, model });
  return {
    id: modelId,
    async write(input: OutreachInput) {
      const res = await agent.generate(renderOutreachPrompt(input), {
        structuredOutput: { schema: outreachSchema, jsonPromptInjection: "auto" },
        modelSettings: { temperature: 0.4, maxOutputTokens: 700 },
      });
      const u = (res as { usage?: { inputTokens?: number; outputTokens?: number } }).usage;
      return { draft: res.object, usage: u ? { inputTokens: u.inputTokens, outputTokens: u.outputTokens } : undefined };
    },
  };
}

export function outreachBrainFromEnv(env: Record<string, string | undefined> = process.env): { brain: OutreachBrain | null; reason: string } {
  const r = resolveModel("complex", env);
  if (r.status !== "ok") return { brain: null, reason: r.reason };
  return { brain: mastraOutreachBrain(r.model, `${r.source}:${r.modelId}`), reason: `model ${r.modelId} (${r.modelClass})` };
}
