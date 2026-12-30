/** Operating Manager ?action=<id>: a Control Room link opens exactly that action. */
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperatingAction } from '@/hooks/api/useOperatingManager';

const h = vi.hoisted(() => ({
  actions: [] as unknown[],
  byId: vi.fn(),
  from: vi.fn(),
  realById: null as null | ((id: string | null) => unknown),
}));

vi.mock('@/lib/sentry', () => ({ reportError: vi.fn(), setSentryUser: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ profile: { company_id: 'c1' } }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: h.from } }));
vi.mock('@/hooks/api/useOperatingManager', async (orig) => {
  const real = await orig<typeof import('@/hooks/api/useOperatingManager')>();
  h.realById = real.useOperatingActionById;
  return {
    ...real,
    useOperatingBrief: () => ({
      data: { signals: [], actions: h.actions, integrations: [], stats: { critical: 0, today: 0, opportunities: 0, awaitingApproval: 0 }, model: null, generatedAt: '2026-12-30T10:00:00Z' },
      isLoading: false, isError: false, isFetching: false, refetch: vi.fn(),
    }),
    useOperatingCommand: () => ({ isPending: false, mutateAsync: vi.fn() }),
    useOperatingAction: () => ({ isPending: false, mutate: vi.fn(), variables: undefined }),
    useOperatingActionById: (id: string | null) => h.byId(id),
  };
});

import { OperatingManagerPanel } from '@/components/workspace/OperatingManagerPanel';
import type { useOperatingActionById } from '@/hooks/api/useOperatingManager';

const action = (id: string, headline: string, status = 'awaiting_approval'): OperatingAction => ({
  id, action_type: 'tasks.create', headline, status, rationale: null, risk_level: 'low', connector: 'internal',
  preview: null, execution_payload: { title: headline }, result: null, failure_reason: null, attempt_count: 0,
  created_at: '2026-12-01T10:00:00Z', executed_at: null,
});

function show(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/:locale/app/workspace/operating-manager" element={<OperatingManagerPanel />} /></Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  h.actions = [action('a1', 'Recent one'), action('a2', 'Recent two')];
  h.byId.mockReset();
  h.byId.mockReturnValue({ data: undefined, isLoading: false });
  h.from.mockReset();
});

describe('OperatingManagerPanel ?action=', () => {
  it('without the parameter it opens on Today and loads nothing extra', () => {
    show('/en/app/workspace/operating-manager');
    expect(screen.queryByTestId('focused-action')).toBeNull();
    expect(h.byId).toHaveBeenLastCalledWith(null);
  });

  it('an action in the brief is shown first under Approve, not twice', () => {
    show('/en/app/workspace/operating-manager?action=a2');
    const focused = screen.getByTestId('focused-action');
    expect(focused).toHaveTextContent('Recent two');
    expect(screen.getAllByRole('heading', { name: 'Recent two' })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Recent one' })).toBeInTheDocument();
    expect(h.byId).toHaveBeenLastCalledWith(null);
  });

  it('an older action outside the latest 60 is loaded by id and can be decided', () => {
    h.byId.mockImplementation((id: string | null) => ({ data: id === 'old' ? action('old', 'Old but waiting') : undefined, isLoading: false }));
    show('/en/app/workspace/operating-manager?action=old');
    expect(h.byId).toHaveBeenLastCalledWith('old');
    const focused = screen.getByTestId('focused-action');
    expect(focused).toHaveTextContent('Old but waiting');
    expect(within(focused).getByText('Approve and run')).toBeInTheDocument();
  });

  it('a decided action is shown without decision buttons', () => {
    h.byId.mockReturnValue({ data: action('old', 'Already done', 'completed'), isLoading: false });
    show('/en/app/workspace/operating-manager?action=old');
    expect(screen.getByTestId('focused-action')).toHaveTextContent('It has already been decided.');
    expect(within(screen.getByTestId('focused-action')).queryByText('Approve and run')).toBeNull();
  });

  it('an unknown or foreign id says so', () => {
    h.byId.mockReturnValue({ data: null, isLoading: false });
    show('/en/app/workspace/operating-manager?action=nope');
    expect(screen.getByTestId('focused-action-missing')).toHaveTextContent('The action no longer exists');
  });
});

describe('useOperatingActionById', () => {
  it('reads that one row through RLS and returns null for a missing id', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const eq = vi.fn(() => ({ maybeSingle }));
    const select = vi.fn(() => ({ eq }));
    h.from.mockReturnValue({ select });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    let result: ReturnType<typeof useOperatingActionById> | undefined;
    const realById = h.realById as typeof useOperatingActionById;
    const Probe = () => { result = realById('x1'); return null; };
    render(<Probe />, { wrapper });
    await waitFor(() => expect(result?.isSuccess).toBe(true));
    expect(h.from).toHaveBeenCalledWith('autopilot_actions');
    expect(eq).toHaveBeenCalledWith('id', 'x1');
    expect(result?.data).toBeNull();
  });
});
