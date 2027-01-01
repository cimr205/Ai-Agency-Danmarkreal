import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Loader2 } from 'lucide-react';
import { invokeFunction } from '@/lib/functions';
import { explainError } from '@/lib/errors';
import { useI18n } from '@/lib/i18n';

/** TikTok's redirect address: /auth/tiktok/callback */
export default function TikTokOAuthCallbackPage() {
  const navigate = useNavigate();
  const { t, locale } = useI18n();
  const [error, setError] = useState<string | null>(null);
  // The code and state work once.
  const sent = useRef(false);
  const back = `/${locale}/app/marketing/social`;

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (params.get('error') || !code || !state) {
      setError(params.get('error') === 'access_denied' ? t('tiktok.cancelled') : params.get('error_description') || params.get('error') || t('tiktok.missingCode'));
      return;
    }
    invokeFunction('tiktok', { body: { action: 'callback', code, state } })
      .then(() => navigate(back, { replace: true }))
      .catch((e) => setError(explainError(e).message));
  }, [navigate, t, back]);

  return (
    <div className="min-h-screen grid place-items-center bg-background px-4">
      {error ? (
        <div className="max-w-md space-y-4 text-center">
          <AlertCircle className="mx-auto h-10 w-10 text-destructive" />
          <p className="text-sm text-muted-foreground">{error}</p>
          <button type="button" className="text-sm text-primary underline" onClick={() => navigate(back, { replace: true })}>{t('tiktok.back')}</button>
        </div>
      ) : (
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      )}
    </div>
  );
}
