import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { tx } from '@/lib/inlineI18n';
import { supabase } from '@/integrations/supabase/client';
import { reportError, setSentryUser } from '@/lib/sentry';

export interface UserProfile {
  id: string;
  user_id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  company_id: string | null;
  onboarding_completed: boolean;
}

interface AuthContextType {
  user: UserProfile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  roles: { role: string; can_grant_permissions: boolean }[];
  isAdmin: boolean;
  isSystemAdmin: boolean;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, fullName: string) => Promise<{ needsEmailConfirmation: boolean }>;
  resendConfirmation: (email: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<{ role: string; can_grant_permissions: boolean }[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const mountedRef = useRef(true);
  const initializedRef = useRef(false);
  // onAuthStateChange fires an INITIAL_SESSION event on subscribe *and* the
  // getSession() call below resolves separately for the same session — both
  // used to call loadUser (and its profiles + user_roles queries) for the
  // same user, tripling those requests on every fresh load.
  const lastLoadedUserIdRef = useRef<string | null>(null);
  // Whose session is current. Late responses for anyone else are dropped, and a
  // change of person empties the query cache (also when it happens in another tab).
  const activeUserIdRef = useRef<string | null>(null);
  // One join/accept run at a time; the profile is read only after it.
  const redeemingRef = useRef<{ userId: string; run: Promise<boolean> } | null>(null);

  const fetchProfile = async (userId: string): Promise<UserProfile | null> => {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, user_id, email, full_name, avatar_url, company_id, onboarding_completed')
      .eq('user_id', userId)
      .single();
    // PGRST116 = no profile row. Anything else is a failed request, not "no profile".
    if (error && error.code !== 'PGRST116') throw error;
    return (data as UserProfile | null) ?? null;
  };

  const fetchRoles = async (userId: string) => {
    const { data, error } = await supabase
      .from('user_roles')
      .select('role, can_grant_permissions')
      .eq('user_id', userId);
    if (error) throw error;
    return data ?? [];
  };

  const setActiveUser = (userId: string | null) => {
    const previous = activeUserIdRef.current;
    if (previous === userId) return;
    activeUserIdRef.current = userId;
    if (!previous) return;
    queryClient.clear();
    lastLoadedUserIdRef.current = null;
    setUser(null);
    setRoles([]);
    setIsLoading(!!userId);
  };

  // Join/accept that was started before signing in. A coded database error is
  // final; an error without a code (network) keeps the value for the next try.
  const redeem = async (key: string, run: (value: string) => PromiseLike<{ error: { code?: string; message: string } | null }>, alsoClear?: string) => {
    const value = localStorage.getItem(key);
    if (!value) return false;
    let error: { code?: string; message: string } | null = null;
    try {
      ({ error } = await run(value));
    } catch (e) {
      error = { message: String(e) };
    }
    if (error) {
      reportError(error, { module: 'auth', action: key });
      toast.error(tx('Vi kunne ikke tilslutte dig virksomheden. Bed om en ny invitation eller kode.', 'We could not add you to the company. Ask for a new invitation or code.'));
      if (!error.code) return false;
    }
    localStorage.removeItem(key);
    if (alsoClear) localStorage.removeItem(alsoClear);
    return !error;
  };

  // A company code belongs to the account that signed up with it. Another account
  // on the same browser leaves it alone. (Invitations are checked by the database.)
  const redeemPending = (userId: string, email: string | undefined) => {
    if (redeemingRef.current?.userId === userId) return redeemingRef.current.run;
    // A code with no owner was stored by an older version: whose it was is unknown.
    if (localStorage.getItem('pending_company_code') && !localStorage.getItem('pending_company_email')) {
      localStorage.removeItem('pending_company_code');
      localStorage.removeItem('pending_company_id');
      toast.error(tx('Indtast virksomhedskoden igen for at blive tilsluttet.', 'Enter the company code again to join.'));
    }
    const owner = localStorage.getItem('pending_company_email');
    const mine = !!owner && owner === email?.toLowerCase();
    const run = (async () => {
      const joined = mine && await redeem('pending_company_code', (code) => supabase.rpc('join_company_by_code', { _code: code }), 'pending_company_id');
      if (mine && !localStorage.getItem('pending_company_code')) localStorage.removeItem('pending_company_email');
      const accepted = await redeem('pending_invite_token', (token) => supabase.rpc('accept_invitation', { invite_token: token }));
      return joined || accepted;
    })().finally(() => { if (redeemingRef.current?.run === run) redeemingRef.current = null; });
    redeemingRef.current = { userId, run };
    return run;
  };

  const loadUser = async (userId: string, email: string | undefined, force = false) => {
    if (!force && lastLoadedUserIdRef.current === userId) return;
    lastLoadedUserIdRef.current = userId;
    const isCurrent = () => mountedRef.current && activeUserIdRef.current === userId;
    try {
      await redeemPending(userId, email);
      if (!isCurrent()) return;
      const load = () => Promise.all([fetchProfile(userId), fetchRoles(userId)]);
      const [profile, userRoles] = await load().catch(load);
      if (isCurrent()) {
        setUser(profile);
        setRoles(userRoles);
        // Only a successful load counts, so the next auth event retries a failed one.
        lastLoadedUserIdRef.current = profile ? userId : null;
      }
    } catch (e) {
      // Allow the next auth event to try again.
      if (lastLoadedUserIdRef.current === userId) lastLoadedUserIdRef.current = null;
      reportError(e, { module: 'auth', action: 'load_user_profile' });
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  const refreshProfile = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const profile = await fetchProfile(session.user.id);
    const current = activeUserIdRef.current;
    // Signed out or switched while we waited: the answer is for someone else.
    if (mountedRef.current && profile && current === session.user.id) setUser(profile);
  };

  // Monitoring only: tag error reports with opaque user/company ids.
  useEffect(() => {
    setSentryUser(user);
  }, [user]);

  useEffect(() => {
    mountedRef.current = true;

    // Safety timeout — never stay loading forever
    const safetyTimer = setTimeout(() => {
      if (mountedRef.current && isLoading) {
        setIsLoading(false);
      }
    }, 8000);

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        setActiveUser(session.user.id);
        // Use setTimeout to avoid potential Supabase deadlock inside the auth callback
        setTimeout(async () => {
          const userId = session.user.id;
          if (!mountedRef.current || activeUserIdRef.current !== userId) return;
          const alreadyLoaded = lastLoadedUserIdRef.current === userId;
          if (!alreadyLoaded) await loadUser(userId, session.user.email);
          else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
            if (await redeemPending(userId, session.user.email)) await loadUser(userId, session.user.email, true);
          }
        }, 0);
      } else if (event === 'SIGNED_OUT') {
        setActiveUser(null);
        lastLoadedUserIdRef.current = null;
        if (mountedRef.current) {
          setUser(null);
          setRoles([]);
          setIsLoading(false);
        }
      }
    });

    // Initial session check
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (initializedRef.current) return;
      initializedRef.current = true;

      if (session?.user) {
        setActiveUser(session.user.id);
        await loadUser(session.user.id, session.user.email);
      } else {
        if (mountedRef.current) setIsLoading(false);
      }
    });

    return () => {
      mountedRef.current = false;
      clearTimeout(safetyTimer);
      subscription.unsubscribe();
    };
  }, []);

  const isSystemAdmin = roles.some(r => r.role === 'system_admin');
  const isAdmin = isSystemAdmin || roles.some(r => r.role === 'company_admin');

  const login = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
  };

  const signup = async (email: string, password: string, fullName: string) => {
    const pathParts = window.location.pathname.split('/');
    const locale = pathParts[1] && ['en', 'da', 'de'].includes(pathParts[1]) ? pathParts[1] : 'en';
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName },
        emailRedirectTo: `${window.location.origin}/${locale}/auth/callback`,
      },
    });
    if (error) throw new Error(error.message);
    return { needsEmailConfirmation: !data.session };
  };

  const resendConfirmation = async (email: string) => {
    const locale = window.location.pathname.split('/')[1];
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: `${window.location.origin}/${['en', 'da', 'de'].includes(locale) ? locale : 'en'}/auth/callback` },
    });
    if (error) throw new Error(error.message);
  };

  const loginWithGoogle = async () => {
    const pathParts = window.location.pathname.split('/');
    const locale = pathParts[1] && ['en', 'da', 'de'].includes(pathParts[1]) ? pathParts[1] : 'en';
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/${locale}/auth/callback`,
      },
    });
    if (error) throw new Error(error.message);
  };

  const logout = async () => {
    const { error } = await supabase.auth.signOut();
    // The session is still there: say so instead of pretending to be signed out.
    if (error) throw new Error(error.message);
    activeUserIdRef.current = null;
    lastLoadedUserIdRef.current = null;
    setUser(null);
    setRoles([]);
    // Without this, a different user signing in on the same tab within the
    // cache's staleTime window would see the previous user's company data
    // served straight from memory, with no network request and no RLS check.
    queryClient.clear();
  };

  return (
    <AuthContext.Provider value={{
      user,
      isLoading,
      isAuthenticated: !!user,
      roles,
      isAdmin,
      isSystemAdmin,
      login,
      signup,
      resendConfirmation,
      loginWithGoogle,
      logout,
      refreshProfile,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
