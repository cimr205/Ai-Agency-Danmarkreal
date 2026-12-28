import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PortalOfferCard } from '@/components/portal/PortalOfferCard';
import { usePortalListings } from '@/hooks/api/usePortal';
import { useI18n } from '@/lib/i18n';
import { setNoIndex, setPageMeta } from '@/lib/portal';

/** A company's own page on our website: the link it can share. */
export default function PortalCompanyPage() {
  const { slug = '' } = useParams();
  const { t, locale } = useI18n();
  const { data: rows = [], isLoading, isSuccess, error } = usePortalListings(slug);
  const company = rows[0];
  useEffect(() => {
    if (company) setPageMeta(`${company.company_name} · ${company.city} | AI Agency Danmark`, company.company_description || `${company.category} i ${company.city}`);
  }, [company]);
  useEffect(() => { if (isSuccess && !company) setNoIndex(); }, [isSuccess, company]);

  return (
    <div className="mx-auto min-h-screen max-w-5xl space-y-6 bg-background p-4 md:p-10">
      <Link className="text-sm text-primary underline" to={`/${locale}/tilbud`}>{t('portal.back')}</Link>
      {isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
      {error && <p className="text-sm text-destructive">{t('portal.loadFailed')}</p>}
      {!isLoading && !error && !company && <p className="text-sm text-muted-foreground">{t('portal.empty')}</p>}
      {company && (
        <>
          <header className="space-y-1">
            <h1 className="text-2xl font-semibold text-foreground">{company.company_name}</h1>
            <p className="text-muted-foreground">{company.category} · {company.city}</p>
            {company.company_description && <p className="text-foreground">{company.company_description}</p>}
          </header>
          <div className="grid gap-3 md:grid-cols-2">{rows.map((r) => <PortalOfferCard key={r.offer_id} listing={r} />)}</div>
        </>
      )}
    </div>
  );
}
