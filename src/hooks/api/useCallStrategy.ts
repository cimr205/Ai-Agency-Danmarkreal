import { useMutation, useQueryClient } from '@tanstack/react-query';
import { invokeFunction } from '@/lib/functions';

/** Mirrors CallStrategy in supabase/functions/_shared/callStrategy.ts. */
export interface CallStrategy {
  version: 'call_strategy_v1';
  status: 'ready_for_review' | 'not_a_fit';
  summary: string;
  why_company: string[];
  offers: string[];
  opening: string;
  questions: Array<{ ask: string; purpose: string; if_yes: string; if_no: string }>;
  objections: Array<{ objection: string; answer: string }>;
  next_step: string;
  stop_if: string[];
  unknowns: string[];
  /** Reached leads the strategy learned from; missing on older strategies. */
  learned_from?: number;
  generated_at: string;
}

export type CallStrategyBlock = 'protected' | 'no_approved_offers';

/** The strategy saved on a lead, or null when there is none or it is another kind of text. */
export function savedStrategy(aiRecommendation: string | null | undefined): CallStrategy | null {
  if (!aiRecommendation?.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(aiRecommendation) as Partial<CallStrategy>;
    return parsed.version === 'call_strategy_v1' && Array.isArray(parsed.questions) ? (parsed as CallStrategy) : null;
  } catch {
    return null;
  }
}

/** Builds and saves a strategy on the server. The browser only sends the lead id. */
export function useCreateCallStrategy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (leadId: string) =>
      invokeFunction<{ strategy?: CallStrategy; blocked?: CallStrategyBlock }>('lead-call-strategy', { body: { lead_id: leadId } }),
    onSuccess: (result) => {
      if (result.strategy) qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });
}
