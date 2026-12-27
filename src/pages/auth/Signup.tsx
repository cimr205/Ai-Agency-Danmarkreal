import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams, Link, Navigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { useAuth } from '@/hooks/useAuth';
import { isLocale, useI18n } from '@/lib/i18n';
import AuthLayout from '@/components/auth/AuthLayout';
import { useToast } from '@/hooks/use-toast';
import { signupSchema } from '@/lib/validations';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { describeAuthError } from '@/lib/authErrors';
import { describeValidationError } from '@/lib/validationErrors';
import { t3 } from '@/lib/inlineI18n';

const RESEND_WAIT_SECONDS = 60;

export default function SignupPage() {
  const { signup, resendConfirmation, loginWithGoogle, isAuthenticated, isLoading: authLoading } = useAuth();
  const params = useParams();
  const locale = isLocale(params.locale) ? params.locale : 'en';
  const { t } = useI18n();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  // Arriving from an invitation link (AcceptInvite stashes the invited
  // email here) — lock the field so the new account can't end up with a
  // different email than the invitation, which would otherwise leave the
  // user stuck on a disabled "accept" button with no clue why.
  const invitedEmail = searchParams.get('email');

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState(invitedEmail || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Set once the account must be confirmed by email. Stays on the page, since a
  // toast is easy to miss and the user has no other way forward.
  const [confirmEmail, setConfirmEmail] = useState('');
  const [resendWait, setResendWait] = useState(0);
  const confirmHeadingRef = useRef<HTMLHeadingElement>(null);
  const stuckTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(stuckTimerRef.current), []);

  // The form is gone, so move keyboard and screen reader users to the new step.
  useEffect(() => { if (confirmEmail) confirmHeadingRef.current?.focus(); }, [confirmEmail]);

  useEffect(() => {
    if (resendWait <= 0) return;
    const timer = setTimeout(() => setResendWait(s => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendWait]);

  // If email confirmation is disabled, signup returns a live session and
  // AuthContext flips isAuthenticated — redirect into the app. If it's
  // enabled, the user needs to confirm via email first (see needsEmailConfirmation below).
  if (!authLoading && isAuthenticated) {
    return <Navigate to={`/${locale}/app/dashboard`} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    const result = signupSchema.safeParse({ firstName, lastName, email, password, confirmPassword, acceptTerms });
    if (!result.success) {
      const fieldErrors: Record<string, string> = {};
      result.error.issues.forEach(err => {
        if (err.path[0]) fieldErrors[err.path[0] as string] = describeValidationError(err.message, t);
      });
      setErrors(fieldErrors);
      return;
    }

    setLoading(true);
    try {
      const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();
      const { needsEmailConfirmation } = await signup(email, password, fullName);
      if (needsEmailConfirmation) {
        setConfirmEmail(email);
        setResendWait(RESEND_WAIT_SECONDS);
        setPassword('');
        setConfirmPassword('');
        setLoading(false);
      } else {
        toast({ title: t('auth.accountCreated'), description: t('auth.welcomeAboard') });
        // Keep the button in its loading state — a session now exists, so
        // AuthContext is loading the profile before `isAuthenticated` flips
        // and the redirect above fires. Don't clear loading here.
        // Fallback: if that never resolves, don't leave the user stuck.
        clearTimeout(stuckTimerRef.current);
        stuckTimerRef.current = setTimeout(() => {
          setLoading(false);
          toast({ variant: 'destructive', title: t('auth.registerFailed'), description: t('auth.unknownError') });
        }, 10000);
      }
    } catch (err) {
      toast({ variant: 'destructive', title: t('auth.registerFailed'), description: describeAuthError(err, t) });
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setLoading(true);
    try {
      await resendConfirmation(confirmEmail);
      setResendWait(RESEND_WAIT_SECONDS);
      toast({ title: t3('Vi har bedt om en ny bekræftelsesmail', 'We requested a new confirmation email', 'Wir haben eine neue Bestätigungs-E-Mail angefordert') });
    } catch (err) {
      toast({ variant: 'destructive', title: t('auth.error'), description: describeAuthError(err, t) });
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setLoading(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      toast({ variant: 'destructive', title: t('auth.error'), description: describeAuthError(err, t) });
      setLoading(false);
    }
  };

  if (confirmEmail) {
    return (
      <AuthLayout>
        <div className="min-h-screen grid place-items-center px-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card/80 backdrop-blur p-8 space-y-4">
            <h1 ref={confirmHeadingRef} tabIndex={-1} className="text-2xl font-semibold focus:outline-none">{t('auth.checkEmail')}</h1>
            <p className="text-sm text-muted-foreground break-words">
              {t3('Åbn linket i bekræftelsesmailen til', 'Open the link in the confirmation email for', 'Öffne den Link in der Bestätigungs-E-Mail für')} <strong className="text-foreground">{confirmEmail}</strong>.{' '}
              {t3('Kig også i spam. Har du allerede en konto, skal du logge ind i stedet.', 'Check your spam folder too. If you already have an account, sign in instead.', 'Sieh auch im Spam-Ordner nach. Wenn du schon ein Konto hast, melde dich stattdessen an.')}
            </p>
            <Button className="w-full h-11" disabled={loading || resendWait > 0} onClick={handleResend}>
              {t3('Send mailen igen', 'Resend email', 'E-Mail erneut senden')}{resendWait > 0 ? ` (${resendWait})` : ''}
            </Button>
            {!invitedEmail && (
              <Button variant="outline" className="w-full h-11" disabled={loading} onClick={() => setConfirmEmail('')}>
                {t3('Brug en anden email', 'Use another email', 'Andere E-Mail verwenden')}
              </Button>
            )}
            <p className="text-center text-sm">
              <Link to={`/${locale}/auth/login`} className="text-primary hover:underline font-medium">{t('auth.signIn')}</Link>
            </p>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="min-h-screen grid place-items-center px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card/80 backdrop-blur p-8">
          <h1 className="text-2xl font-semibold">{t('auth.signupTitle')}</h1>
          <p className="text-sm text-muted-foreground mt-2">{t('auth.signupSubtitle')}</p>

          {/* Google SSO first */}
          <Button variant="outline" className="w-full gap-3 h-11 mt-6" disabled={loading} onClick={handleGoogle}>
            <svg className="h-5 w-5" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            {t('auth.signupWithGoogle')}
          </Button>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-border" /></div>
            <div className="relative flex justify-center text-xs uppercase"><span className="bg-card px-2 text-muted-foreground">{t('auth.orContinueWith')}</span></div>
          </div>

          <form className="space-y-4" onSubmit={handleSubmit} noValidate>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="first-name">{t('auth.firstName')}</Label>
              <Input id="first-name" autoComplete="given-name" placeholder={t('auth.firstName')} value={firstName} onChange={e => setFirstName(e.target.value)} required aria-invalid={!!errors.firstName} className="h-11" />
                {errors.firstName && <p className="text-xs text-destructive mt-1">{errors.firstName}</p>}
              </div>
              <div>
                <Label htmlFor="last-name">{t('auth.lastName')}</Label>
              <Input id="last-name" autoComplete="family-name" placeholder={t('auth.lastName')} value={lastName} onChange={e => setLastName(e.target.value)} required aria-invalid={!!errors.lastName} className="h-11" />
                {errors.lastName && <p className="text-xs text-destructive mt-1">{errors.lastName}</p>}
              </div>
            </div>
            <div>
              <Label htmlFor="email">{t('auth.email')}</Label>
              <Input id="email" autoComplete="email" placeholder={t('auth.email')} type="email" value={email} onChange={e => setEmail(e.target.value)} required readOnly={!!invitedEmail} aria-invalid={!!errors.email} className="h-11" />
              {invitedEmail && <p className="text-xs text-muted-foreground mt-1">{t('auth.invitedEmailLocked')}</p>}
              {errors.email && <p className="text-xs text-destructive mt-1">{errors.email}</p>}
            </div>
            <div>
              <Label htmlFor="password">{t('auth.password')}</Label>
              <PasswordInput id="password" autoComplete="new-password" placeholder={t('auth.password')} value={password} onChange={e => setPassword(e.target.value)} required minLength={8} aria-invalid={!!errors.password} className="h-11" />
              <PasswordStrength password={password} />
              {errors.password ? (
                <p className="text-xs text-destructive mt-1">{errors.password}</p>
              ) : (
                <p className="text-xs text-muted-foreground mt-1">{t('auth.passwordRequirements')}</p>
              )}
            </div>
            <div>
              <Label htmlFor="confirm-password">{t('auth.confirmPassword')}</Label>
              <PasswordInput id="confirm-password" autoComplete="new-password" placeholder={t('auth.confirmPassword')} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required minLength={8} aria-invalid={!!errors.confirmPassword} className="h-11" />
              {errors.confirmPassword && <p className="text-xs text-destructive mt-1">{errors.confirmPassword}</p>}
            </div>
            <div>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <Checkbox
                  checked={acceptTerms}
                  onCheckedChange={v => setAcceptTerms(v === true)}
                  aria-invalid={!!errors.acceptTerms}
                  className="mt-0.5"
                />
                <span className="text-xs text-muted-foreground leading-relaxed">
                  {t('auth.acceptTermsPrefix')}{' '}
                  <Link to={`/${locale}/terms`} target="_blank" className="text-primary hover:underline">{t('auth.termsOfService')}</Link>
                  {' '}{t('auth.and')}{' '}
                  <Link to={`/${locale}/privacy`} target="_blank" className="text-primary hover:underline">{t('auth.privacyPolicy')}</Link>
                </span>
              </label>
              {errors.acceptTerms && <p className="text-xs text-destructive mt-1">{errors.acceptTerms}</p>}
            </div>
            <Button type="submit" className="w-full h-11" disabled={loading}>
              {loading ? t('auth.creatingAccount') : t('auth.signupCta')}
            </Button>
          </form>

          <div className="mt-6 text-center text-sm text-muted-foreground">
            <p>
              {t('auth.haveAccount')}{' '}
              <Link to={`/${locale}/auth/login`} className="text-primary hover:underline font-medium">{t('auth.signIn')}</Link>
            </p>
          </div>
        </div>
      </div>
    </AuthLayout>
  );
}