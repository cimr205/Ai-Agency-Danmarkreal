/**
 * Protected Route with auth + onboarding + subscription gate
 * - No session → /login
 * - Session but no company → /onboarding
 * - Company disabled → blocked screen
 * - Company has no active subscription → /subscription paywall
 */

import { ReactNode, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { takePostLoginRedirect } from '@/lib/postLoginRedirect';
import { useAuth } from '@/contexts/AuthContext';
import { isLocale } from '@/lib/i18n';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertTriangle } from 'lucide-react';
import { ErrorState } from '@/components/shared/ErrorState';
import { t3, tx } from '@/lib/inlineI18n';
import { hasSubscriptionAccess } from '@/lib/subscriptionAccess';

const GATE_REUSE_MS = 5 * 60 * 1000;

interface ProtectedRouteProps {
  children: ReactNode;
}

interface CompanyGateState {
  disabled: boolean;
  subscriptionStatus: string | null;
  trialEndsAt: string | null;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const location = useLocation();
  const params = useParams();
  const locale = isLocale(params.locale) ? params.locale : 'en';
  const [gate, setGate] = useState<CompanyGateState | null>(null);
  // The check failed and nothing is known yet. Not the same as "no access".
  const [gateFailed, setGateFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const gateCompanyIdRef = useRef<string | null | undefined>(undefined);
  // When the gate was last read for the current company. Page changes reuse a
  // recent passing gate instead of re-querying companies on every click.
  const gateFetchedAtRef = useRef(0);
  const gateRef = useRef(gate);
  gateRef.current = gate;
  const navigate = useNavigate();
  // A Google sign-in can come back to any page (e.g. the dashboard, when
  // Supabase falls back to its Site URL). Finish it once on the page the user
  // originally asked for.
  const [initialResume] = useState(() => takePostLoginRedirect(''));
  const resumeRef = useRef(initialResume);
  useEffect(() => {
    if (!isAuthenticated || !resumeRef.current) return;
    const target = resumeRef.current;
    resumeRef.current = '';
    if (target !== `${location.pathname}${location.search}${location.hash}`) navigate(target, { replace: true });
  }, [isAuthenticated, location, navigate]);

  // Reset the gate the instant the company_id we last fetched for no longer
  // matches the current user. Without this, a stale gate computed for the
  // *previous* company_id (e.g. `null` while auth was still loading) can be
  // read on the very next render — before the effect below has a chance to
  // re-fetch — and incorrectly bounce a paying company to the paywall.
  if (gateCompanyIdRef.current !== (user?.company_id ?? null) && gate !== null) {
    setGate(null);
  }

  useEffect(() => {
    const sameCompany = gateCompanyIdRef.current === (user?.company_id ?? null);
    gateCompanyIdRef.current = user?.company_id ?? null;

    // A passing gate stays valid across page changes for a while. A failing
    // one (paywall, disabled) is re-read on every navigation so access shows
    // up right after payment or an access code.
    const current = gateRef.current;
    if (
      sameCompany && current && user?.company_id &&
      !current.disabled && hasSubscriptionAccess(current.subscriptionStatus, current.trialEndsAt) &&
      Date.now() - gateFetchedAtRef.current < GATE_REUSE_MS
    ) {
      return;
    }

    setGateFailed(false);
    if (!user?.company_id) {
      setGate({ disabled: false, subscriptionStatus: null, trialEndsAt: null });
      return;
    }

    let cancelled = false;

    const fetchGate = async (attempt: number): Promise<void> => {
      const { data, error } = await supabase
        .from('companies')
        .select('disabled, subscription_status, trial_ends_at')
        .eq('id', user.company_id)
        .single();

      if (cancelled) return;

      // A transient error (e.g. the Supabase client's session hasn't finished
      // attaching yet right after a hard page reload) must never be read as
      // "no subscription" — that would incorrectly strand a paying company on
      // the paywall. Retry a few times before giving up.
      if (error || !data) {
        if (attempt < 3) {
          setTimeout(() => fetchGate(attempt + 1), 400 * (attempt + 1));
          return;
        }
        // Out of retries — keep whatever gate we already had (if any) rather
        // than overwriting a known-good state with a failure.
        if (!gateRef.current) setGateFailed(true);
        return;
      }

      gateFetchedAtRef.current = Date.now();
      setGate({
        disabled: data.disabled ?? false,
        subscriptionStatus: data.subscription_status ?? null,
        trialEndsAt: data.trial_ends_at ?? null,
      });
    };

    fetchGate(0);
    return () => { cancelled = true; };
  }, [user?.company_id, location.pathname, retry]);

  if (!isLoading && isAuthenticated && gate === null && gateFailed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <ErrorState
          title={t3("Vi kunne ikke kontrollere din adgang. Dit abonnement er ikke ændret. Tjek forbindelsen, og prøv igen.", "We could not check your access. Your subscription has not changed. Check your connection and try again.", "Dein Zugang konnte nicht geprüft werden. Dein Abonnement wurde nicht geändert. Prüfe die Verbindung und versuche es erneut.")}
          onRetry={() => { setGateFailed(false); setRetry(n => n + 1); }}
        />
      </div>
    );
  }

  if (isLoading || gate === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to={`/${locale}/auth/login`} state={{ from: location }} replace />;
  }

  if (gate.disabled) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <Card className="w-full max-w-md text-center">
          <CardHeader>
            <div className="mx-auto rounded-full bg-destructive/10 p-4 w-fit mb-3">
              <AlertTriangle className="h-8 w-8 text-destructive" />
            </div>
            <CardTitle>{tx("Adgang deaktiveret", "Access deactivated")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground">
              {tx("Din virksomheds adgang til systemet er blevet deaktiveret af administratoren. Kontakt support for mere information.", "Your company's access to the system has been deactivated by the administrator. Contact support for more information.")}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Onboarding gate
  if (user && !user.company_id) {
    if (!location.pathname.includes('/onboarding')) {
      return <Navigate to={`/${locale}/app/onboarding`} replace />;
    }
    return <>{children}</>;
  }

  // Subscription gate — applies to everything except the subscription, onboarding, and admin pages
  const path = location.pathname;
  const isExempt =
    path.includes('/subscription') ||
    path.includes('/onboarding') ||
    path.includes('/admin');

  if (!hasSubscriptionAccess(gate.subscriptionStatus, gate.trialEndsAt) && !isExempt) {
    return <Navigate to={`/${locale}/app/subscription`} replace />;
  }

  return <>{children}</>;
}
