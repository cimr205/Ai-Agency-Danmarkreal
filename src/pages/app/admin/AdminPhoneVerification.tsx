import { useState } from 'react';
import { KeyRound, Loader2, MessageSquare, Settings2, ShieldAlert, Smartphone, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useCreateSmsGatewayPairing,
  useIsPhoneVerificationOperator,
  usePhoneVerificationActivity,
  useRevokeSmsGateway,
  useSetVerificationLine,
} from '@/hooks/api/usePhoneVerification';
import { toast } from '@/hooks/use-toast';
import { useI18n } from '@/lib/i18n';
import { fill, formatPhoneForDisplay, phoneVerificationErrorKey } from '@/lib/phoneVerification';

/**
 * Setup and monitoring for the Flexii SMS gateway: the Android phone with
 * AI Agency Danmark's Flexii SIM that sends verification codes by itself.
 * Nobody approves anything here; sellers verify by entering the SMS code.
 */
export default function AdminPhoneVerification() {
  const { t, locale } = useI18n();
  const operator = useIsPhoneVerificationOperator();
  const activity = usePhoneVerificationActivity(operator.data === true);
  const createPairing = useCreateSmsGatewayPairing();
  const revokeGateway = useRevokeSmsGateway();
  const setLine = useSetVerificationLine();
  const [lineInput, setLineInput] = useState('');

  const showError = (error: unknown) => toast({
    title: t(`phoneVerification.errors.${phoneVerificationErrorKey(error)}`),
    variant: 'destructive',
  });
  const dateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale === 'da' ? 'da-DK' : locale === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '—');

  if (operator.isLoading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!operator.data) {
    return (
      <Card className="flex items-start gap-3 p-6">
        <ShieldAlert className="h-5 w-5 text-destructive" />
        <div><p className="font-semibold">{t('phoneVerificationOperator.notOperatorTitle')}</p><p className="text-sm text-muted-foreground">{t('phoneVerificationOperator.notOperatorDescription')}</p></div>
      </Card>
    );
  }

  const data = activity.data;
  const gateways = data?.gateways ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t('phoneVerificationOperator.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t('phoneVerificationOperator.description')}</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-4">
          <div className="flex items-center gap-2"><Settings2 className="h-4 w-4" /><p className="font-semibold">{t('phoneVerificationOperator.lineTitle')}</p></div>
          <p className="text-sm">
            {data?.verification_line
              ? fill(t('phoneVerificationOperator.lineCurrent'), { line: formatPhoneForDisplay(data.verification_line), label: data.line_label })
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

        <Card className="space-y-3 p-4">
          <div className="flex items-center gap-2"><MessageSquare className="h-4 w-4" /><p className="font-semibold">{t('phoneVerificationOperator.statsTitle')}</p></div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {(['sent', 'failed', 'waiting'] as const).map((key) => (
              <div key={key} className="rounded-lg border p-3">
                <p className="text-2xl font-bold">{data?.sms_last_24h[key] ?? 0}</p>
                <p className="text-xs text-muted-foreground">{t(`phoneVerificationOperator.stats.${key}`)}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="space-y-4 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2"><Smartphone className="h-4 w-4" /><p className="font-semibold">{t('phoneVerificationOperator.gatewayTitle')}</p></div>
          <Button className="gap-2" disabled={createPairing.isPending} onClick={() => createPairing.mutate(undefined, { onError: showError })}>
            {createPairing.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}{t('phoneVerificationOperator.pairGateway')}
          </Button>
        </div>
        {gateways.length === 0 ? <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">{t('phoneVerificationOperator.noGateway')}</p> : null}
        {createPairing.data ? (
          <div className="rounded-xl border border-primary/40 bg-primary/5 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">{t('phoneVerificationOperator.pairingCode')}</p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-[0.25em]">{createPairing.data.pairing_code}</p>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>{t('phoneVerificationOperator.pairingSteps.install')}</li>
              <li>{t('phoneVerificationOperator.pairingSteps.permissions')}</li>
              <li>{t('phoneVerificationOperator.pairingSteps.code')}</li>
              <li>{t('phoneVerificationOperator.pairingSteps.battery')}</li>
            </ol>
            <p className="mt-2 text-xs text-muted-foreground">{fill(t('phoneVerificationOperator.pairingExpires'), { time: dateTime(createPairing.data.expires_at) })}</p>
          </div>
        ) : null}
        <ul className="divide-y">
          {gateways.map((gateway) => (
            <li key={gateway.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="text-sm font-medium">{gateway.display_name}</p>
                <p className="text-xs text-muted-foreground">{fill(t('phoneVerificationOperator.lastSeen'), { time: dateTime(gateway.last_seen_at) })}{gateway.app_version ? ` · v${gateway.app_version}` : ''}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge className={gateway.online ? 'bg-emerald-600 text-white hover:bg-emerald-600' : ''} variant={gateway.online ? 'default' : 'outline'}>
                  {gateway.online ? t('phoneVerificationOperator.online') : t('phoneVerificationOperator.offline')}
                </Badge>
                <Button variant="ghost" size="sm" disabled={revokeGateway.isPending} onClick={() => revokeGateway.mutate(gateway.id, { onError: showError })}><X className="h-4 w-4" />{t('phoneVerificationOperator.removeGateway')}</Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="p-4">
        <p className="font-semibold">{t('phoneVerificationOperator.recentTitle')}</p>
        {activity.error ? <p role="alert" className="mt-3 text-sm text-destructive">{t('phoneVerification.errors.load')}</p> : null}
        {data && data.requests.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">{t('phoneVerificationOperator.empty')}</p> : null}
        <ul className="mt-2 divide-y">
          {(data?.requests ?? []).map((request) => (
            <li key={request.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <p><span className="font-mono">{request.phone_masked}</span> · {request.seller_name ?? '—'} · {request.company_name}</p>
                <p className="text-xs text-muted-foreground">{dateTime(request.created_at)} · {request.reference}{request.sms_error ? ` · ${request.sms_error}` : ''}</p>
              </div>
              <div className="flex gap-2">
                {request.sms_status ? <Badge variant="outline">{t(`phoneVerificationOperator.smsStatus.${request.sms_status}`)}</Badge> : null}
                <Badge variant="outline">{t(`phoneVerificationOperator.status.${request.status}`)}</Badge>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
