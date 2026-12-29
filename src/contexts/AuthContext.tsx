import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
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
  const loadingUserIdRef = useRef<string | null>(null);
  // Who the auth client says is signed in; the cache belongs to this user.
  const sessionUserIdRef = useRef<string | null>(null);

  const fetchProfile = async (userId: string): Promise<UserProfile | null> => {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, user_id, email, full_name, avatar_url, company_id, onboarding_completed')
      .eq('user_id', userId)
      .single();
    if (error || !data) return null;
    return data as UserProfile;
  };

  const fetchRoles = async (userId: string) => {
    const { data } = await supabase
      .from('user_roles')
      .select('role, can_grant_permissions')
      .eq('user_id', userId);
    return data ?? [];
  };

  const loadUser = async (userId: string, force = false) => {
    if (!force && (lastLoadedUserIdRef.current === userId || loadingUserIdRef.current === userId)) return;
    loadingUserIdRef.current = userId;
    try {
      const [profile, userRoles] = await Promise.all([
        fetchProfile(userId),
        fetchRoles(userId),
      ]);
      // A response for someone who has since signed out or been replaced.
      if (mountedRef.current && sessionUserIdRef.current === userId) {
        setUser(profile);
        setRoles(userRoles);
        // Only a successful load counts, so the next auth event retries a failed one.
        lastLoadedUserIdRef.current = profile ? userId : null;
      }
    } catch (e) {
      // Ensure we still clear loading on error
      reportError(e, { module: 'auth', action: 'load_user_profile' });
    } finally {
      if (loadingUserIdRef.current === userId) loadingUserIdRef.current = null;
      if (mountedRef.current) setIsLoading(false);
    }
  };

  /** Call for every session seen: drops the previous user's data and cache. */
  const switchUser = (userId: string | null) => {
    const previous = sessionUserIdRef.current;
    if (previous === userId) return;
    sessionUserIdRef.current = userId;
    lastLoadedUserIdRef.current = null;
    if (!previous) return;
    // Query keys are not scoped by user, so the next one must start empty.
    queryClient.clear();
    setUser(null);
    setRoles([]);
    setIsLoading(!!userId);
  };

  const refreshProfile = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const profile = await fetchProfile(session.user.id);
    if (mountedRef.current && profile) setUser(profile);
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

    // Handle pending company code logic. Returns whether there was anything
    // to apply; concurrent callers share one run.
    let pending: Promise<boolean> | null = null;
    const applyPendingCode = async () => {
      const pendingCode = localStorage.getItem('pending_company_code');
      const pendingInviteToken = localStorage.getItem('pending_invite_token');
      if (pendingCode) {
        try {
          await supabase.rpc('join_company_by_code', { _code: pendingCode });
        } catch (e) { /* best effort — invalid/expired code, ignore */ }
        localStorage.removeItem('pending_company_code');
        localStorage.removeItem('pending_company_id');
      }

      if (pendingInviteToken) {
        try {
          await supabase.rpc('accept_invitation', { invite_token: pendingInviteToken });
        } catch (e) { /* best effort — invalid/expired token, ignore */ }
        localStorage.removeItem('pending_invite_token');
      }
      return !!(pendingCode || pendingInviteToken);
    };
    const handlePendingCode = () =>
      (pending ??= applyPendingCode().finally(() => { pending = null; }));

    // The callback runs inside the Supabase client's auth lock: awaiting a
    // Supabase call in it deadlocks, so that work is deferred.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        switchUser(session.user.id);
        setTimeout(async () => {
          const applied = (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')
            ? await handlePendingCode()
            : false;
          // Joining a company changes the profile, so reload it then.
          if (mountedRef.current) await loadUser(session.user.id, applied);
        }, 0);
      } else if (event === 'SIGNED_OUT') {
        switchUser(null);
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
        switchUser(session.user.id);
        const applied = await handlePendingCode();
        await loadUser(session.user.id, applied);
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
    await supabase.auth.signOut();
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
