import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const invoke = vi.fn();
vi.mock('@/lib/functions', () => ({ invokeFunction: (...a: unknown[]) => invoke(...a) }));

import { useSubscription } from '@/hooks/useSubscription';

describe('useSubscription', () => {
  it('shares one check-subscription call between consumers', async () => {
    invoke.mockResolvedValue({ subscribed: true, status: 'active', seat_limit: 3 });
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    const a = renderHook(() => useSubscription(), { wrapper });
    const b = renderHook(() => useSubscription(), { wrapper });
    await waitFor(() => expect(a.result.current.subscribed).toBe(true));
    await waitFor(() => expect(b.result.current.status).toBe('active'));
    expect(b.result.current.seatLimit).toBe(3);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
