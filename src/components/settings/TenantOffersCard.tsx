import { useState } from 'react';
import { CheckCircle2, Loader2, PackageOpen, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import {
  useDeleteTenantOffer,
  useSaveTenantOffer,
  useSetTenantOfferStatus,
  useTenantOffers,
  type TenantOffer,
  type TenantOfferInput,
} from '@/hooks/api/useTenantOffers';
import { useSetOfferListed } from '@/hooks/api/usePortal';
import { Switch } from '@/components/ui/switch';
import { getErrorMessage } from '@/lib/errors';
import { useI18n } from '@/lib/i18n';

const EMPTY: TenantOfferInput = { name: '', description: '', target_customers: '', not_included: '', price_note: null, unit_price: null, price_unit: null };

/**
 * What the company sells. AI only uses approved offers, so call strategies
 * never promise something nobody in the company has confirmed.
 */
export function TenantOffersCard() {
  const { t } = useI18n();
  const { user, roles } = useAuth();
  const canApprove = roles.some((r) => r.role === 'owner' || r.role === 'company_admin' || r.role === 'system_admin');
  const { data: offers = [], isLoading } = useTenantOffers();
  const save = useSaveTenantOffer();
  const setStatus = useSetTenantOfferStatus();
  const remove = useDeleteTenantOffer();
  const setListed = useSetOfferListed();
  const [price, setPrice] = useState('');
  const [editing, setEditing] = useState<{ id?: string; values: TenantOfferInput } | null>(null);

  const fail = (e: unknown) => toast.error(getErrorMessage(e));
  const field = (key: Exclude<keyof TenantOfferInput, 'unit_price'>, label: string, long = false) => (
    <div className="space-y-1">
      <Label htmlFor={`offer-${key}`}>{label}</Label>
      {long ? (
        <Textarea id={`offer-${key}`} rows={3} value={editing?.values[key] ?? ''}
          onChange={(e) => setEditing((cur) => cur && { ...cur, values: { ...cur.values, [key]: e.target.value } })} />
      ) : (
        <Input id={`offer-${key}`} value={editing?.values[key] ?? ''}
          onChange={(e) => setEditing((cur) => cur && { ...cur, values: { ...cur.values, [key]: e.target.value } })} />
      )}
    </div>
  );

  const submit = () => {
    if (!editing || !user?.company_id || !editing.values.name.trim()) return;
    const unit = price.trim() ? Number(price.trim().replace(',', '.')) : null;
    if (unit != null && !(unit >= 0)) { toast.error(t('offers.badPrice')); return; }
    const values = { ...editing.values, price_note: editing.values.price_note?.trim() || null, unit_price: unit, price_unit: editing.values.price_unit?.trim() || null };
    save.mutate({ id: editing.id, companyId: user.company_id, values }, {
      onSuccess: () => { setEditing(null); toast.success(t('offers.saved')); },
      onError: fail,
    });
  };

  const statusBadge = (offer: TenantOffer) => {
    if (offer.status === 'approved') return <Badge className="gap-1 bg-success text-success-foreground"><CheckCircle2 className="h-3 w-3" />{t('offers.statusApproved')}</Badge>;
    if (offer.status === 'withdrawn') return <Badge variant="secondary">{t('offers.statusWithdrawn')}</Badge>;
    return <Badge variant="outline">{t('offers.statusDraft')}</Badge>;
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <PackageOpen className="h-4 w-4 text-primary" />
          {t('offers.title')}
        </CardTitle>
        <p className="text-sm text-muted-foreground">{t('offers.description')}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
        {!isLoading && offers.length === 0 && !editing && <p className="text-sm text-muted-foreground">{t('offers.empty')}</p>}

        {offers.map((offer) => (
          <div key={offer.id} className="space-y-1 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{offer.name}</span>
              {statusBadge(offer)}
              <div className="ml-auto flex gap-1">
                <Button size="sm" variant="ghost" aria-label={t('offers.edit')} onClick={() => { setPrice(offer.unit_price == null ? '' : String(offer.unit_price)); setEditing({ id: offer.id, values: {
                  name: offer.name, description: offer.description, target_customers: offer.target_customers,
                  not_included: offer.not_included, price_note: offer.price_note, unit_price: offer.unit_price, price_unit: offer.price_unit,
                } }); }}><Pencil className="h-3.5 w-3.5" /></Button>
                {canApprove && offer.status !== 'approved' && (
                  <Button size="sm" variant="outline" disabled={setStatus.isPending}
                    onClick={() => setStatus.mutate({ id: offer.id, status: 'approved' }, { onSuccess: () => toast.success(t('offers.approved')), onError: fail })}>
                    {t('offers.approve')}
                  </Button>
                )}
                {offer.status === 'approved' && (
                  <Button size="sm" variant="ghost" aria-label={t('offers.withdraw')} disabled={setStatus.isPending}
                    onClick={() => setStatus.mutate({ id: offer.id, status: 'withdrawn' }, { onError: fail })}><Undo2 className="h-3.5 w-3.5" /></Button>
                )}
                {canApprove && (
                  <Button size="sm" variant="ghost" aria-label={t('offers.delete')} disabled={remove.isPending}
                    onClick={() => remove.mutate(offer.id, { onError: fail })}><Trash2 className="h-3.5 w-3.5" /></Button>
                )}
              </div>
            </div>
            {offer.description && <p className="text-sm">{offer.description}</p>}
            {offer.target_customers && <p className="text-xs text-muted-foreground">{t('offers.targetCustomers')}: {offer.target_customers}</p>}
            {offer.not_included && <p className="text-xs text-muted-foreground">{t('offers.notIncluded')}: {offer.not_included}</p>}
            {offer.price_note && <p className="text-xs text-muted-foreground">{t('offers.priceNote')}: {offer.price_note}</p>}
            {offer.unit_price != null && <p className="text-xs text-muted-foreground">{t('offers.unitPrice')}: {offer.unit_price} {offer.currency}{offer.price_unit ? ` / ${offer.price_unit}` : ''}</p>}
            {canApprove && offer.status === 'approved' && (
              <label className="flex items-center gap-2 text-xs text-foreground">
                <Switch checked={offer.public_listed} disabled={setListed.isPending}
                  onCheckedChange={(listed) => setListed.mutate({ id: offer.id, listed }, { onError: fail })} />
                {t('offers.showOnPortal')}
              </label>
            )}
          </div>
        ))}

        {editing ? (
          <div className="space-y-3 rounded-lg border border-primary/30 p-3">
            {field('name', t('offers.name'))}
            {field('description', t('offers.whatIsSold'), true)}
            {field('target_customers', t('offers.targetCustomers'), true)}
            {field('not_included', t('offers.notIncluded'), true)}
            <div className="space-y-1">
              <Label htmlFor="offer-unit-price">{t('offers.unitPrice')}</Label>
              <Input id="offer-unit-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
            {field('price_unit', t('offers.priceUnit'))}
            {field('price_note', t('offers.priceNote'))}
            {editing.id && offers.find((o) => o.id === editing.id)?.status === 'approved' && (
              <p className="text-xs text-warning">{t('offers.editResetsApproval')}</p>
            )}
            <div className="flex gap-2">
              <Button size="sm" onClick={submit} disabled={save.isPending || !editing.values.name.trim()}>
                {save.isPending && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}{t('offers.saveDraft')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setPrice(''); setEditing({ values: EMPTY }); }}>
            <Plus className="h-3.5 w-3.5" />{t('offers.add')}
          </Button>
        )}
        {!canApprove && <p className="text-xs text-muted-foreground">{t('offers.onlyAdminsApprove')}</p>}
      </CardContent>
    </Card>
  );
}
