import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { usePortalListings } from '@/hooks/api/usePortal';
import { useI18n } from '@/lib/i18n';
import { filterListings } from '@/lib/portal';

/** Every published company's offers on one page. The visitor picks one. */
export default function PortalPage() {
  const { t, locale } = useI18n();
  const { data: rows = [], isLoading, error } = usePortalListings();
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const cities = [...new Set(rows.map((r) => r.city))].sort();
  const shown = filterListings(rows, search, city);
  const money = (v: number, currency: string) => new Intl.NumberFormat(locale === 'en' ? 'en-GB' : locale === 'de' ? 'de-DE' : 'da-DK', { style: 'currency', currency }).format(v);

  return (
    <div className="mx-auto min-h-screen max-w-5xl space-y-6 bg-background p-4 md:p-10">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-foreground">{t('portal.title')}</h1>
        <p className="text-muted-foreground">{t('portal.intro')}</p>
      </header>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Input aria-label={t('portal.search')} placeholder={t('portal.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label={t('portal.city')} className="h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground" value={city} onChange={(e) => setCity(e.target.value)}>
          <option value="">{t('portal.allCities')}</option>
          {cities.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
      {error && <p className="text-sm text-destructive">{t('portal.loadFailed')}</p>}
      {!isLoading && !error && shown.length === 0 && <p className="text-sm text-muted-foreground">{t('portal.empty')}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {shown.map((r) => (
          <Link key={r.offer_id} to={`/${locale}/tilbud/${r.slug}/${r.offer_id}`} className="rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            <Card className="h-full hover:border-primary">
              <CardHeader className="pb-2">
                <CardDescription>{r.company_name} · {r.city} · {r.category}</CardDescription>
                <CardTitle className="text-base">{r.offer_name}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="line-clamp-3 text-muted-foreground">{r.offer_description}</p>
                <p className="font-medium text-foreground">
                  {r.unit_price_incl_vat == null ? t('portal.priceOnRequest')
                    : `${money(Number(r.unit_price_incl_vat), r.currency)}${r.price_unit ? ` / ${r.price_unit}` : ''} ${t('portal.inclVat')}`}
                </p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
