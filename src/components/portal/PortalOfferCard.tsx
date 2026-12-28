import { Link, useLocation } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n';
import { formatMoney, utmQuery, type PortalListing } from '@/lib/portal';

export function PortalOfferCard({ listing: r }: { listing: PortalListing }) {
  const { t, locale } = useI18n();
  const { search } = useLocation();
  return (
    <Link to={`/${locale}/tilbud/${r.slug}/${r.offer_id}${utmQuery(search)}`} className="rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      <Card className="h-full hover:border-primary">
        <CardHeader className="pb-2">
          <CardDescription>{r.company_name} · {r.city} · {r.category}</CardDescription>
          <CardTitle className="text-base">{r.offer_name}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="line-clamp-3 text-muted-foreground">{r.offer_description}</p>
          <p className="font-medium text-foreground">
            {r.unit_price_incl_vat == null ? t('portal.priceOnRequest')
              : `${formatMoney(Number(r.unit_price_incl_vat), r.currency, locale)}${r.price_unit ? ` / ${r.price_unit}` : ''} ${t('portal.inclVat')}`}
          </p>
        </CardContent>
      </Card>
    </Link>
  );
}
