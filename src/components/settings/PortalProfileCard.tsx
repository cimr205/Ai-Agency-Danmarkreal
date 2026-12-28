import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Store } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { usePortalListings, usePortalProfile, useSavePortalProfile, type PortalProfileInput } from '@/hooks/api/usePortal';
import { useAuth } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { useI18n } from '@/lib/i18n';
import { portalShareUrl } from '@/lib/portal';

const EMPTY: PortalProfileInput = { display_name: '', description: '', city: '', category: '', privacy_url: '', contact_email: '', published: false };

/** The company's opt-in to the public offer portal. */
export function PortalProfileCard() {
  const { t, locale } = useI18n();
  const { roles } = useAuth();
  const canPublish = roles.some((r) => r.role === 'owner' || r.role === 'company_admin' || r.role === 'system_admin');
  const { data: profile, isLoading } = usePortalProfile();
  const save = useSavePortalProfile();
  // The page is empty until an approved offer is switched on; do not hand out its link before that.
  const listed = usePortalListings(profile?.slug, undefined, !!profile?.published);
  const shareable = !!profile?.published && !!listed.data?.length;
  const [values, setValues] = useState<PortalProfileInput>(EMPTY);
  useEffect(() => { if (profile) setValues(profile); }, [profile]);
  if (!canPublish) return null;

  const field = (key: 'display_name' | 'city' | 'category' | 'description' | 'privacy_url' | 'contact_email', required = true, type = 'text') => (
    <div className="space-y-1">
      <Label htmlFor={`portal-profile-${key}`}>{t(`portal.profile.${key}`)}</Label>
      <Input id={`portal-profile-${key}`} type={type} required={required} value={values[key]}
        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} />
    </div>
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Store className="h-4 w-4 text-primary" />{t('portal.profile.title')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('portal.profile.intro')}</p>
      </CardHeader>
      <CardContent>
        {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : (
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault();
            save.mutate(values, { onSuccess: () => toast.success(t('portal.profile.saved')), onError: (err) => toast.error(getErrorMessage(err)) });
          }}>
            {field('display_name')}
            {field('city')}
            {field('category')}
            {field('description', false)}
            {field('contact_email', true, 'email')}
            {field('privacy_url', false, 'url')}
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Switch checked={values.published} onCheckedChange={(v) => setValues((c) => ({ ...c, published: v }))} />
              {t('portal.profile.published')}
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" type="submit" disabled={save.isPending}>
                {save.isPending && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}{t('portal.profile.save')}
              </Button>
              {shareable && <Link className="text-sm text-primary underline" to={`/${locale}/tilbud/${profile.slug}`}>{t('portal.profile.view')}</Link>}
            </div>
            {profile?.published && listed.isSuccess && !shareable && (
              <p className="text-xs text-warning">{t('portal.profile.noOffers')}</p>
            )}
            {shareable && (
              <div className="space-y-1">
                <Label htmlFor="portal-share">{t('portal.profile.share')}</Label>
                <div className="flex gap-2">
                  <Input id="portal-share" readOnly value={portalShareUrl(profile.slug)} onFocus={(e) => e.target.select()} />
                  <Button type="button" size="sm" variant="outline" onClick={() => {
                    // Without clipboard access the field stays selectable by hand.
                    navigator.clipboard.writeText(portalShareUrl(profile.slug))
                      .then(() => toast.success(t('portal.profile.copied')), () => toast.error(t('portal.profile.copyFailed')));
                  }}>{t('portal.profile.copy')}</Button>
                </div>
                <p className="text-xs text-muted-foreground">{t('portal.profile.shareHint')}</p>
              </div>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
