import { describe, it, expect, vi, beforeEach } from 'vitest';

const getSession = vi.fn();
const maybeSingle = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: { getSession: () => getSession() },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => maybeSingle() }) }) }),
  },
}));

import { getMyCompanyId, getSessionUserId, resetSessionContextCache } from '@/lib/sessionContext';

const session = (id: string | null) => ({ data: { session: id ? { user: { id } } : null } });

describe('sessionContext', () => {
  beforeEach(() => { getSession.mockReset(); maybeSingle.mockReset(); resetSessionContextCache(); });

  it('reads the user id from the local session', async () => {
    getSession.mockResolvedValue(session('u1'));
    expect(await getSessionUserId()).toBe('u1');
    getSession.mockResolvedValue(session(null));
    expect(await getSessionUserId()).toBeNull();
  });

  it('looks the company up once per user and reuses it', async () => {
    getSession.mockResolvedValue(session('u1'));
    maybeSingle.mockResolvedValue({ data: { company_id: 'c1' } });
    expect(await getMyCompanyId()).toBe('c1');
    expect(await getMyCompanyId()).toBe('c1');
    expect(maybeSingle).toHaveBeenCalledTimes(1);

    getSession.mockResolvedValue(session('u2'));
    maybeSingle.mockResolvedValue({ data: { company_id: 'c2' } });
    expect(await getMyCompanyId()).toBe('c2');
    expect(maybeSingle).toHaveBeenCalledTimes(2);
  });

  it('does not cache a missing company (onboarding)', async () => {
    getSession.mockResolvedValue(session('u1'));
    maybeSingle.mockResolvedValue({ data: { company_id: null } });
    expect(await getMyCompanyId()).toBeNull();
    maybeSingle.mockResolvedValue({ data: { company_id: 'c1' } });
    expect(await getMyCompanyId()).toBe('c1');
  });
});
