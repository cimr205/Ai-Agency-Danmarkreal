import { budgetedFetch } from "./aiBudget.ts";
import { getCompanyAI } from "./aiConnection.ts";
import type { AskAi } from "./voiceReceptionist.ts";

/** One question to the shared model, used to read a finished call. */
// deno-lint-ignore no-explicit-any
export function askCompanyAi(db: any, companyId: string): AskAi {
  return async (system, user) => {
    const ai = await getCompanyAI(db, companyId);
    if (!ai) return null;
    const res = await budgetedFetch(db, companyId, "voice-agent")(ai.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${ai.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: ai.model, models: ai.models,
        reasoning: { effort: "none" },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        max_tokens: 300,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      console.error("voice agent: message extraction failed", res.status);
      return null;
    }
    return (await res.json()).choices?.[0]?.message?.content ?? null;
  };
}
