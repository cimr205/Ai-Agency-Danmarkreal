/**
 * What happened to called leads, by where the lead came from. Each lead counts
 * once: its most recent call in the period decides its outcome. Outcomes are
 * what the salesperson registered, not proof of a conversation or a sale.
 */
export type OutcomeGroup = 'lead_gen' | 'other';
export type CallRow = { lead_id: string | null; outcome: string; dialed_at: string; lead?: { tags?: string[] | null } | null };

export interface OutcomeStats {
  leads: number;
  attempts: number;
  interested: number;
  callback: number;
  notInterested: number;
  noAnswer: number;
}

/** Below this many leads, a rate says too little to compare. */
export const MIN_LEADS_FOR_RATE = 20;

const empty = (): OutcomeStats => ({ leads: 0, attempts: 0, interested: 0, callback: 0, notInterested: 0, noAnswer: 0 });

export function computeOutcomeStats(calls: CallRow[]): Record<OutcomeGroup, OutcomeStats> {
  const stats = { lead_gen: empty(), other: empty() };
  const latest = new Map<string, CallRow>();
  for (const call of calls) {
    if (!call.lead_id) continue;
    const group: OutcomeGroup = call.lead?.tags?.includes('lead-gen') ? 'lead_gen' : 'other';
    stats[group].attempts++;
    const previous = latest.get(call.lead_id);
    if (!previous || call.dialed_at > previous.dialed_at) latest.set(call.lead_id, call);
  }
  for (const call of latest.values()) {
    const s = stats[call.lead?.tags?.includes('lead-gen') ? 'lead_gen' : 'other'];
    s.leads++;
    if (call.outcome === 'interested') s.interested++;
    else if (call.outcome === 'callback') s.callback++;
    else if (call.outcome === 'not_interested') s.notInterested++;
    else s.noAnswer++;
  }
  return stats;
}

/** "12 %", or null when there are too few leads to say anything. */
export function rate(part: number, stats: OutcomeStats): number | null {
  return stats.leads >= MIN_LEADS_FOR_RATE ? Math.round((part / stats.leads) * 100) : null;
}
