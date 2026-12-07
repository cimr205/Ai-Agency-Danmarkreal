import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { addDays, startOfWeek } from 'date-fns';
import { enUS } from 'date-fns/locale';
import { TimeGrid, ALL_DAY_LIMIT } from '@/components/calendar/TimeGrid';
import { fromTask } from '@/components/calendar/model';

// QA run 8 (2026-12-07), RC-024: the week view's all-day lane showed only the
// first three date-only items per day and dropped the rest without a trace,
// so a fourth task due that day was invisible on the calendar.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
afterEach(cleanup);

const today = new Date(2026, 11, 7);
const due = '2026-12-07';
const tasks = Array.from({ length: 5 }, (_, i) => fromTask({ id: String(i), title: `Task ${i + 1}`, due_date: due })!);
const week = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(today, { weekStartsOn: 1 }), i));

function grid(days: Date[], onDayClick = vi.fn()) {
  render(
    <TimeGrid
      days={days}
      colWidth={120}
      items={tasks}
      members={new Map()}
      locale={enUS}
      hourLabel={h => String(h)}
      timeRange={() => ''}
      onSlotClick={() => {}}
      onEventClick={() => {}}
      onDayClick={onDayClick}
    />,
  );
  return onDayClick;
}

describe('calendar all-day lane', () => {
  it('week view caps a day and links to the rest instead of hiding them', () => {
    const onDayClick = grid(week);
    for (let i = 1; i <= ALL_DAY_LIMIT; i++) expect(screen.getByText(`Task ${i}`)).toBeTruthy();
    expect(screen.queryByText('Task 4')).toBeNull();
    const more = screen.getByRole('button', { name: /Show 2 more on December 7/ });
    expect(more.textContent).toBe('+2');
    fireEvent.click(more);
    expect(onDayClick).toHaveBeenCalledWith(week[0]);
  });

  it('day view lists every date-only item', () => {
    grid([today]);
    for (let i = 1; i <= 5; i++) expect(screen.getByText(`Task ${i}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /more on/ })).toBeNull();
  });
});
