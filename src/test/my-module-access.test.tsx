import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const answer = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => answer() }) }) },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { user_id: 'e' }, roles: [{ role: 'employee' }] }) }));

import { useMyModuleAccess } from '@/hooks/api/useModuleAccess';

const run = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useMyModuleAccess(), { wrapper }).result;
};

describe('module access for an employee', () => {
  it('is loading, not denied, until the answer arrives, then blocks only what is listed', async () => {
    let finish: (v: unknown) => void = () => {};
    answer.mockReturnValue(new Promise(r => { finish = r; }));
    const result = run();
    expect(result.current.isLoading).toBe(true);
    finish({ data: [{ module: 'finance' }], error: null });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect([...result.current.blocked]).toEqual(['finance']);
  });

  it('reports a failed lookup as an error and stays closed', async () => {
    answer.mockResolvedValue({ data: null, error: { message: 'down' } });
    const result = run();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.blocked.has('crm')).toBe(true);
  });
});
