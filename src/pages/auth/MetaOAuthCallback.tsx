import { useCallback, useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, AlertCircle } from "lucide-react";
import { invokeFunction } from "@/lib/functions";
import { explainError } from '@/lib/errors';
import { toast } from "@/hooks/use-toast";
import { useI18n } from "@/lib/i18n";

/**
 * Handles the Meta OAuth redirect at /auth/meta/callback
 * Extracts the code, calls the edge function, then redirects back to Meta Ads page.
 */
export default function MetaOAuthCallbackPage() {
  const navigate = useNavigate();
  const { t, locale } = useI18n();
  const back = `/${locale}/app/marketing/meta-ads`;
  const [error, setError] = useState<string | null>(null);

  const exchangeCode = useCallback(async (code: string, state: string) => {
    try {
      const data = await invokeFunction<{ error?: string; detail?: string; ad_accounts_count?: number; accounts_failed?: boolean; pages_error?: boolean; pages_failed?: number; pages_taken?: number }>("meta-oauth-callback", {
        body: { code, state },
      });

      if (data?.error) throw new Error(data.detail || data.error);

      const problems = [
        data.accounts_failed && t('metaOAuth.accountsFailed'),
        (data.pages_error || !!data.pages_failed) && t('metaOAuth.pagesFailed'),
        !!data.pages_taken && t('metaOAuth.pagesTaken'),
      ].filter(Boolean);
      toast({
        title: t('metaOAuth.connected'),
        description: [t('metaOAuth.adAccountsFound').replace('{count}', String(data.ad_accounts_count)), ...problems].join(' '),
        variant: problems.length ? "destructive" : "default",
      });
      // Fetch the figures right away; the screen shows the result or the problem.
      if (data.ad_accounts_count) void invokeFunction("meta-sync", { body: {} }).catch(() => undefined);
      navigate(back, { replace: true });
    } catch (err) {
      setError(explainError(err).message);
    }
  }, [navigate, back, t]);

  // The code and state work once.
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    const errorParam = params.get("error");
    const errorDesc = params.get("error_description");

    if (errorParam) {
      // Meta's description is English; the usual case is that the person cancelled.
      setError(errorParam === "access_denied" ? t('metaOAuth.cancelled') : errorDesc || errorParam);
      return;
    }

    if (!code || !state) {
      setError(t('metaOAuth.missingAuthCode'));
      return;
    }

    void exchangeCode(code, state);
  }, [exchangeCode, t]);

  if (error) {
    return (
      <div className="min-h-screen grid place-items-center bg-background px-4">
        <div className="text-center space-y-4 max-w-md">
          <AlertCircle className="h-10 w-10 text-destructive mx-auto" />
          <h2 className="text-lg font-semibold text-foreground">{t('metaOAuth.connectionFailed')}</h2>
          <p className="text-sm text-muted-foreground">{error}</p>
          <button
            onClick={() => navigate(back, { replace: true })}
            className="text-sm text-primary underline"
          >
            {t('metaOAuth.backToMetaAds')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen grid place-items-center bg-background px-4">
      <div className="text-center space-y-3">
        <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto" />
        <p className="text-sm text-muted-foreground">{t('metaOAuth.connecting')}</p>
      </div>
    </div>
  );
}
