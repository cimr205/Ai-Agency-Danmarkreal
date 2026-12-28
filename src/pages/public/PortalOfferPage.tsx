import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { usePortalListings, useSendPortalRequest } from '@/hooks/api/usePortal';
import { getErrorMessage } from '@/lib/errors';
import { useI18n } from '@/lib/i18n';
import { estimateTotal, formatMoney, privacyLink, setNoIndex, setPageMeta, utmFrom, utmQuery, validQuantity } from '@/lib/portal';

export default function PortalOfferPage() {
  const { slug = '', offerId = '' } = useParams();
  const { search } = useLocation();
  const { t, locale } = useI18n();
  const listing = usePortalListings(slug, offerId);
  const send = useSendPortalRequest();
  const opened = useRef(Date.now());
  // One id per visit, so a double click or retry is one request.
  const submissionId = useRef(crypto.randomUUID());
  const [quantity, setQuantity] = useState('1');
  const [time, setTime] = useState('');
  const [fields, setFields] = useState({ name: '', email: '', phone: '', message: '' });
  const [website, setWebsite] = useState('');
  const [agree, setAgree] = useState(false);
  const row = listing.data?.[0];
  const n = Number(quantity.replace(',', '.'));
  const total = row ? estimateTotal(row.unit_price, row.vat_rate, n) : null;
  const money = (v: number) => formatMoney(v, row?.currency ?? 'DKK', locale);
  useEffect(() => {
    if (row) setPageMeta(`${row.offer_name} · ${row.company_name} | AI Agency Danmark`, row.offer_description || `${row.offer_name} i ${row.city}`);
  }, [row]);
  useEffect(() => { if (listing.isSuccess && !row) setNoIndex(); }, [listing.isSuccess, row]);
  const field = (key: keyof typeof fields, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`portal-${key}`}>{label}</Label>
      <Input id={`portal-${key}`} value={fields[key]} onChange={(e) => setFields((f) => ({ ...f, [key]: e.target.value }))} {...props} />
    </div>
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!row) return;
    send.mutate({
      slug, offerId, quantity: n, expectedTotal: total, preferredTime: time, submissionId: submissionId.current,
      fields: { ...fields, page: window.location.pathname }, utm: utmFrom(search), website, elapsedMs: Date.now() - opened.current,
    }, { onError: () => { void listing.refetch(); } });
  };

  return (
    <div className="flex min-h-screen items-start justify-center bg-background p-4 md:p-10">
      <Card className="w-full max-w-2xl">
        {listing.isLoading ? (
          <CardContent className="flex items-center gap-3 p-6 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t('common.loading')}</CardContent>
        ) : !row ? (
          <CardContent className="space-y-3 p-6">
            <p className="text-sm text-muted-foreground">{listing.error ? t('portal.loadFailed') : t('portal.gone')}</p>
            <Link className="text-sm text-primary underline" to={`/${locale}/tilbud`}>{t('portal.back')}</Link>
          </CardContent>
        ) : (
          <>
            <CardHeader>
              <Link className="text-sm text-primary underline" to={`/${locale}/tilbud`}>{t('portal.back')}</Link>
              <CardDescription><Link className="underline" to={`/${locale}/tilbud/${slug}${utmQuery(search)}`}>{row.company_name}</Link> · {row.city}</CardDescription>
              <CardTitle>{row.offer_name}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="whitespace-pre-line text-sm text-foreground">{row.offer_description}</p>
              {row.not_included && <p className="text-xs text-muted-foreground">{t('offers.notIncluded')}: {row.not_included}</p>}
              {row.price_note && <p className="text-xs text-muted-foreground">{row.price_note}</p>}
              {send.isSuccess ? (
                <p role="status" className="flex items-center gap-2 text-sm text-foreground"><CheckCircle2 className="h-4 w-4 text-primary" />{t('portal.sent').replace('{company}', row.company_name)}</p>
              ) : (
                <form className="space-y-3" onSubmit={submit}>
                  <div className="space-y-1">
                    <Label htmlFor="portal-quantity">{t('portal.quantity')}{row.price_unit ? ` (${row.price_unit})` : ''}</Label>
                    <Input id="portal-quantity" inputMode="decimal" required value={quantity} onChange={(e) => setQuantity(e.target.value)} />
                  </div>
                  <p aria-live="polite" className="text-lg font-semibold text-foreground">
                    {total == null ? t('portal.priceOnRequest') : `${t('portal.estimate')}: ${money(total)} ${t('portal.inclVat')}`}
                  </p>
                  {field('name', t('portal.name'), { required: true, maxLength: 200, autoComplete: 'name' })}
                  {field('email', t('portal.email'), { required: true, type: 'email', maxLength: 254, autoComplete: 'email' })}
                  {field('phone', t('portal.phone'), { type: 'tel', maxLength: 40, autoComplete: 'tel' })}
                  <div className="space-y-1">
                    <Label htmlFor="portal-time">{t('portal.preferredTime')}</Label>
                    <Input id="portal-time" maxLength={200} value={time} onChange={(e) => setTime(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="portal-message">{t('portal.message')}</Label>
                    <Textarea id="portal-message" rows={3} maxLength={3000} value={fields.message} onChange={(e) => setFields((f) => ({ ...f, message: e.target.value }))} />
                  </div>
                  {/* Honeypot: people never see it, bots fill it in. */}
                  <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={(e) => setWebsite(e.target.value)} />
                  <label className="flex items-start gap-2 text-sm text-foreground">
                    <Checkbox checked={agree} onCheckedChange={(v) => setAgree(v === true)} />
                    {/* Shown exactly as stored with the request. */}
                    <span>{row.consent_text} <a className="text-primary underline" href={privacyLink(row, locale)} target="_blank" rel="noopener noreferrer">{t('portal.privacy')}</a></span>
                  </label>
                  {send.error && <p role="alert" className="text-sm text-destructive">{t('portal.sendFailed')} {getErrorMessage(send.error)}</p>}
                  <Button type="submit" disabled={!agree || !validQuantity(n) || send.isPending}>
                    {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{t('portal.send')}
                  </Button>
                </form>
              )}
            </CardContent>
          </>
        )}
      </Card>
    </div>
  );
}
