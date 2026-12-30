import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Session = { user: { id: string } } | null;
let emit: (event: string, session: Session) => void;
const getSession = vi.fn();
const signOut = vi.fn();
const profile = vi.fn();
const rpc = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: () => getSession(),
      signOut: () => signOut(),
      onAuthStateChange: (cb: typeof emit) => { emit = cb; return { data: { subscription: { unsubscribe: () => {} } } }; },
    },
    from: (table: string) => ({
      select: () => ({
        eq: (_: string, id: string) =>
          table === 'profiles' ? { single: () => profile(id) } : Promise.resolve({ data: [], error: null }),
      }),
    }),
    rpc: (...args: unknown[]) => rpc(...args),
  },
}));
vi.mock('@/lib/sentry', () => ({ reportError: vi.fn(), setSentryUser: vi.fn() }));

import { AuthProvider, useAuth } from '@/contexts/AuthContext';

const row = (id: string) => ({ data: { id, user_id: id, email: `${id}@example.test` }, error: null });
let api: ReturnType<typeof useAuth>;
function Probe() {
  api = useAuth();
  return <p>{api.user?.email ?? 'nobody'}</p>;
}
function setup() {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>);
  return client;
}

describe('session isolation', () => {
  beforeEach(() => {
    getSession.mockResolvedValue({ data: { session: { user: { id: 'a', email: 'a@example.test' } } } });
    signOut.mockReset();
    profile.mockReset();
    profile.mockImplementation(async (id: string) => row(id));
    rpc.mockReset();
    localStorage.clear();
  });

  it('empties the cache when the session ends in another tab', async () => {
    const client = setup();
    await screen.findByText('a@example.test');
    client.setQueryData(['deals'], ['company A']);
    await act(async () => emit('SIGNED_OUT', null));
    expect(client.getQueryData(['deals'])).toBeUndefined();
    expect(screen.getByText('nobody')).toBeInTheDocument();
  });

  it('empties the cache when another person takes over', async () => {
    const client = setup();
    await screen.findByText('a@example.test');
    client.setQueryData(['deals'], ['company A']);
    await act(async () => emit('SIGNED_IN', { user: { id: 'b' } }));
    expect(client.getQueryData(['deals'])).toBeUndefined();
    await screen.findByText('b@example.test');
  });

  it('ignores a late profile answer for the previous person', async () => {
    let finishA: (v: unknown) => void = () => {};
    profile.mockImplementation((id: string) => id === 'a' ? new Promise(r => { finishA = r; }) : Promise.resolve(row(id)));
    setup();
    await waitFor(() => expect(profile).toHaveBeenCalledWith('a'));
    await act(async () => emit('SIGNED_IN', { user: { id: 'b' } }));
    await screen.findByText('b@example.test');
    await act(async () => finishA(row('a')));
    expect(screen.getByText('b@example.test')).toBeInTheDocument();
  });

  it('does not report a failed sign-out as signed out', async () => {
    signOut.mockResolvedValue({ error: { message: 'offline' } });
    const client = setup();
    await screen.findByText('a@example.test');
    client.setQueryData(['deals'], ['company A']);
    await expect(api.logout()).rejects.toThrow('offline');
    expect(screen.getByText('a@example.test')).toBeInTheDocument();
    expect(client.getQueryData(['deals'])).toEqual(['company A']);
  });

  it('retries a failed profile request', async () => {
    profile.mockResolvedValueOnce({ data: null, error: { code: '', message: 'network' } });
    setup();
    await screen.findByText('a@example.test');
  });

  it('does not restore a signed-out person when a profile refresh answers late', async () => {
    setup();
    await screen.findByText('a@example.test');
    let finish: (v: unknown) => void = () => {};
    profile.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    let refresh: Promise<void> = Promise.resolve();
    await act(async () => { refresh = api.refreshProfile(); });
    await act(async () => emit('SIGNED_OUT', null));
    await act(async () => { finish(row('a')); await refresh; });
    expect(screen.getByText('nobody')).toBeInTheDocument();
    expect(api.isAuthenticated).toBe(false);
  });

  it('leaves a company code for the account that signed up with it', async () => {
    localStorage.setItem('pending_company_code', 'ABC');
    localStorage.setItem('pending_company_email', 'someone-else@example.test');
    setup();
    await act(async () => { emit('INITIAL_SESSION', { user: { id: 'a', email: 'a@example.test' } as never }); await new Promise(r => setTimeout(r, 10)); });
    expect(rpc).not.toHaveBeenCalled();
    expect(localStorage.getItem('pending_company_code')).toBe('ABC');
  });

  it('drops a company code that has no owner', async () => {
    localStorage.setItem('pending_company_code', 'ABC');
    setup();
    await act(async () => { emit('INITIAL_SESSION', { user: { id: 'a', email: 'a@example.test' } as never }); await new Promise(r => setTimeout(r, 10)); });
    expect(rpc).not.toHaveBeenCalled();
    expect(localStorage.getItem('pending_company_code')).toBeNull();
  });

  it('reads the profile only after a pending join has finished', async () => {
    localStorage.setItem('pending_company_code', 'ABC');
    localStorage.setItem('pending_company_email', 'a@example.test');
    let finishJoin: (v: unknown) => void = () => {};
    rpc.mockImplementation(() => new Promise(r => { finishJoin = r; }));
    setup();
    await act(async () => { emit('INITIAL_SESSION', { user: { id: 'a', email: 'a@example.test' } as never }); await new Promise(r => setTimeout(r, 10)); });
    expect(profile).not.toHaveBeenCalled();
    await act(async () => finishJoin({ error: null }));
    await screen.findByText('a@example.test');
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
