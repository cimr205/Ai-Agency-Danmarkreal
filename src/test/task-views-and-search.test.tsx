import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { applyView, type TaskView } from '@/hooks/api/useTasks';
import { DebouncedInput } from '@/components/shared/DebouncedInput';

const filtersFor = (view: TaskView) => {
  const calls: string[] = [];
  const query: Record<string, unknown> = {};
  for (const m of ['eq', 'gt', 'gte', 'lt', 'or', 'ilike']) {
    query[m] = (...args: unknown[]) => { calls.push(`${m} ${args.join(' ')}`); return query; };
  }
  applyView(query, { view });
  return calls.filter((c) => c.includes('due_date'));
};

describe('task date views', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('uses the viewer calendar day just after midnight', () => {
    vi.setSystemTime(new Date(2027, 0, 1, 0, 30));
    expect(filtersFor('today')).toEqual(['eq due_date 2027-01-01']);
    expect(filtersFor('overdue')).toEqual(['lt due_date 2027-01-01']);
    expect(filtersFor('upcoming')).toEqual(['gt due_date 2027-01-01']);
  });
});

describe('DebouncedInput', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('drops pending typing when a saved filter sets the search', () => {
    const onCommit = vi.fn();
    const { rerender } = render(<DebouncedInput aria-label="q" value="" resetKey={0} onCommit={onCommit} />);
    fireEvent.change(screen.getByLabelText('q'), { target: { value: 'typed' } });
    rerender(<DebouncedInput aria-label="q" value="" resetKey={1} onCommit={onCommit} />);
    act(() => { vi.advanceTimersByTime(500); });
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('q')).toHaveValue('');
  });
});
