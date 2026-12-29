import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Both schedulers may be on at once; the loops they share must take the same lease (ARCH-7).
describe('scheduler leases', () => {
  const read = (file: string) => readFileSync(file, 'utf8');
  it.each([
    ['calendar-sync', 'supabase/functions/journey-tick/index.ts', 'runCalendarSync(db'],
    ['research', 'supabase/functions/mission-research/index.ts', 'await step(db, m)'],
    ['learning', 'supabase/functions/journey-tick/index.ts', 'runLearningCycle(db'],
  ])('%s is guarded in the edge scheduler and the worker', (lease, file, work) => {
    const source = read(file);
    const held = source.indexOf(`withLease(db, "${lease}"`);
    expect(held).toBeGreaterThan(0);
    expect(source.indexOf(work)).toBeGreaterThan(held);
    expect(read('growth-os/conductor/main.ts')).toContain(`withLease(db, "${lease}"`);
  });
});
