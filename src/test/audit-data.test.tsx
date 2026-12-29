import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import type { ReactNode } from 'react';

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  channels: [] as string[],
  api: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock('@/lib/sentry', () => ({ reportError: vi.fn(), setSentryUser: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ profile: { company_id: 'c', user_id: 'me' } }) }));
vi.mock('@/integrations/supabase/client', () => {
  // Behaves like PostgREST: never more than 1000 rows per request.
  const builder = () => {
    let range: [number, number] = [0, 999];
    const q: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown) =>
        resolve({ data: db.rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)), error: null }),
      range: (from: number, to: number) => { range = [from, to]; return q; },
    };
    for (const m of ['select', 'order', 'eq', 'or', 'limit']) q[m] = () => q;
    return q;
  };
  const channel = () => {
    const c = { on: () => c, subscribe: () => c };
    return c;
  };
  return {
    supabase: {
      from: builder,
      channel: (name: string) => { db.channels.push(name); return channel(); },
      removeChannel: () => {},
      functions: { invoke: db.invoke },
      auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }) },
    },
  };
});

import { usePipelineSummary, useDeals } from '@/hooks/api/useDeals';
import { useInvoices, usePayments } from '@/hooks/api/useFinance';
import { useMessages, applyMessageChange, type InboxMessage } from '@/hooks/api/useInbox';
import { useSendEmail } from '@/hooks/api/useEmail';
import { createAppQueryClient } from '@/lib/appQueryClient';
import { useVisibleSelection } from '@/hooks/useVisibleSelection';
import { openCheckout } from '@/lib/openCheckout';
import { isInvoicePastDue } from '@/lib/invoiceStatus';
import { daysPastDue } from '@/lib/priorities/finance';

const wrapper = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => { db.rows = []; db.channels = []; db.invoke.mockReset(); });
afterEach(() => vi.restoreAllMocks());

describe('totals past the 1000-row cap', () => {
  beforeEach(() => { db.rows = Array.from({ length: 2500 }, (_, i) => ({ id: `${i}`, stage: 'won', value: 2, amount: 2 })); });

  it('sums every deal in the pipeline', async () => {
    const { result } = renderHook(() => usePipelineSummary(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data?.won).toEqual({ count: 2500, value: 5000 }));
  });

  it.each([['deals', useDeals], ['invoices', useInvoices], ['payments', usePayments]])('returns every row of %s', async (_name, hook) => {
    const { result } = renderHook(() => hook(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data).toHaveLength(2500));
  });
});

describe('realtime', () => {
  it('gives every subscription its own channel name', () => {
    renderHook(() => { useMessages(); useMessages(); }, { wrapper: wrapper() });
    expect(db.channels).toHaveLength(2);
    expect(new Set(db.channels).size).toBe(2);
  });

  it('applies message events to the list without refetching', () => {
    const msg = (id: string, at: string, extra: Partial<InboxMessage> = {}) =>
      ({ id, created_at: at, sender_id: 'me', receiver_id: 'you', read: false, ...extra }) as InboxMessage;
    const list = [msg('1', '2026-01-01')];
    const added = applyMessageChange(list, { eventType: 'INSERT', new: msg('2', '2026-01-02'), old: {} }, 'me');
    expect(added.map((m) => m.id)).toEqual(['2', '1']);
    expect(applyMessageChange(added, { eventType: 'UPDATE', new: msg('1', '2026-01-01', { read: true }), old: {} }, 'me')[1].read).toBe(true);
    expect(applyMessageChange(added, { eventType: 'DELETE', new: {}, old: { id: '2' } }, 'me')).toHaveLength(1);
    expect(applyMessageChange(list, { eventType: 'INSERT', new: msg('3', '2026-01-03', { sender_id: 'x' }), old: {} }, 'me')).toBe(list);
  });

  it('publishes the subscribed tenant tables, idempotently', () => {
    const sql = readFileSync('supabase/migrations/20261230030001_realtime_publication.sql', 'utf8');
    for (const table of ['messages', 'workspace_events', 'autopilot_actions', 'voice_calls', 'voice_call_events']) {
      expect(sql).toContain(`'${table}'`);
    }
    expect(sql).not.toContain("'user_sessions'");
    expect(sql).toContain('pg_publication_tables');
  });
});

describe('dashboard summary', () => {
  it('is invalidated by any successful mutation', async () => {
    const client = createAppQueryClient();
    client.setQueryData(['dashboard-summary'], {});
    const { result } = renderHook(() => useMutation({ mutationFn: async () => 1 }), { wrapper: wrapper(client) });
    await act(() => result.current.mutateAsync());
    expect(client.getQueryState(['dashboard-summary'])?.isInvalidated).toBe(true);
  });
});

describe('sending mail', () => {
  const failWith = async (body: object) => {
    const { FunctionsHttpError } = await import('@supabase/supabase-js');
    db.invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(new Response(JSON.stringify(body), { status: 500 })) });
    return renderHook(() => useSendEmail(), { wrapper: wrapper() }).result;
  };

  it('counts a mail Gmail accepted as sent even when saving the copy failed', async () => {
    const result = await failWith({ error: 'Email sent but continuity persistence failed', message_id: 'm1' });
    await expect(result.current.mutateAsync({ to: 'a@b.dk', subject: 's', message: 'm' })).resolves.toMatchObject({ message_id: 'm1' });
  });

  it('still fails when nothing was sent', async () => {
    const result = await failWith({ error: 'Failed to send email' });
    await expect(result.current.mutateAsync({ to: 'a@b.dk', subject: 's', message: 'm' })).rejects.toThrow('Failed to send email');
  });
});

describe('selection', () => {
  it('drops rows that a filter hides', () => {
    const { result, rerender } = renderHook(({ ids }) => useVisibleSelection(ids), { initialProps: { ids: ['a', 'b'] } });
    act(() => result.current[1](new Set(['a', 'b'])));
    rerender({ ids: ['b'] });
    expect([...result.current[0]]).toEqual(['b']);
    rerender({ ids: ['a', 'b'] });
    expect([...result.current[0]]).toEqual(['b']);
  });
});

describe('openCheckout', () => {
  it('opens the tab during the click and navigates it afterwards', async () => {
    const tab = { opener: window as unknown, location: { href: '' }, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    let resolve!: (url: string) => void;
    const done = openCheckout(() => new Promise<string>((r) => { resolve = r; }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(tab.opener).toBeNull();
    resolve('https://pay.example');
    await done;
    expect(tab.location.href).toBe('https://pay.example');
  });

  it('closes the blank tab when no link can be made', async () => {
    const tab = { opener: null, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    await expect(openCheckout(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(tab.close).toHaveBeenCalled();
  });
});

describe('overdue uses the Danish calendar', () => {
  const inv = { status: 'sent', due_date: '2026-03-10' };
  it('is not overdue on the due day', () => {
    const now = new Date('2026-03-10T12:00:00Z');
    expect(isInvoicePastDue(inv, now)).toBe(false);
    expect(daysPastDue(inv, now)).toBe(0);
  });
  it('is overdue from Danish midnight, while UTC is still on the due day', () => {
    const now = new Date('2026-03-10T23:30:00Z');
    expect(isInvoicePastDue(inv, now)).toBe(true);
    expect(daysPastDue(inv, now)).toBe(1);
  });
});
