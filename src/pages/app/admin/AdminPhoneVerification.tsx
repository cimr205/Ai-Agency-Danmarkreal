import { useEffect, useState } from 'react';
import { KeyRound, Loader2, Phone, PhoneCall, Settings2, ShieldAlert, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useIsPhoneVerificationOperator,
  useIssueVerificationCode,
  useOperatorCloseVerification,
  usePhoneVerificationQueue,
  useSetVerificationLine,
  type QueueRequest,
} from '@/hooks/api/usePhoneVerification';
import { toast } from '@/hooks/use-toast';
import { useI18n } from '@/lib/i18n';
import { fill, formatPhoneForDisplay, phoneVerificationErrorKey } from '@/lib/phoneVerification';

interface IssuedCode {
  requestId: string;
  code: string;
  phone: string;
  reference: string;
  expiresAt: string;
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function remaining(iso: string | null, now: number) {
  if (!iso) return '—';
  const total = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Callback queue for the person answering AI Agency Danmark's Flexii line.
 * The operator can only hand out a one-time code during the callback; the
 * seller's own session has to enter it before the number counts as verified.
 */
export default function AdminPhoneVerification() {
  const { t } = useI18n();
  const operator = useIsPhoneVerificationOperator();
  const queue = usePhoneVerificationQueue(operator.data === true);
  const issueCode = useIssueVerificationCode();
  const closeRequest = useOperatorCloseVerification();
  const setLine = useSetVerificationLine();
  const now = useNow();
  const [search, setSearch] = useState('');
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [lineInput, setLineInput] = useState('');

  const showError = (error: unknown) => toast({
    title: t(`phoneVerification.errors.${phoneVerificationErrorKey(error)}`),
    variant: 'destructive',
  });

  if (operator.isLoading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!operator.data) {
    return (
      <Card className="flex items-start gap-3 p-6">
        <ShieldAlert className="h-5 w-5 text-destructive" />
        <div><p className="font-semibold">{t('phoneVerificationOperator.notOperatorTitle')}</p><p className="text-sm text-muted-foreground">{t('phoneVerificationOperator.notOperatorDescription')}</p></div>
      </Card>
    );
  }

  const requests = (queue.data?.requests ?? []).filter((request) => {
    const term = search.trim().toUpperCase().replace(/\s/g, '');
    return !term || request.reference.includes(term) || request.phone_e164.includes(term.replace(/^0045/, '+45'));
  });

  const handleIssue = async (request: QueueRequest) => {
    try {
      const result = await issueCode.mutateAsync(request.id);
      setIssued({ requestId: request.id, code: result.code, phone: result.phone_e164, reference: result.reference, expiresAt: result.code_expires_at });
    } catch (error) {
      showError(error);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t('phoneVerificationOperator.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t('phoneVerificationOperator.description')}</p>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex items-center gap-2"><Settings2 className="h-4 w-4" /><p className="font-semibold">{t('phoneVerificationOperator.lineTitle')}</p></div>
        <p className="text-sm">
          {queue.data?.verification_line
            ? fill(t('phoneVerificationOperator.lineCurrent'), { line: formatPhoneForDisplay(queue.data.verification_line), label: queue.data.line_label })
            : t('phoneVerificationOperator.lineMissing')}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1">
            <Label htmlFor="flexii-line">{t('phoneVerificationOperator.lineInput')}</Label>
            <Input id="flexii-line" type="tel" value={lineInput} onChange={(event) => setLineInput(event.target.value)} placeholder="+45 …" />
          </div>
          <Button variant="outline" disabled={!lineInput.trim() || setLine.isPending} onClick={() => setLine.mutate({ phoneNumber: lineInput, label: 'Flexii' }, {
            onSuccess: () => { setLineInput(''); toast({ title: t('phoneVerificationOperator.lineSaved') }); },
            onError: showError,
          })}>{t('phoneVerificationOperator.lineSave')}</Button>
        </div>
      </Card>

      {issued ? (
        <Card className="space-y-3 border-primary/40 bg-primary/5 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{fill(t('phoneVerificationOperator.callbackTo'), { reference: issued.reference })}</p>
              <a href={`tel:${issued.phone}`} className="mt-1 block font-mono text-2xl font-bold">{formatPhoneForDisplay(issued.phone)}</a>
            </div>
            <Button variant="ghost" size="icon" aria-label={t('phoneVerificationOperator.hideCode')} onClick={() => setIssued(null)}><X className="h-4 w-4" /></Button>
          </div>
          <div className="rounded-xl border bg-background p-4 text-center">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('phoneVerificationOperator.codeToRead')}</p>
            <p className="mt-1 font-mono text-4xl font-bold tracking-[0.35em]">{issued.code}</p>
            <p className="mt-1 text-xs text-muted-foreground">{fill(t('phoneVerificationOperator.codeExpires'), { time: remaining(issued.expiresAt, now) })}</p>
          </div>
          <p className="text-xs text-muted-foreground">{t('phoneVerificationOperator.codeRules')}</p>
        </Card>
      ) : null}

      <Card className="p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-semibold">{fill(t('phoneVerificationOperator.queueTitle'), { count: queue.data?.requests.length ?? 0 })}</p>
          <Input className="sm:max-w-xs" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('phoneVerificationOperator.searchPlaceholder')} />
        </div>
        {queue.isLoading ? <Loader2 className="mt-4 h-5 w-5 animate-spin" /> : null}
        {queue.error ? <p role="alert" className="mt-4 text-sm text-destructive">{t('phoneVerification.errors.load')}</p> : null}
        {!queue.isLoading && requests.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">{t('phoneVerificationOperator.empty')}</p> : null}
        <ul className="mt-3 divide-y">
          {requests.map((request) => (
            <li key={request.id} className="flex flex-col gap-3 py-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-lg font-bold">{request.reference}</span>
                  <Badge variant="outline">{t(`phoneVerificationOperator.status.${request.status}`)}</Badge>
                </div>
                <p className="text-sm"><Phone className="mr-1 inline h-3.5 w-3.5" /><span className="font-mono">{formatPhoneForDisplay(request.phone_e164)}</span> · {request.seller_name ?? '—'} · {request.company_name}</p>
                <p className="text-xs text-muted-foreground">
                  {fill(t('phoneVerificationOperator.expiresIn'), { time: remaining(request.request_expires_at, now) })}
                  {request.codes_issued > 0 ? ` · ${fill(t('phoneVerificationOperator.codesIssued'), { count: request.codes_issued, attempts: request.code_attempts })}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button className="gap-2" disabled={issueCode.isPending || request.codes_issued >= 3} onClick={() => handleIssue(request)}>
                  {issueCode.isPending && issueCode.variables === request.id ? <Loader2 className="h-4 w-4 animate-spin" /> : request.codes_issued ? <KeyRound className="h-4 w-4" /> : <PhoneCall className="h-4 w-4" />}
                  {request.codes_issued ? t('phoneVerificationOperator.newCode') : t('phoneVerificationOperator.callBack')}
                </Button>
                <Button variant="outline" disabled={closeRequest.isPending} onClick={() => closeRequest.mutate({ requestId: request.id, reason: 'no_answer' }, { onError: showError, onSuccess: () => { if (issued?.requestId === request.id) setIssued(null); } })}>{t('phoneVerificationOperator.closeNoAnswer')}</Button>
                <Button variant="ghost" disabled={closeRequest.isPending} onClick={() => closeRequest.mutate({ requestId: request.id, reason: 'number_mismatch' }, { onError: showError, onSuccess: () => { if (issued?.requestId === request.id) setIssued(null); } })}>{t('phoneVerificationOperator.closeMismatch')}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
