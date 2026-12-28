import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { PortalOfferCard } from '@/components/portal/PortalOfferCard';
import { Input } from '@/components/ui/input';
import { usePortalListings } from '@/hooks/api/usePortal';
import { useI18n } from '@/lib/i18n';
import { filterListings } from '@/lib/portal';

/** Every published company's offers on one page. The visitor picks one. */
export default function PortalPage() {
  const { t } = useI18n();
  const { data: rows = [], isLoading, error } = usePortalListings();
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const cities = [...new Set(rows.map((r) => r.city))].sort();
  const shown = filterListings(rows, search, city);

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
        {shown.map((r) => <PortalOfferCard key={r.offer_id} listing={r} />)}
      </div>
    </div>
  );
}
