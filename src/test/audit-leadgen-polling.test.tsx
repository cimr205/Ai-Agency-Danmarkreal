import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }) },
    functions: { invoke: api.fetch },
  },
}));

import { useLeadGenSession } from '@/hooks/api/useLeadGen';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function mockSession(session: Record<string, unknown>) {
  const payload = { data: { session, results: [] } };
  const respond = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', respond);
  api.fetch.mockReset().mockImplementation(async () => ({ data: payload, error: null }));
  return () => respond.mock.calls.length + api.fetch.mock.calls.length;
}

async function run(session: Record<string, unknown>) {
  vi.useFakeTimers();
  const calls = mockSession(session);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderHook(() => useLeadGenSession('s1'), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  const advance = async (ms: number) => {
    for (let t = 0; t < ms; t += 1000) await act(() => vi.advanceTimersByTimeAsync(1000));
  };
  return { calls, advance };
}

describe('lead-gen polling', () => {
  it('stops shortly after a search has just finished, although the data no longer changes', async () => {
    const { calls, advance } = await run({ id: 's1', status: 'done', completed_at: new Date().toISOString() });
    await advance(40_000);
    const settled = calls();
    await advance(60_000);
    expect(settled).toBeGreaterThan(1);
    expect(calls()).toBe(settled);
  });

  it('gives up on a search that stops reporting progress', async () => {
    const { calls, advance } = await run({ id: 's1', status: 'running' });
    await advance(11 * 60_000);
    const settled = calls();
    await advance(60_000);
    expect(calls()).toBe(settled);
  }, 30_000);
});
