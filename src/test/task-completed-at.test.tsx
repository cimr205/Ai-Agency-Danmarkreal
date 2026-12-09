import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      update: (payload: unknown) => {
        h.update(payload);
        return { eq: () => ({ select: () => ({ single: async () => ({ data: { id: 't1' }, error: null }) }) }) };
      },
    }),
  },
}));

import { useUpdateTask } from '@/hooks/api/useTasks';

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

beforeEach(() => h.update.mockClear());

describe('useUpdateTask keeps completed_at in step with status (QA RC-020)', () => {
  it('sets completed_at when a task is completed', async () => {
    const { result } = renderHook(() => useUpdateTask(), { wrapper });
    await act(() => result.current.mutateAsync({ id: 't1', data: { status: 'completed' } }));
    const payload = h.update.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.status).toBe('completed');
    expect(typeof payload.completed_at).toBe('string');
  });

  it('clears completed_at when a task is reopened', async () => {
    const { result } = renderHook(() => useUpdateTask(), { wrapper });
    await act(() => result.current.mutateAsync({ id: 't1', data: { status: 'in_progress' } }));
    expect(h.update.mock.calls[0][0]).toEqual({ status: 'in_progress', completed_at: null });
  });

  it('leaves other updates alone', async () => {
    const { result } = renderHook(() => useUpdateTask(), { wrapper });
    await act(() => result.current.mutateAsync({ id: 't1', data: { archived: true } }));
    expect(h.update.mock.calls[0][0]).toEqual({ archived: true });
  });
});
