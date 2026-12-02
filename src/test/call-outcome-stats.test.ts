import { describe, expect, it } from 'vitest';
import { computeOutcomeStats, MIN_LEADS_FOR_RATE, rate } from '@/lib/callOutcomeStats';

const call = (lead_id: string | null, outcome: string, dialed_at: string, tags: string[] | null = ['lead-gen']) =>
  ({ lead_id, outcome, dialed_at, lead: { tags } });

describe('computeOutcomeStats', () => {
  it('counts each lead once, by its latest call, and keeps sources apart', () => {
    const stats = computeOutcomeStats([
      call('a', 'no_answer', '2026-12-01T10:00:00Z'),
      call('a', 'interested', '2026-12-02T10:00:00Z'),
      call('b', 'not_interested', '2026-12-02T09:00:00Z'),
      call('c', 'callback', '2026-12-02T09:00:00Z', ['import']),
      call('d', 'no_answer', '2026-12-02T09:00:00Z', null),
      call(null, 'interested', '2026-12-02T09:00:00Z'),
    ]);
    expect(stats.lead_gen).toEqual({ leads: 2, attempts: 3, interested: 1, callback: 0, notInterested: 1, noAnswer: 0 });
    expect(stats.other).toEqual({ leads: 2, attempts: 2, interested: 0, callback: 1, notInterested: 0, noAnswer: 1 });
  });

  it('shows no rate below the minimum number of leads', () => {
    const few = computeOutcomeStats([call('a', 'interested', '2026-12-02')]).lead_gen;
    expect(rate(few.interested, few)).toBeNull();
    const many = computeOutcomeStats(Array.from({ length: MIN_LEADS_FOR_RATE }, (_, i) => call(`l${i}`, i < 5 ? 'interested' : 'no_answer', '2026-12-02'))).lead_gen;
    expect(rate(many.interested, many)).toBe(25);
  });
});
