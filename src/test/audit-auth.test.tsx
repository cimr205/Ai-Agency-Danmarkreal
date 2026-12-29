import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Session = { user: { id: string } } | null;
const state = vi.hoisted(() => ({
  emit: null as null | ((event: string, session: unknown) => unknown),
  profileFails: false,
  profileCalls: 0,
  rpc: vi.fn(),
}));

vi.mock('@/lib/sentry', () => ({ reportError: vi.fn(), setSentryUser: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: state.rpc,
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: (cb: (event: string, session: unknown) => unknown) => {
        state.emit = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
    from: (table: string) => ({
      select: () => ({
        eq: (_col: string, userId: string) => {
          if (table === 'user_roles') return Promise.resolve({ data: [] });
          return {
            single: () => {
              state.profileCalls += 1;
              return Promise.resolve(state.profileFails
                ? { data: null, error: new Error('offline') }
                : { data: { id: `p-${userId}`, user_id: userId }, error: null });
            },
          };
        },
      }),
    }),
  },
}));

import { AuthProvider, useAuth } from '@/contexts/AuthContext';

let current: ReturnType<typeof useAuth>;
function Probe() {
  current = useAuth();
  return null;
}

function setup() {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>);
  return client;
}

const session = (id: string): Session => ({ user: { id } });
const emit = async (event: string, s: Session) => {
  await act(async () => {
    state.emit!(event, s);
    await new Promise((r) => setTimeout(r, 5));
  });
};

beforeEach(() => {
  state.profileFails = false;
  state.profileCalls = 0;
  state.rpc.mockReset().mockResolvedValue({ data: null, error: null });
  localStorage.clear();
});

describe('AuthProvider', () => {
  it('retries the profile on the next auth event after a failed load', async () => {
    setup();
    state.profileFails = true;
    await emit('SIGNED_IN', session('a'));
    expect(current.user).toBeNull();
    state.profileFails = false;
    await emit('SIGNED_IN', session('a'));
    await waitFor(() => expect(current.user?.user_id).toBe('a'));
  });

  it('does not reload a profile that already loaded', async () => {
    setup();
    await emit('SIGNED_IN', session('a'));
    await emit('TOKEN_REFRESHED', session('a'));
    expect(state.profileCalls).toBe(1);
  });

  it('clears the query cache on SIGNED_OUT without logout() being called', async () => {
    const client = setup();
    await emit('SIGNED_IN', session('a'));
    client.setQueryData(['invoices'], ['secret']);
    await emit('SIGNED_OUT', null);
    expect(client.getQueryData(['invoices'])).toBeUndefined();
    expect(current.user).toBeNull();
  });

  it('clears the cache when a different user signs in, but not on the first sign-in', async () => {
    const client = setup();
    client.setQueryData(['public'], 1);
    await emit('SIGNED_IN', session('a'));
    expect(client.getQueryData(['public'])).toBe(1);
    client.setQueryData(['invoices'], ['of a']);
    await emit('SIGNED_IN', session('b'));
    expect(client.getQueryData(['invoices'])).toBeUndefined();
    await waitFor(() => expect(current.user?.user_id).toBe('b'));
  });

  it('never calls Supabase from inside the auth callback', async () => {
    setup();
    localStorage.setItem('pending_invite_token', 'token');
    let returned: unknown;
    await act(async () => {
      returned = state.emit!('SIGNED_IN', session('a'));
      expect(state.rpc).not.toHaveBeenCalled();
      await new Promise((r) => setTimeout(r, 5));
    });
    expect(returned).toBeUndefined();
    expect(state.rpc).toHaveBeenCalledWith('accept_invitation', { invite_token: 'token' });
  });
});
