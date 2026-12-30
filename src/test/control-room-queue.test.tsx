import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  user: { id: 'p1', user_id: 'u1', company_id: 'c1' } as { id: string; user_id: string; company_id: string } | null,
}));

vi.mock('@/lib/sentry', () => ({ reportError: vi.fn(), setSentryUser: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.user, profile: state.user }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: state.rpc } }));

import { toQueue, useControlRoomQueue, QUEUE_LIMIT } from '@/hooks/api/useControlRoomQueue';
import { ControlRoomQueuePanel } from '@/components/workspace/ControlRoomQueuePanel';
import { I18nProvider } from '@/lib/i18n';
import en from '@/messages/en.json';
import da from '@/messages/da.json';
import de from '@/messages/de.json';

const row = (kind: string, id: string, over: Record<string, unknown> = {}) => ({
  kind, source_id: id, action_id: null, title: `T ${id}`, created_at: '2026-12-20T10:00:00Z', severity: 'medium',
  amount: null, currency: null, href: 'workspace/operating-manager', total_count: 5, kind_count: 1, ...over,
});

const ROWS = [
  row('overdue_invoice', 'i1', { title: 'F-1001', severity: 'high', amount: 600, currency: 'DKK', href: 'finance/invoices', kind_count: 2 }),
  row('overdue_invoice', 'i2', { title: 'F-1002', amount: 50, currency: 'EUR', href: 'finance/invoices', kind_count: 2 }),
  row('sales_request', 'r1', { title: 'Send quote', action_id: 'a2', href: 'workspace/sales-engine' }),
  row('growth_approval', 'g1', { title: 'Publish page', href: 'growth-os/approvals' }),
  row('workflow_failure', 'w1', { title: 'send_email', severity: 'high', href: 'workspace/studio' }),
];

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><MemoryRouter><I18nProvider locale="en">{children}</I18nProvider></MemoryRouter></QueryClientProvider>
  );
  return render(<ControlRoomQueuePanel base="/en/app" />, { wrapper: Wrapper });
}

beforeEach(() => {
  state.rpc.mockReset();
  state.user = { id: 'p1', user_id: 'u1', company_id: 'c1' };
});

describe('toQueue', () => {
  it('groups by kind, keeps the server total and skips unknown kinds', () => {
    const q = toQueue([...ROWS, row('something_new', 'x1')]);
    expect(q.total).toBe(5);
    expect(q.items).toHaveLength(5);
    expect(q.counts).toEqual({ ai_action: 0, sales_request: 1, growth_approval: 1, overdue_invoice: 2, blocked_journey: 0, workflow_failure: 1 });
    expect(q.items[0]).toMatchObject({ amount: 600, currency: 'DKK', severity: 'high' });
  });

  it('takes per-kind counts from the server, not from the rows loaded', () => {
    // A page of 2 rows out of a queue with 130 AI actions and 70 overdue invoices.
    const q = toQueue([
      row('ai_action', 'a1', { total_count: 200, kind_count: 130 }),
      row('overdue_invoice', 'i1', { total_count: 200, kind_count: 70 }),
    ]);
    expect(q.counts.ai_action).toBe(130);
    expect(q.counts.overdue_invoice).toBe(70);
    expect(q.counts.sales_request).toBe(0);
  });

  it('is empty without rows', () => {
    expect(toQueue([]).total).toBe(0);
  });
});

describe('ControlRoomQueuePanel', () => {
  it('asks the RPC for one page and shows counts per kind with links', async () => {
    state.rpc.mockResolvedValue({ data: ROWS, error: null });
    setup();
    expect(await screen.findByText('5 open')).toBeInTheDocument();
    expect(state.rpc).toHaveBeenCalledWith('get_control_room_queue', { _limit: QUEUE_LIMIT, _offset: 0 });

    const invoices = screen.getByTestId('queue-count-overdue_invoice');
    expect(invoices).toHaveTextContent('Overdue invoices');
    expect(invoices).toHaveTextContent('2');
    expect(invoices).toHaveAttribute('href', '/en/app/finance/invoices');
    expect(screen.getByTestId('queue-count-growth_approval')).toHaveAttribute('href', '/en/app/growth-os/approvals');
    expect(screen.queryByTestId('queue-count-ai_action')).toBeNull();

    const invoiceRow = screen.getByText('Invoice F-1001 is overdue').closest('a');
    expect(invoiceRow).toHaveAttribute('href', '/en/app/finance/invoices');
    expect(invoiceRow).toHaveTextContent('600 kr.');
    expect(screen.getByText('Invoice F-1002 is overdue').closest('a')).toHaveTextContent('€50');
    expect(screen.getByText('Send quote').closest('a')).toHaveAttribute('href', '/en/app/workspace/sales-engine');
    const wf = screen.getByText('Workflow step failed: send_email').closest('a');
    expect(wf).toHaveAttribute('href', '/en/app/workspace/studio');
    expect(wf).toHaveTextContent('View only');
  });

  it('shows the empty state', async () => {
    state.rpc.mockResolvedValue({ data: [], error: null });
    setup();
    expect(await screen.findByText('Nothing is waiting for you right now.')).toBeInTheDocument();
  });

  it('shows an error with a retry that calls the RPC again', async () => {
    state.rpc.mockResolvedValueOnce({ data: null, error: { message: 'permission denied', code: '42501' } });
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('The inbox could not be loaded.');
    state.rpc.mockResolvedValueOnce({ data: ROWS, error: null });
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('5 open')).toBeInTheDocument();
    expect(state.rpc).toHaveBeenCalledTimes(2);
  });

  it('says when only part of the queue is shown, and counts the whole queue per kind', async () => {
    const many = Array.from({ length: 12 }, (_, i) => row('ai_action', `a${i}`, { total_count: 240, kind_count: 240 }));
    state.rpc.mockResolvedValue({ data: many, error: null });
    setup();
    expect(await screen.findByText('Showing the first 8 of 240.')).toBeInTheDocument();
    expect(screen.getByTestId('queue-count-ai_action')).toHaveTextContent('240');
  });

  it('links an AI action to that action in the Operating Manager', async () => {
    state.rpc.mockResolvedValue({ data: [row('ai_action', 'a7', { title: 'Send follow-up', action_id: 'a7', href: 'workspace/operating-manager?action=a7' })], error: null });
    setup();
    expect((await screen.findByText('Send follow-up')).closest('a')).toHaveAttribute('href', '/en/app/workspace/operating-manager?action=a7');
  });

  it('does not call the RPC without a workspace', async () => {
    state.user = { id: 'p1', user_id: 'u1', company_id: null as unknown as string };
    state.rpc.mockResolvedValue({ data: ROWS, error: null });
    setup();
    expect(await screen.findByText('Nothing is waiting for you right now.')).toBeInTheDocument();
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe('useControlRoomQueue query key', () => {
  it('includes user and company, so an account switch starts fresh', async () => {
    state.rpc.mockResolvedValue({ data: ROWS, error: null });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Probe = () => { useControlRoomQueue(); return null; };
    render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
    await waitFor(() => expect(client.getQueryData(['control-room-queue', 'u1', 'c1'])).toBeTruthy());
  });
});

describe('controlRoomQueue translations', () => {
  const keys = (o: Record<string, unknown>, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]));
  it('has the same keys in en, da and de', () => {
    const base = keys(en.controlRoomQueue).sort();
    expect(keys(da.controlRoomQueue).sort()).toEqual(base);
    expect(keys(de.controlRoomQueue).sort()).toEqual(base);
  });
});
