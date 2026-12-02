import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, KeyRound, Loader2, Phone, PhoneCall, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useCancelPhoneVerificationRequest,
  useCreatePhoneVerificationRequest,
  useCreateVerificationCall,
  usePhoneVerificationStatus,
  useRedeemVerificationCode,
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
  deviceOnline: boolean;
}

const STEP_LABEL_KEYS = {
  paired: 'phoneVerification.steps.paired',
  call: 'phoneVerification.steps.call',
  callback: 'phoneVerification.steps.callback',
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

export function PhoneNumberVerification({ deviceId, deviceOnline }: PhoneNumberVerificationProps) {
  const { t } = useI18n();
  const status = usePhoneVerificationStatus(deviceId);
  const createRequest = useCreatePhoneVerificationRequest();
  const cancelRequest = useCancelPhoneVerificationRequest();
  const verificationCall = useCreateVerificationCall();
  const redeem = useRedeemVerificationCode();
  const revoke = useRevokePhoneNumberVerification();

  const [phoneInput, setPhoneInput] = useState('');
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const callClickRef = useRef<string | null>(null);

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
    <ol className="grid grid-cols-5 gap-1" aria-label={t('phoneVerification.stepsLabel')}>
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
  const noticeBox = notice ? <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">{notice}</p> : null;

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

  // ── Open request ─────────────────────────────────────────────────────────
  if (open) {
    const requestRemaining = new Date(open.request_expires_at).getTime() - now;
    const codeRemaining = open.code_expires_at ? new Date(open.code_expires_at).getTime() - now : 0;
    const restart = async (prefill: boolean) => {
      setError(null);
      setNotice(null);
      try {
        await cancelRequest.mutateAsync(open.id);
        setEditing(true);
        setPhoneInput(prefill ? formatPhoneForDisplay(open.phone_e164) : '');
      } catch (err) {
        showError(err);
      }
    };
    const handleCallClick = async () => {
      if (verificationCall.isPending) return;
      setError(null);
      callClickRef.current ??= crypto.randomUUID();
      try {
        await verificationCall.mutateAsync({ requestId: open.id, idempotencyKey: callClickRef.current });
        setNotice(t('phoneVerification.callSentToPhone'));
      } catch (err) {
        showError(err);
      } finally {
        callClickRef.current = null;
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
          setNotice(null);
        } else if (result.result === 'invalid') {
          setError(fill(t('phoneVerification.errors.wrongCode'), { count: result.attempts_left }));
        } else {
          setError(t(`phoneVerification.errors.redeem_${result.result}`));
        }
      } catch (err) {
        showError(err);
      }
    };

    return (
      <Card className="space-y-4 border-primary/30 bg-primary/5 p-4">
        {stepper}
        <div className="rounded-xl border bg-background p-4">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('phoneVerification.numberBeingVerified')}</p>
          <p className="mt-1 font-mono text-lg font-semibold">{formatPhoneForDisplay(open.phone_e164)}</p>
        </div>

        {step === 'code' ? (
          <div className="space-y-3">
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
        ) : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border bg-background p-4">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{fill(t('phoneVerification.lineLabel'), { label: state.line_label })}</p>
                <p className="mt-1 font-mono text-lg font-semibold">{formatPhoneForDisplay(state.verification_line)}</p>
              </div>
              <div className="rounded-xl border bg-background p-4">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('phoneVerification.reference')}</p>
                <p className="mt-1 font-mono text-2xl font-bold tracking-widest">{open.reference}</p>
              </div>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>{fill(t('phoneVerification.instructions.call'), { label: state.line_label, digits: lastDigits(open.phone_e164) })}</li>
              <li>{t('phoneVerification.instructions.reference')}</li>
              <li>{t('phoneVerification.instructions.callback')}</li>
            </ol>
            <Button className="w-full gap-2 sm:w-auto" disabled={!deviceOnline || verificationCall.isPending} onClick={handleCallClick}>
              {verificationCall.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneCall className="h-4 w-4" />}{t('phoneVerification.callVerificationLine')}
            </Button>
            {!deviceOnline ? <p className="text-xs text-muted-foreground">{t('phoneVerification.phoneOfflineHint')}</p> : null}
            {step === 'callback' ? <p className="flex items-center gap-2 text-sm font-medium"><Phone className="h-4 w-4 animate-pulse text-primary" />{t('phoneVerification.callbackInProgress')}</p> : null}
            <p className="text-xs text-muted-foreground">{fill(t('phoneVerification.requestExpiresIn'), { time: formatRemaining(requestRemaining) })}</p>
          </div>
        )}
        {noticeBox}
        {errorBox}
        <div className="flex flex-wrap gap-2 border-t pt-3">
          <Button variant="outline" size="sm" disabled={cancelRequest.isPending} onClick={() => restart(true)}>{t('phoneVerification.fixNumber')}</Button>
          <Button variant="ghost" size="sm" disabled={cancelRequest.isPending} onClick={async () => { await restart(false); setEditing(Boolean(verified)); }}>{t('phoneVerification.cancel')}</Button>
        </div>
      </Card>
    );
  }

  // ── Start (or restart after expiry) ──────────────────────────────────────
  const last = state.last_request;
  const endedNotice = last && ['expired', 'failed', 'cancelled'].includes(last.status) && last.status !== 'cancelled'
    ? t(`phoneVerification.ended.${last.status === 'failed' && last.end_reason === 'too_many_attempts' ? 'locked' : last.status}`)
    : null;

  const handleStart = async () => {
    if (!normalized) {
      setError(t('phoneVerification.errors.invalid_phone_number'));
      return;
    }
    setError(null);
    setNotice(null);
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
      <div className="space-y-2">
        <Label htmlFor="phone-verification-number">{t('phoneVerification.numberLabel')}</Label>
        <Input id="phone-verification-number" type="tel" inputMode="tel" autoComplete="tel" placeholder="+45 12 34 56 78" value={phoneInput} onChange={(event) => { setPhoneInput(event.target.value); setError(null); }} aria-invalid={Boolean(phoneInput) && !normalized} />
        {phoneInput && normalized ? <p className="text-xs text-muted-foreground">{fill(t('phoneVerification.willVerify'), { phone: formatPhoneForDisplay(normalized) })}</p> : null}
      </div>
      <ul className="space-y-1 text-xs text-muted-foreground">
        <li>• {t('phoneVerification.usage.purpose')}</li>
        <li>• {t('phoneVerification.usage.ownSubscription')}</li>
        <li>• {fill(t('phoneVerification.usage.flexii'), { label: state.line_label })}</li>
      </ul>
      {errorBox}
      <div className="flex flex-wrap gap-2">
        <Button className="gap-2" disabled={!normalized || createRequest.isPending} onClick={handleStart}>
          {createRequest.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}{t('phoneVerification.startAction')}
        </Button>
        {editing && verified ? <Button variant="ghost" onClick={() => { setEditing(false); setError(null); }}>{t('phoneVerification.keepCurrent')}</Button> : null}
      </div>
    </Card>
  );
}
