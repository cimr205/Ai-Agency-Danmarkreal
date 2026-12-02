import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, KeyRound, Loader2, MessageSquare, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useCancelPhoneVerificationRequest,
  useCreatePhoneVerificationRequest,
  usePhoneVerificationStatus,
  useRedeemVerificationCode,
  useResendVerificationCode,
  useRevokePhoneNumberVerification,
} from '@/hooks/api/usePhoneVerification';
import { useI18n } from '@/lib/i18n';
import {
  VERIFICATION_STEPS,
  fill,
  formatPhoneForDisplay,
  getVerificationStep,
  lastDigits,
  normalizeVerificationNumber,
  phoneVerificationErrorKey,
} from '@/lib/phoneVerification';
import { cn } from '@/lib/utils';

interface PhoneNumberVerificationProps {
  deviceId: string;
}

const STEP_LABEL_KEYS = {
  paired: 'phoneVerification.steps.paired',
  sms: 'phoneVerification.steps.sms',
  code: 'phoneVerification.steps.code',
  verified: 'phoneVerification.steps.verified',
} as const;

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function formatRemaining(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Seller-side number verification: Telefon parret → SMS sendt → Indtast kode
 * → Nummer verificeret. The SMS comes automatically from AI Agency Danmark's
 * Flexii number; nobody has to answer a phone.
 */
export function PhoneNumberVerification({ deviceId }: PhoneNumberVerificationProps) {
  const { t } = useI18n();
  const status = usePhoneVerificationStatus(deviceId);
  const createRequest = useCreatePhoneVerificationRequest();
  const resend = useResendVerificationCode();
  const cancelRequest = useCancelPhoneVerificationRequest();
  const redeem = useRedeemVerificationCode();
  const revoke = useRevokePhoneNumberVerification();

  const [phoneInput, setPhoneInput] = useState('');
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const state = status.data;
  const open = state?.open_request ?? null;
  const verified = state?.verified ?? null;
  const step = getVerificationStep(state);
  const now = useNow(Boolean(open));
  const normalized = normalizeVerificationNumber(phoneInput);

  const showError = (err: unknown) => setError(t(`phoneVerification.errors.${phoneVerificationErrorKey(err)}`));

  if (status.isLoading) {
    return <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />{t('phoneVerification.loading')}</div>;
  }
  if (status.error || !state) {
    return <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{t('phoneVerification.errors.load')}</p>;
  }

  const stepper = (
    <ol className="grid grid-cols-4 gap-1" aria-label={t('phoneVerification.stepsLabel')}>
      {VERIFICATION_STEPS.map((item, index) => {
        const currentIndex = VERIFICATION_STEPS.indexOf(step);
        const done = index < currentIndex || step === 'verified';
        const current = item === step;
        return (
          <li key={item} aria-current={current ? 'step' : undefined} className="flex flex-col items-center gap-1 text-center">
            {done ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Circle className={cn('h-4 w-4', current ? 'text-primary' : 'text-muted-foreground/40')} />}
            <span className={cn('text-[11px] leading-tight', current ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{t(STEP_LABEL_KEYS[item])}</span>
          </li>
        );
      })}
    </ol>
  );

  const errorBox = error ? <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null;

  if (!state.configured) {
    return (
      <Card className="space-y-3 border-amber-500/30 bg-amber-500/5 p-4">
        {stepper}
        <div className="flex items-start gap-2 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" /><div><p className="font-semibold">{t('phoneVerification.notConfiguredTitle')}</p><p className="text-muted-foreground">{t('phoneVerification.notConfiguredDescription')}</p></div></div>
      </Card>
    );
  }

  if (!state.can_place_calls) {
    return <Card className="p-4 text-sm text-muted-foreground">{t('phoneVerification.errors.calling_not_permitted')}</Card>;
  }

  // ── Verified ─────────────────────────────────────────────────────────────
  if (verified && !open && !editing) {
    return (
      <Card className="space-y-4 border-emerald-500/30 bg-emerald-500/5 p-4">
        {stepper}
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{t('phoneVerification.verifiedTitle')}</p><Badge className="bg-emerald-600 font-mono text-white hover:bg-emerald-600">{formatPhoneForDisplay(verified.phone_e164)}</Badge></div>
            <p className="text-sm text-muted-foreground">{t('phoneVerification.verifiedMeaning')}</p>
            <p className="text-xs text-muted-foreground">{fill(t('phoneVerification.dualSimHint'), { digits: lastDigits(verified.phone_e164) })}</p>
          </div>
        </div>
        {errorBox}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => { setEditing(true); setPhoneInput(''); setError(null); }}>{t('phoneVerification.changeNumber')}</Button>
          <Button variant="ghost" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(verified.id, { onError: showError })}>
            {revoke.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}{t('phoneVerification.removeVerification')}
          </Button>
        </div>
      </Card>
    );
  }

  // ── Open request: SMS on its way, enter code ─────────────────────────────
  if (open) {
    const codeRemaining = open.code_expires_at ? new Date(open.code_expires_at).getTime() - now : 0;
    const resendIn = open.resend_available_at ? new Date(open.resend_available_at).getTime() - now : 0;
    const restart = async (prefill: boolean) => {
      setError(null);
      try {
        await cancelRequest.mutateAsync(open.id);
        setEditing(prefill);
        setPhoneInput(prefill ? formatPhoneForDisplay(open.phone_e164) : '');
      } catch (err) {
        showError(err);
      }
    };
    const handleRedeem = async () => {
      if (code.length !== 6 || redeem.isPending) return;
      setError(null);
      try {
        const result = await redeem.mutateAsync({ requestId: open.id, code });
        setCode('');
        if (result.result === 'verified') {
          setEditing(false);
        } else if (result.result === 'invalid') {
          setError(fill(t('phoneVerification.errors.wrongCode'), { count: result.attempts_left }));
        } else {
          setError(t(`phoneVerification.errors.redeem_${result.result}`));
        }
      } catch (err) {
        showError(err);
      }
    };
    const smsKey = open.sms_status === 'sent' ? 'sent' : open.sms_status === 'failed' ? 'failed' : 'sending';

    return (
      <Card className="space-y-4 border-primary/30 bg-primary/5 p-4">
        {stepper}
        <div className="flex items-start gap-3 rounded-xl border bg-background p-4">
          <MessageSquare className={cn('mt-0.5 h-5 w-5 shrink-0', smsKey === 'failed' ? 'text-destructive' : 'text-primary', smsKey === 'sending' && 'animate-pulse')} />
          <div className="min-w-0">
            <p className="text-sm font-semibold">{fill(t(`phoneVerification.sms.${smsKey}`), { phone: formatPhoneForDisplay(open.phone_e164) })}</p>
            <p className="text-xs text-muted-foreground">{fill(t('phoneVerification.sms.from'), { label: state.line_label, line: formatPhoneForDisplay(state.verification_line) })}</p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-start gap-2 text-sm"><KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><p>{t('phoneVerification.enterCodeDescription')}</p></div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <Label htmlFor="phone-verification-code">{t('phoneVerification.steps.code')}</Label>
              <Input id="phone-verification-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} onKeyDown={(event) => { if (event.key === 'Enter') void handleRedeem(); }} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="font-mono text-xl tracking-[0.3em]" />
            </div>
            <Button disabled={code.length !== 6 || redeem.isPending} onClick={handleRedeem} className="gap-2">{redeem.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}{t('phoneVerification.confirmCode')}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{fill(t('phoneVerification.codeExpiresIn'), { time: formatRemaining(codeRemaining), count: open.attempts_left })}</p>
        </div>
        {errorBox}
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <Button variant="outline" size="sm" disabled={resend.isPending || resendIn > 0 || open.codes_left <= 0} onClick={() => { setError(null); resend.mutate(open.id, { onError: showError }); }}>
            {resend.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
            {resendIn > 0 ? fill(t('phoneVerification.resendIn'), { time: formatRemaining(resendIn) }) : t('phoneVerification.resend')}
          </Button>
          <Button variant="outline" size="sm" disabled={cancelRequest.isPending} onClick={() => restart(true)}>{t('phoneVerification.fixNumber')}</Button>
          <Button variant="ghost" size="sm" disabled={cancelRequest.isPending} onClick={() => restart(false)}>{t('phoneVerification.cancel')}</Button>
        </div>
      </Card>
    );
  }

  // ── Start (or restart after expiry) ──────────────────────────────────────
  const last = state.last_request;
  const endedNotice = last && (last.status === 'expired' || last.status === 'failed')
    ? t(`phoneVerification.ended.${last.status === 'failed' && last.end_reason === 'too_many_attempts' ? 'locked' : last.status}`)
    : null;

  const handleStart = async () => {
    if (!normalized) {
      setError(t('phoneVerification.errors.invalid_phone_number'));
      return;
    }
    setError(null);
    try {
      await createRequest.mutateAsync({ deviceId, phoneNumber: normalized });
      setEditing(false);
    } catch (err) {
      showError(err);
    }
  };

  return (
    <Card className="space-y-4 border-primary/30 bg-primary/5 p-4">
      {stepper}
      <div>
        <p className="font-semibold">{t('phoneVerification.startTitle')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('phoneVerification.startDescription')}</p>
      </div>
      {endedNotice ? <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm"><RotateCcw className="mt-0.5 h-4 w-4 shrink-0" />{endedNotice}</p> : null}
      {!state.gateway_online ? <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />{t('phoneVerification.errors.sms_gateway_offline')}</p> : null}
      <div className="space-y-2">
        <Label htmlFor="phone-verification-number">{t('phoneVerification.numberLabel')}</Label>
        <Input id="phone-verification-number" type="tel" inputMode="tel" autoComplete="tel" placeholder="+45 12 34 56 78" value={phoneInput} onChange={(event) => { setPhoneInput(event.target.value); setError(null); }} aria-invalid={Boolean(phoneInput) && !normalized} />
        {phoneInput && normalized ? <p className="text-xs text-muted-foreground">{fill(t('phoneVerification.willVerify'), { phone: formatPhoneForDisplay(normalized) })}</p> : null}
      </div>
      <ul className="space-y-1 text-xs text-muted-foreground">
        <li>• {t('phoneVerification.usage.purpose')}</li>
        <li>• {t('phoneVerification.usage.ownSubscription')}</li>
        <li>• {fill(t('phoneVerification.usage.sms'), { label: state.line_label })}</li>
      </ul>
      {errorBox}
      <div className="flex flex-wrap gap-2">
        <Button className="gap-2" disabled={!normalized || createRequest.isPending || !state.gateway_online} onClick={handleStart}>
          {createRequest.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}{t('phoneVerification.startAction')}
        </Button>
        {editing && verified ? <Button variant="ghost" onClick={() => { setEditing(false); setError(null); }}>{t('phoneVerification.keepCurrent')}</Button> : null}
      </div>
    </Card>
  );
}
