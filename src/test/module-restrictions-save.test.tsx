import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const remove = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: async () => ({ data: [{ module: 'finance' }], error: null }) }),
      insert: async () => ({ error: { message: 'rejected' } }),
      delete: () => { remove(); return { eq: () => ({ in: async () => ({ error: null }) }) }; },
    }),
  },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { user_id: 'admin', company_id: 'c' }, roles: [] }) }));

import { useSetModuleRestrictions } from '@/hooks/api/useModuleAccess';

describe('saving module restrictions', () => {
  it('keeps the old blocks when adding the new ones fails', async () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useSetModuleRestrictions(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ userId: 'u', blockedModules: ['hr'] })).rejects.toBeTruthy();
    });
    expect(remove).not.toHaveBeenCalled();
  });
});
