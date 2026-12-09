// Regression tests for the bugs found in the 2026-12-01 end-to-end test.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createEvent = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/api/useCalendar', () => ({
  useMyCalendar: () => ({ data: [] }),
  useCompanyMembers: () => ({ data: [] }),
  useCreateCalendarEvent: () => ({ mutate: createEvent }),
  useUpdateCalendarEvent: () => ({ mutate: vi.fn() }),
  useEventCustomerName: (id?: string) => ({ data: id ? 'Nordlys ApS' : undefined }),
}));
vi.mock('@/hooks/api/useTasks', () => ({ useTasks: () => ({ data: [] }) }));
vi.mock('@/hooks/api/useIntegrations', () => ({
  useModuleAvailability: () => ({ data: undefined }),
  useExternalCalendarEvents: () => ({ data: undefined }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ profile: { user_id: 'u1', company_id: 'c1' } }) }));

import CalendarPage from '@/pages/app/work/CalendarPage';
import { formatEmployeeId, isEmployeeIdTaken } from '@/hooks/api/useEmployees';
import { lastContactAt } from '@/lib/clientIntelligence';
import { streamChat } from '@/lib/streamChat';

const CUSTOMER = '939979b4-80fb-4ad5-aa22-70b79d29144f';

describe('employee numbers', () => {
  it('formats short numbers', () => {
    expect(formatEmployeeId(1)).toBe('EMP-001');
    expect(formatEmployeeId(1234)).toBe('EMP-1234');
  });

  it('only treats a taken employee number as retryable', () => {
    const taken = (name: string) => ({ code: '23505', message: `duplicate key value violates unique constraint "${name}"` });
    expect(isEmployeeIdTaken(taken('employee_profiles_employee_id_key'))).toBe(true);
    expect(isEmployeeIdTaken(taken('employee_profiles_company_employee_id_key'))).toBe(true);
    expect(isEmployeeIdTaken(taken('employee_profiles_user_id_key'))).toBe(false);
    expect(isEmployeeIdTaken({ code: '42501', message: 'employee_id' })).toBe(false);
  });
});

describe('lastContactAt', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const none = { customerId: CUSTOMER, emails: [], activities: [], meetings: [] };
  const meeting = {
    end_time: '2026-11-30T10:00:00Z', event_type: 'appointment' as string | null,
    related_type: 'customer' as string | null, related_id: CUSTOMER as string | null,
  };

  it('does not count notes, tasks or stage changes as contact', () => {
    const activities = ['note', 'task', 'status_change', 'deal_stage_change', 'invoice_sent']
      .map(type => ({ type, created_at: '2026-12-01T10:00:00Z' }));
    expect(lastContactAt({ ...none, activities }, now)).toBeUndefined();
  });

  it('uses the latest real contact', () => {
    expect(lastContactAt({
      ...none,
      emails: [{ received_at: '2026-11-20T10:00:00Z' }],
      activities: [{ type: 'call', created_at: '2026-11-25T10:00:00Z' }],
      meetings: [meeting],
    }, now)).toBe('2026-11-30T10:00:00Z');
  });

  it('ignores future, unrelated and non-meeting events', () => {
    expect(lastContactAt({
      ...none,
      meetings: [
        { ...meeting, end_time: '2026-12-05T10:00:00Z' },
        { ...meeting, related_type: null, related_id: null },
        { ...meeting, related_id: 'someone-else' },
        { ...meeting, event_type: 'reminder' },
      ],
    }, now)).toBeUndefined();
  });
});

describe('AI errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([429, 503])('never shows the provider message (HTTP %i)', async status => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: 'AI-fejl / AI error: Rate limit exceeded: free-models-per-day. Add 10 credits' }), { status })));
    const call = streamChat({ messages: [], onDelta: () => {}, onDone: () => {} });
    await expect(call).rejects.toThrow(/AI/);
    await expect(call).rejects.not.toThrow(/credits|free-models/);
  });

  it('keeps our own message when the company has used its monthly limit', async () => {
    const error = 'Månedlig AI-grænse nået for jeres virksomhed.';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error }), { status: 500 })));
    await expect(streamChat({ messages: [], onDelta: () => {}, onDone: () => {} })).rejects.toThrow(error);
  });

  it('the backend hides quota, credit and key errors too', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'supabase/functions/_shared/aiConnection.ts'), 'utf-8');
    expect(src).toMatch(/status === 429 \|\| status === 401 \|\| status === 402 \|\| status === 403/);
  });

  it('the UI does not call the AI self-hosted', () => {
    for (const f of ['settings/AIConnectionPage.tsx', 'marketing/VoiceAgentPage.tsx']) {
      const src = readFileSync(path.resolve(process.cwd(), 'src/pages/app', f), 'utf-8');
      expect(src).not.toMatch(/ollama|selv-hoste|self-hosted|selbst gehostet/i);
    }
  });
});

describe('calendar ?create=true', () => {
  let search = '';
  const Location = () => { search = useLocation().search; return null; };
  const open = (query: string) => render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/da/app/work/calendar${query}`]}>
        <Location />
        <Routes><Route path="/:locale/app/work/calendar" element={<CalendarPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  beforeEach(() => {
    createEvent.mockClear();
    // jsdom has no DOMRect or layout: report a real width so the grid counts as ready.
    vi.stubGlobal('ResizeObserver', class {
      constructor(private cb: (e: unknown[]) => void) {}
      observe() { this.cb([{ contentRect: { width: 1000 } }]); }
      unobserve() {}
      disconnect() {}
    });
    vi.stubGlobal('DOMRect', class {
      constructor(public left = 0, public top = 0, public width = 0, public height = 0) {}
      get right() { return this.left + this.width; }
    });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('opens a draft for the client and saves the link', async () => {
    open(`?create=true&customer=${CUSTOMER}`);
    await screen.findByRole('dialog');
    expect(screen.getByText('Nordlys ApS')).toBeTruthy();
    await waitFor(() => expect(search).toBe(''));
    expect(createEvent).not.toHaveBeenCalled();

    const title = screen.getByRole('dialog').querySelector('input')!;
    fireEvent.change(title, { target: { value: 'Opstart' } });
    fireEvent.blur(title);
    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(createEvent.mock.calls[0][0]).toMatchObject({ title: 'Opstart', related_type: 'customer', related_id: CUSTOMER });
  });

  it('saves nothing when the draft is closed without a title', async () => {
    open(`?create=true&customer=${CUSTOMER}`);
    await screen.findByRole('dialog');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(createEvent).not.toHaveBeenCalled();
  });

  it('stays closed without the parameter', () => {
    open('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
