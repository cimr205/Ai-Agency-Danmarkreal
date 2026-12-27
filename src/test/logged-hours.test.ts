import { describe, expect, it } from 'vitest';
import { loggedHours, MAX_SHIFT_HOURS } from '@/hooks/api/useWorkforce';

const now = new Date('2026-12-27T12:00:00Z').getTime();

describe('loggedHours', () => {
  it('caps a session that was never checked out', () => {
    expect(loggedHours({ check_in: '2026-12-20T12:00:00Z', check_out: null }, now)).toBe(MAX_SHIFT_HOURS);
  });
  it('counts a running session up to now', () => {
    expect(loggedHours({ check_in: '2026-12-27T08:30:00Z', check_out: null }, now)).toBe(3.5);
  });
  it('keeps the recorded hours of a finished session, also a long one', () => {
    expect(loggedHours({ check_in: '2026-12-26T00:00:00Z', check_out: '2026-12-26T20:00:00Z' }, now)).toBe(20);
  });
});
