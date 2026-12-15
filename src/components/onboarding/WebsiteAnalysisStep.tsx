/**
 * First onboarding step: the customer gives their website and the
 * website-analysis function reads it and drafts a business profile (what they
 * sell, to whom, USP, tone) with the page each fact came from. The customer
 * corrects the draft instead of writing it. Can always be skipped.
 */

import { useEffect, useRef, useState } from 'react';
import { Check, Globe, Loader2, Plus, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Progress } from '@/components/ui/progress';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/lib/i18n';
import { invokeFunction } from '@/lib/functions';

export interface ProfileService {
  name: string;
  description: string;
  target_customers: string;
  price_note: string | null;
}

export interface BusinessProfile {
  company_name: string | null;
  one_liner: string | null;
  description: string | null;
  industry: string | null;
  services: ProfileService[];
  target_industries: string[];
  target_company_size: { min_employees: number | null; max_employees: number | null };
  target_regions: string[];
  target_roles: string[];
  pain_points: string[];
  usp: string[];
  value_proposition: string | null;
  tone: string | null;
  language: string | null;
  competitors: string[];
  reference_customers: string[];
  sources: Record<string, string[]>;
  missing: string[];
}

interface AnalysisView {
  id: string;
  website: string;
  status: 'running' | 'done' | 'failed';
  progress: number;
  progress_label: string | null;
  error_message: string | null;
  pages: Array<{ url: string; title: string | null; read: boolean }>;
  facts: { emails: string[]; phones: string[]; cvr: string | null; registry: { name?: string | null; industry?: string | null } | null };
  profile: BusinessProfile | null;
}

export interface WebsiteAnalysisResult {
  analysisId: string;
  website: string;
  profile: BusinessProfile;
  cvr: string | null;
  registryName: string | null;
}

interface Props {
  onDone: (result: WebsiteAnalysisResult | null) => void;
}

const POLL_MS = 2000;
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
const commaList = (text: string) => text.split(',').map((l) => l.trim()).filter(Boolean);

function SourceHint({ urls }: { urls?: string[] }) {
  const { t } = useI18n();
  if (!urls?.length) return null;
  return (
    <p className="text-xs text-muted-foreground truncate">
      {t('websiteStep.source')}{' '}
      {urls.map((u, i) => (
        <a key={u} href={u} target="_blank" rel="noreferrer" className="underline hover:text-foreground">
          {(() => { try { return new URL(u).pathname || '/'; } catch { return u; } })()}{i < urls.length - 1 ? ', ' : ''}
        </a>
      ))}
    </p>
  );
}

