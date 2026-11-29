import { useState } from 'react';
import { Check, Crown, Loader2, Users, AlertTriangle, KeyRound } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { redeemAccessCode } from '@/lib/accessCode';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useSubscription } from '@/hooks/useSubscription';
import { useAuth } from '@/hooks/useAuth';
import { showError } from '@/lib/showError';
import { useI18n } from '@/lib/i18n';
import { useLocalPrice, formatLocalPrice } from '@/lib/currency';
import { dateLocaleTag, t3, tx } from '@/lib/inlineI18n';

const FEATURE_KEYS = [
  'subscription.feature1',
  'subscription.feature2',
  'subscription.feature3',
  'subscription.feature4',
  'subscription.feature5',
  'subscription.feature6',
  'subscription.feature7',
  'subscription.feature8',
  'subscription.feature9',
  'subscription.feature10',
];

export default function SubscriptionPage() {
  const { subscribed, status, trialEndsAt, periodEnd, seatLimit, seatMismatch, isLoading, startCheckout, openPortal, checkSubscription, confirmSeatSync } = useSubscription({ poll: true });
  const { isAdmin } = useAuth();
  const { t, locale } = useI18n();
  const price = useLocalPrice();
  const { toast } = useToast();
  const [accessCode, setAccessCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessCode.trim() || redeeming) return;
    setRedeeming(true);
    const failure = await redeemAccessCode(accessCode);
    setRedeeming(false);
    if (failure) {
      toast({ variant: 'destructive', title: t(`accessCode.${failure}`) });
      return;
    }
    setAccessCode('');
    toast({ title: t('accessCode.success') });
    // Full reload so the paywall gate and subscription status re-read the company.
    window.location.assign(`/${locale}/app/dashboard`);
  };

  const handleSubscribe = async () => {
    try {
      await startCheckout();
    } catch (e) {
      showError(e, { module: 'create-checkout' });
    }
  };

  const handleManage = async () => {
    try {
      await openPortal();
    } catch (e) {
      showError(e, { module: 'customer-portal' });
    }
  };

  // A trial granted on the company itself has no Stripe status. Starting checkout would replace it with 14 days.
  const grantedTrialEnd = status === 'none' && trialEndsAt && new Date(trialEndsAt).getTime() > Date.now()
    ? new Date(trialEndsAt).toLocaleDateString(dateLocaleTag())
    : null;

  const handleConfirmSeatSync = async () => {
    try {
      await confirmSeatSync();
    } catch (e) {
      showError(e, { module: 'check-subscription' });
    }
  };

  const getStatusBadge = () => {
    if (grantedTrialEnd) return <Badge className="bg-warning text-warning-foreground">{tx("Prøveperiode", "Trial")}</Badge>;
    switch (status) {
      case 'active': return <Badge className="bg-success text-success-foreground">{t('subscription.statusActive')}</Badge>;
      case 'trialing': return <Badge className="bg-warning text-warning-foreground">{t('subscription.statusTrialing')}</Badge>;
      case 'past_due': return <Badge variant="destructive">{t('subscription.statusPastDue')}</Badge>;
      case 'canceled': return <Badge variant="secondary">{t('subscription.statusCanceled')}</Badge>;
      default: return <Badge variant="outline">{t('subscription.statusNone')}</Badge>;
    }
  };

  const trialDaysLeft = trialEndsAt ? Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24))) : 0;

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold">{t('subscription.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subscription.subtitle')}</p>
      </div>

      {/* Current Status */}
      <Card className={subscribed ? 'border-primary/30' : ''}>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base flex items-center gap-2">
              <Crown className="w-4 h-4 text-primary" />
              {t('subscription.planName')}
            </CardTitle>
            {getStatusBadge()}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-baseline gap-1">
            <span className="text-4xl font-bold">{formatLocalPrice(price)}</span>
            <span className="text-muted-foreground">{t('subscription.priceSuffix')}</span>
          </div>

          {subscribed && seatLimit > 0 && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Users className="w-4 h-4" />
              {t('subscription.seatCount').replace('{n}', String(seatLimit))}
            </div>
          )}

          {status === 'trialing' && trialDaysLeft > 0 && (
            <div className="bg-warning/10 text-warning rounded-lg px-3 py-2 text-sm">
              {t('subscription.trialDaysLeft').replace('{days}', String(trialDaysLeft))}
            </div>
          )}

          {seatMismatch && isAdmin && (
            <div className="flex items-start gap-3 bg-warning/10 text-warning rounded-lg px-3 py-2.5 text-sm">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div className="flex-1">
                <p>{t('subscription.seatMismatch')
                  .replace('{active}', String(seatMismatch.activeUsers))
                  .replace('{purchased}', String(seatMismatch.purchasedSeats))}</p>
                <Button size="sm" variant="outline" className="mt-2" onClick={handleConfirmSeatSync} disabled={isLoading}>
                  {t('subscription.confirmSeatSync')}
                </Button>
              </div>
            </div>
          )}

          {grantedTrialEnd && (
            <div className="bg-warning/10 text-warning rounded-lg px-3 py-2 text-sm">
              {t3(`Din prøveperiode gælder til ${grantedTrialEnd}`, `Your trial is valid until ${grantedTrialEnd}`, `Ihre Testphase gilt bis ${grantedTrialEnd}`)}
            </div>
          )}

          {periodEnd && subscribed && (
            <p className="text-xs text-muted-foreground">
              {t('subscription.nextPayment').replace('{date}', new Date(periodEnd).toLocaleDateString(locale === 'da' ? 'da-DK' : locale === 'de' ? 'de-DE' : 'en-GB'))}
            </p>
          )}

          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {FEATURE_KEYS.map(key => (
              <li key={key} className="flex items-center gap-2 text-sm">
                <Check className="w-3.5 h-3.5 text-primary flex-shrink-0" />
                <span className="text-foreground/80">{t(key)}</span>
              </li>
            ))}
          </ul>

          <div className="flex gap-3 pt-2">
            {subscribed ? (
              <Button onClick={handleManage} variant="outline">
                {t('subscription.manageSubscription')}
              </Button>
            ) : status === 'active' ? (
              <span className="self-center text-sm text-muted-foreground">{t('accessCode.grantedByCode')}</span>
            ) : !grantedTrialEnd && (
              <Button onClick={handleSubscribe} disabled={isLoading}>
                {isLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                {t('subscription.startTrial')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => checkSubscription()} disabled={isLoading}>
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : t('subscription.refreshStatus')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {isAdmin && status !== 'active' && (
        <Card>
          <CardContent className="pt-6">
            <form onSubmit={handleRedeem} className="space-y-2">
              <label htmlFor="redeem-access-code" className="text-sm font-medium flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-primary" /> {t('accessCode.toggle')}
              </label>
              <div className="flex gap-3">
                <Input
                  id="redeem-access-code"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={t('accessCode.placeholder')}
                  value={accessCode}
                  onChange={e => setAccessCode(e.target.value)}
                />
                <Button type="submit" variant="outline" disabled={redeeming || !accessCode.trim()}>
                  {redeeming ? <Loader2 className="w-4 h-4 animate-spin" /> : t('accessCode.redeem')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('accessCode.hint')}</p>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
