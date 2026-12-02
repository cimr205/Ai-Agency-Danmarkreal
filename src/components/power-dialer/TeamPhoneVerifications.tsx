import { Loader2, ShieldCheck, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useCompanyPhoneVerifications, useRevokePhoneNumberVerification } from '@/hooks/api/usePhoneVerification';
import { toast } from '@/hooks/use-toast';
import { useI18n } from '@/lib/i18n';
import { phoneVerificationErrorKey } from '@/lib/phoneVerification';

/** Company admins see their sellers' number bindings and can revoke them. */
export function TeamPhoneVerifications() {
  const { t } = useI18n();
  const list = useCompanyPhoneVerifications();
  const revoke = useRevokePhoneNumberVerification();

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" /><p className="font-semibold">{t('phoneVerification.team.title')}</p></div>
      <p className="text-xs text-muted-foreground">{t('phoneVerification.team.description')}</p>
      {list.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      {list.error ? <p role="alert" className="text-sm text-destructive">{t('phoneVerification.errors.load')}</p> : null}
      {list.data && list.data.length === 0 ? <p className="text-sm text-muted-foreground">{t('phoneVerification.team.empty')}</p> : null}
      <ul className="divide-y">
        {(list.data ?? []).map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{row.seller_name ?? '—'}</p>
              <p className="truncate text-xs text-muted-foreground">{row.device_name} · <span className="font-mono">{row.phone_masked}</span></p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline">{t(`phoneVerification.team.status.${row.status}`)}</Badge>
              <Button
                variant="ghost"
                size="sm"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(row.id, {
                  onSuccess: () => toast({ title: t('phoneVerification.team.revoked') }),
                  onError: (error) => toast({ title: t(`phoneVerification.errors.${phoneVerificationErrorKey(error)}`), variant: 'destructive' }),
                })}
              >
                <X className="h-4 w-4" />{t('phoneVerification.team.revoke')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
