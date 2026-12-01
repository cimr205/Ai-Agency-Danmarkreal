import { useQuery } from "@tanstack/react-query";
import { invokeFunction } from "@/lib/functions";
import { explainError } from "@/lib/errors";

// AI runs on one shared, platform-level endpoint (see
// supabase/functions/_shared/aiConnection.ts), currently an external
// provider. Don't call it self-hosted in the UI. There is no per-company "connect your AI provider" step — every
// company gets AI automatically. This just reports whether the shared
// model is reachable (ai-health). That does not prove requests
// succeed: a used-up quota still reports as reachable.
export interface AIStatus {
  online: boolean;
  detail: string;
}

export function useAIStatus() {
  return useQuery({
    queryKey: ["ai-status"],
    queryFn: async (): Promise<AIStatus> => {
      try {
        const data = await invokeFunction<{ model?: string } | null>("ai-health", { body: {} });
        return { online: true, detail: data?.model ?? "AI" };
      } catch (error) {
        return { online: false, detail: explainError(error, { action: "check the AI connection" }).message };
      }
    },
    staleTime: 60_000,
  });
}
