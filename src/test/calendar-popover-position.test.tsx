import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { EventPopover } from '@/components/calendar/EventPopover';
import { revealOffset } from '@/components/calendar/geometry';
import type { CalendarItem } from '@/components/calendar/model';

// PR #90: on a Sunday, "New event" on a phone or tablet anchored the popover to
// a column scrolled out of view, so its Close button could not be reached.
afterEach(cleanup);

const item: CalendarItem = {
  id: 'draft', title: '', start: new Date(2026, 11, 27, 13), end: new Date(2026, 11, 27, 14), color: 'lilac',
  source: 'events', kind: 'appointment', category: null, attendeeIds: [], allDay: false, editable: true,
};
const noop = () => {};

function place(x: number, y: number) {
  render(
    <EventPopover item={item} anchor={{ left: x, right: x + 96, top: y, bottom: y + 38 } as DOMRect} members={[]} memberMap={new Map()} dateLabel="" timeLabel=""
      t={k => k} onClose={noop} onTitleCommit={noop} onKindChange={noop} onAttendeesChange={noop} />,
  );
  const { left, top } = screen.getByRole('dialog').style;
  return { left: parseFloat(left), top: parseFloat(top) };
}

describe('event popover position', () => {
  it.each([[5000, 5000], [-5000, -5000], [window.innerWidth - 50, 100]])('stays on screen for an anchor at %i, %i', (x, y) => {
    const { left, top } = place(x, y);
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + 232).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top).toBeLessThanOrEqual(window.innerHeight - 8);
  });

  it('sits to the right of an event that has room', () => {
    expect(place(100, 100)).toEqual({ left: 204, top: 100 });
  });
});

describe('revealOffset', () => {
  it.each([
    ['visible', 10, 20, 0, 100, 0],
    ['past the end', 150, 200, 0, 100, 100],
    ['before the start', -40, 10, 0, 100, -40],
    ['larger than the view', 30, 300, 0, 100, 30],
  ])('%s', (_name, start, end, from, to, expected) => {
    expect(revealOffset(start, end, from, to)).toBe(expected);
  });
});