export function WebsiteAnalysisStep({ onDone }: Props) {
  const { t } = useI18n();
  const [website, setWebsite] = useState('');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisView | null>(null);
  const [draft, setDraft] = useState<BusinessProfile | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  const poll = (id: string) => {
    timer.current = setTimeout(async () => {
      try {
        const view = await invokeFunction<AnalysisView>('website-analysis', { body: { action: 'status', id } });
        setAnalysis(view);
        if (view.status === 'done' && view.profile) setDraft(view.profile);
        if (view.status === 'running') poll(id);
      } catch {
        poll(id);
      }
    }, POLL_MS);
  };

  const start = async () => {
    setStartError(null);
    setStarting(true);
    try {
      const res = await invokeFunction<{ id: string; website: string }>('website-analysis', { body: { action: 'start', website } });
      setAnalysis({
        id: res.id, website: res.website, status: 'running', progress: 5, progress_label: t('websiteStep.findingPages'),
        error_message: null, pages: [], facts: { emails: [], phones: [], cvr: null, registry: null }, profile: null,
      });
      poll(res.id);
    } catch (err) {
      setStartError(err instanceof Error ? err.message : t('websiteStep.startFailed'));
    } finally {
      setStarting(false);
    }
  };

  const restart = () => {
    clearTimeout(timer.current);
    setAnalysis(null);
    setDraft(null);
  };

  const skip = () => {
    clearTimeout(timer.current);
    onDone(null);
  };

  const confirm = () => {
    if (!analysis || !draft) return;
    onDone({
      analysisId: analysis.id,
      website: analysis.website,
      profile: draft,
      cvr: analysis.facts.cvr,
      registryName: analysis.facts.registry?.name ?? null,
    });
  };

  const set = <K extends keyof BusinessProfile>(key: K, value: BusinessProfile[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  const setService = (index: number, patch: Partial<ProfileService>) =>
    setDraft((d) => (d ? { ...d, services: d.services.map((s, i) => (i === index ? { ...s, ...patch } : s)) } : d));

  const missingLabels = (draft?.missing ?? []).map((f) => t(`websiteStep.fields.${f}`));

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-2xl">
        <CardHeader>
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
              {draft ? <Sparkles className="w-5 h-5 text-primary" /> : <Globe className="w-5 h-5 text-primary" />}
            </div>
            <CardTitle className="text-lg">{draft ? t('websiteStep.reviewTitle') : t('websiteStep.title')}</CardTitle>
          </div>
          <CardDescription>{draft ? t('websiteStep.reviewDesc') : t('websiteStep.desc')}</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {!analysis && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (website.trim()) start(); }}>
              <div className="space-y-2">
                <Label htmlFor="website">{t('websiteStep.websiteLabel')}</Label>
                <Input id="website" placeholder="firma.dk" value={website} autoFocus inputMode="url" autoComplete="url"
                  onChange={(e) => setWebsite(e.target.value)} />
                {startError && <p className="text-sm text-destructive" role="alert">{startError}</p>}
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
                <Button type="button" variant="ghost" onClick={skip}>{t('websiteStep.skip')}</Button>
                <Button type="submit" disabled={!website.trim() || starting}>
                  {starting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
                  {t('websiteStep.analyze')}
                </Button>
              </div>
            </form>
          )}

          {analysis?.status === 'running' && (
            <div className="space-y-3" aria-live="polite">
              <Progress value={analysis.progress} aria-label={t('websiteStep.progress')} />
              <p className="text-sm">{analysis.progress_label ?? t('websiteStep.findingPages')}</p>
              {analysis.pages.length > 0 && (
                <ul className="max-h-48 overflow-auto space-y-1 text-xs text-muted-foreground">
                  {analysis.pages.map((p) => (
                    <li key={p.url} className="flex items-center gap-2 truncate">
                      {p.read ? <Check className="w-3 h-3 text-primary shrink-0" /> : <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                      <span className="truncate">{p.title || p.url}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex justify-start">
                <Button type="button" variant="ghost" onClick={skip}>{t('websiteStep.skip')}</Button>
              </div>
            </div>
          )}

          {analysis?.status === 'failed' && (
            <div className="space-y-3">
              <p className="text-sm text-destructive" role="alert">{analysis.error_message ?? t('websiteStep.startFailed')}</p>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
                <Button type="button" variant="ghost" onClick={skip}>{t('websiteStep.skip')}</Button>
                <Button type="button" onClick={restart}>{t('websiteStep.tryAgain')}</Button>
              </div>
            </div>
          )}

          {analysis?.status === 'done' && draft && (
            <div className="space-y-4">
              <p className="text-xs text-muted-foreground">
                {t('websiteStep.readPages').replace('{count}', String(analysis.pages.filter((p) => p.read).length))}
                {analysis.facts.cvr ? ` · CVR ${analysis.facts.cvr}` : ''}
              </p>

              <div className="space-y-1">
                <Label htmlFor="wa-one-liner">{t('websiteStep.fields.one_liner')}</Label>
                <Input id="wa-one-liner" value={draft.one_liner ?? ''} onChange={(e) => set('one_liner', e.target.value || null)} />
                <SourceHint urls={draft.sources.one_liner} />
              </div>

              <div className="space-y-2">
                <Label>{t('websiteStep.fields.services')}</Label>
                {draft.services.map((s, i) => (
                  <div key={i} className="rounded-md border p-3 space-y-2">
                    <div className="flex gap-2">
                      <Input aria-label={t('websiteStep.serviceName')} value={s.name} onChange={(e) => setService(i, { name: e.target.value })} />
                      <Button type="button" variant="ghost" size="icon" aria-label={t('websiteStep.removeService')}
                        onClick={() => set('services', draft.services.filter((_, j) => j !== i))}>
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                    <Textarea aria-label={t('websiteStep.serviceDescription')} rows={2} value={s.description}
                      onChange={(e) => setService(i, { description: e.target.value })} />
                    <Input aria-label={t('websiteStep.servicePrice')} placeholder={t('websiteStep.servicePrice')} value={s.price_note ?? ''}
                      onChange={(e) => setService(i, { price_note: e.target.value || null })} />
                  </div>
                ))}
                {draft.services.length < 8 && (
                  <Button type="button" variant="outline" size="sm"
                    onClick={() => set('services', [...draft.services, { name: '', description: '', target_customers: '', price_note: null }])}>
                    <Plus className="w-4 h-4 mr-1" />{t('websiteStep.addService')}
                  </Button>
                )}
                <SourceHint urls={draft.sources.services} />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="wa-industries">{t('websiteStep.fields.target_industries')}</Label>
                  <Input id="wa-industries" value={draft.target_industries.join(', ')} onChange={(e) => set('target_industries', commaList(e.target.value))} />
                  <SourceHint urls={draft.sources.target_industries} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wa-roles">{t('websiteStep.fields.target_roles')}</Label>
                  <Input id="wa-roles" value={draft.target_roles.join(', ')} onChange={(e) => set('target_roles', commaList(e.target.value))} />
                  <SourceHint urls={draft.sources.target_roles} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wa-regions">{t('websiteStep.fields.target_regions')}</Label>
                  <Input id="wa-regions" value={draft.target_regions.join(', ')} onChange={(e) => set('target_regions', commaList(e.target.value))} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wa-tone">{t('websiteStep.fields.tone')}</Label>
                  <Input id="wa-tone" value={draft.tone ?? ''} onChange={(e) => set('tone', e.target.value || null)} />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="wa-pains">{t('websiteStep.fields.pain_points')}</Label>
                <Textarea id="wa-pains" rows={3} value={draft.pain_points.join('\n')} onChange={(e) => set('pain_points', lines(e.target.value))} />
                <p className="text-xs text-muted-foreground">{t('websiteStep.onePerLine')}</p>
              </div>

              <div className="space-y-1">
                <Label htmlFor="wa-usp">{t('websiteStep.fields.usp')}</Label>
                <Textarea id="wa-usp" rows={3} value={draft.usp.join('\n')} onChange={(e) => set('usp', lines(e.target.value))} />
                <SourceHint urls={draft.sources.usp} />
              </div>

              {missingLabels.length > 0 && (
                <p className="text-xs text-muted-foreground">{t('websiteStep.missing')} {missingLabels.join(', ')}</p>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
                <div className="flex gap-2">
                  <Button type="button" variant="ghost" onClick={skip}>{t('websiteStep.skip')}</Button>
                  <Button type="button" variant="ghost" onClick={restart}>{t('websiteStep.tryAgain')}</Button>
                </div>
                <Button type="button" onClick={confirm} disabled={draft.services.some((s) => !s.name.trim())}>
                  <Check className="w-4 h-4 mr-2" />{t('websiteStep.confirm')}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
