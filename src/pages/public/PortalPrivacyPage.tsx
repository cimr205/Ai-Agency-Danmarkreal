import { Link, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PortalPrivacyText } from '@/components/portal/PortalPrivacyText';
import { usePortalListings } from '@/hooks/api/usePortal';
import { useI18n } from '@/lib/i18n';

/** For companies without a website of their own: how a portal request is handled. */
export default function PortalPrivacyPage() {
  const { slug = '' } = useParams();
  const { t, locale } = useI18n();
  const { data: rows = [], isLoading } = usePortalListings(slug);
  const company = rows[0];

  return (
    <div className="mx-auto min-h-screen max-w-2xl space-y-4 bg-background p-4 text-foreground md:p-10">
      <Link className="text-sm text-primary underline" to={`/${locale}/tilbud/${slug}`}>{t('portal.back')}</Link>
      {isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
      {!isLoading && !company && <p className="text-sm text-muted-foreground">{t('portal.gone')}</p>}
      {company && (
        <>
          <h1 className="text-2xl font-semibold">{t('portal.privacy')}: {company.company_name}</h1>
          {/* A company with its own policy never approved ours: show only the link to theirs. */}
          {company.privacy_url
            ? <a className="break-all text-sm text-primary underline" href={company.privacy_url} rel="noopener noreferrer">{company.privacy_url}</a>
            : <PortalPrivacyText company={company} />}
        </>
      )}
    </div>
  );
}
