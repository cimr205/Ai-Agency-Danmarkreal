import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { UgcItem } from '@/hooks/api/useUgcCalendar';
import {
  errorCode, signedUrl, uploadOwnFile, useEngineAction, useEngineStatus, useUgcEngine,
  type Presenter, type RenderJob,
} from '@/hooks/api/useUgcEngine';
import { useAuth } from '@/hooks/useAuth';
import { useI18n } from '@/lib/i18n';
import { toWav } from '@/lib/toWav';

const ADMIN = ['owner', 'company_admin', 'system_admin'];
const APPROVER = [...ADMIN, 'manager'];
const KNOWN = [
  'ugc_forbidden', 'ugc_consent_missing', 'ugc_file_missing', 'ugc_upload_failed', 'ugc_over_budget', 'ugc_presenter_missing',
  'ugc_already_queued', 'ugc_not_approved', 'ugc_script_too_long', 'ugc_instagram_missing', 'recording_too_long', 'ugc_time_in_past', 'ugc_changed_meanwhile', 'ugc_video_not_ready', 'provider_not_configured',
];

function useFail() {
  const { t } = useI18n();
  return (e: unknown) => {
    const code = errorCode(e);
    toast.error(t(`ugc.engine.error.${KNOWN.includes(code) ? code : 'generic'}`));
  };
}

function Preview({ path, kind, label }: { path: string; kind: 'image' | 'video'; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void signedUrl(path).then((u) => live && setUrl(u));
    return () => { live = false; };
  }, [path]);
  if (!url) return null;
  return kind === 'image'
    ? <img src={url} alt={label} className="h-16 w-12 rounded object-cover" />
    : <video src={url} controls playsInline aria-label={label} className="max-h-96 w-56 rounded-md bg-black" />;
}

export function PresentersCard() {
  const { t } = useI18n();
  const { roles, user } = useAuth();
  const engine = useUgcEngine();
  const status = useEngineStatus();
  const action = useEngineAction();
  const fail = useFail();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const isAdmin = roles.some((r) => ADMIN.includes(r.role));
  const canApprove = roles.some((r) => APPROVER.includes(r.role));

  const addOwn = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const path = await uploadOwnFile(file);
      await action.mutateAsync({ rpc: 'ugc_add_own_presenter', args: { p_name: name.trim(), p_path: path, p_consent_text: t('ugc.engine.consent') } });
      setName(''); setFile(null); setConsent(false);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p: Presenter) => {
    try {
      await action.mutateAsync({ rpc: 'ugc_revoke_presenter', args: { p_id: p.id } });
      await action.mutateAsync({ action: 'erase_portrait', body: { presenter_id: p.id } });
    } catch (e) {
      fail(e);
    }
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{t('ugc.engine.presenters')}</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        {engine.data?.presenters.length
          ? (
            <ul className="flex flex-wrap gap-3">
              {engine.data.presenters.map((p) => (
                <li key={p.id} className="flex items-center gap-2 rounded-md border border-border p-2">
                  <Preview path={p.portrait_path} kind="image" label={p.name} />
                  <div>
                    <p className="font-medium">{p.name}</p>
                    <p className="text-xs text-muted-foreground">{t(`ugc.engine.source.${p.source}`)}</p>
                    {(isAdmin || p.owner_user_id === user?.id) && <Button variant="link" size="sm" className="h-auto p-0" onClick={() => remove(p)}>{t('ugc.engine.withdraw')}</Button>}
                  </div>
                </li>
              ))}
            </ul>
          )
          : <p className="text-muted-foreground">{t('ugc.engine.noPresenters')}</p>}

        <fieldset className="space-y-2">
          <legend className="font-medium">{t('ugc.engine.ownFace')}</legend>
          <Input aria-label={t('ugc.engine.presenterName')} placeholder={t('ugc.engine.presenterName')} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <Input type="file" accept="image/png,image/jpeg" aria-label={t('ugc.engine.photo')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <label className="flex gap-2"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{t('ugc.engine.consent')}</label>
          <Button size="sm" disabled={busy || !consent || !file || !name.trim()} onClick={addOwn}>{t('ugc.engine.addOwn')}</Button>
        </fieldset>

        {canApprove && (
          <fieldset className="space-y-2">
            <legend className="font-medium">{t('ugc.engine.aiFace')}</legend>
            <Input aria-label={t('ugc.engine.aiDescription')} placeholder={t('ugc.engine.aiDescription')} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
            <Button size="sm" variant="outline" disabled={!status.data?.engine_ready || !name.trim() || action.isPending}
              onClick={() => action.mutate({ action: 'generate_presenter', body: { name, description } }, { onError: fail })}>{t('ugc.engine.makeFace')}</Button>
          </fieldset>
        )}
      </CardContent>
    </Card>
  );
}

export function EngineSettingsCard() {
  const { t } = useI18n();
  const { roles } = useAuth();
  const engine = useUgcEngine();
  const status = useEngineStatus();
  const action = useEngineAction();
  const fail = useFail();
  const isAdmin = roles.some((r) => ADMIN.includes(r.role));
  const canApprove = roles.some((r) => APPROVER.includes(r.role));
  const isOperator = roles.some((r) => r.role === 'system_admin');
  const [trends, setTrends] = useState<string | null>(null);
  const [cap, setCap] = useState('');
  const options = engine.data?.options;
  const s = status.data;
  const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  const setOptions = (auto: boolean, notes: string) =>
    action.mutate({ rpc: 'ugc_set_options', args: { p_auto_publish: auto, p_trend_notes: notes } }, { onSuccess: () => setTrends(null), onError: fail });

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{t('ugc.engine.settings')}</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!s && <p role="status" className="text-muted-foreground">{t(status.isError ? 'ugc.engine.unavailable' : 'ugc.engine.loading')}</p>}
        {s && (
          <>
            <p>{t(s.engine_ready ? 'ugc.engine.ready' : 'ugc.engine.notReady')}</p>
            <p>{t('ugc.engine.budget').replace('{used}', usd(s.used_cents)).replace('{cap}', usd(s.cap_cents))}</p>
            {isOperator && (
              <div className="flex items-center gap-2">
                <Input type="number" min={0} className="w-32" aria-label={t('ugc.engine.newCap')} placeholder={t('ugc.engine.newCap')} value={cap} onChange={(e) => setCap(e.target.value)} />
                <Button size="sm" variant="outline" disabled={cap === ''} onClick={() => action.mutate({ rpc: 'ugc_set_budget', args: { p_cents: Math.round(Number(cap) * 100) } }, { onSuccess: () => setCap(''), onError: fail })}>{t('ugc.engine.setCap')}</Button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span>Instagram:</span>
              {s.instagram
                ? <Badge variant={s.instagram.expired ? 'destructive' : 'default'}>@{s.instagram.username}</Badge>
                : <span className="text-muted-foreground">{t(s.instagram_ready ? 'ugc.engine.notConnected' : 'ugc.engine.instagramMissing')}</span>}
              {isAdmin && s.instagram_ready && (
                <Button size="sm" variant="outline" onClick={() => action.mutate({ action: 'connect_start' }, { onSuccess: (r) => r?.url && window.location.assign(r.url), onError: fail })}>{t('ugc.engine.connect')}</Button>
              )}
              {isAdmin && s.instagram && <Button size="sm" variant="ghost" onClick={() => action.mutate({ action: 'disconnect' }, { onError: fail })}>{t('ugc.engine.disconnect')}</Button>}
            </div>
          </>
        )}
        {options && canApprove && (
          <>
            <div className="space-y-1">
              <div className="flex items-center gap-3">
                <Switch id="ugc-auto" disabled={!isAdmin} checked={options.auto_publish} onCheckedChange={(v) => setOptions(v, options.trend_notes)} />
                <Label htmlFor="ugc-auto">{t('ugc.engine.auto')}</Label>
              </div>
              <p className="text-xs text-muted-foreground">{t('ugc.engine.autoNote')}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ugc-trends">{t('ugc.engine.trends')}</Label>
              <Textarea id="ugc-trends" rows={3} maxLength={2000} placeholder={t('ugc.engine.trendsPlaceholder')} value={trends ?? options.trend_notes} onChange={(e) => setTrends(e.target.value)} />
              <Button size="sm" variant="outline" disabled={trends === null} onClick={() => setOptions(options.auto_publish, trends ?? '')}>{t('ugc.engine.saveTrends')}</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Voice, rendering, review and release for one calendar video. */
export function ItemVideo({ item }: { item: UgcItem }) {
  const { t } = useI18n();
  const { roles } = useAuth();
  const engine = useUgcEngine();
  const status = useEngineStatus();
  const action = useEngineAction();
  const fail = useFail();
  const [presenter, setPresenter] = useState('');
  const [caption, setCaption] = useState<string | null>(null);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const canApprove = roles.some((r) => APPROVER.includes(r.role));
  if (!engine.data) return null;
  const { presenters, jobs, posts } = engine.data;
  const job: RenderJob | undefined = [...jobs].reverse().find((j) => j.item_id === item.id && j.item_version === item.version && j.status !== 'cancelled');
  const post = job && posts.find((p) => p.job_id === job.id);
  const chosen = presenter || presenters.at(-1)?.id || '';

  const addVoice = async (file: File) => {
    try {
      const path = await uploadOwnFile(await toWav(file));
      await action.mutateAsync({ rpc: 'ugc_set_item_voice', args: { p_id: item.id, p_version: item.version, p_path: path, p_consent_text: t('ugc.engine.voiceConsent') } });
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      {(!job || job.status === 'failed') && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex w-full gap-2 text-xs"><input type="checkbox" checked={voiceConsent} onChange={(e) => setVoiceConsent(e.target.checked)} />{t('ugc.engine.voiceConsent')}</label>
          <Label className="text-xs">
            {t(item.voice_path ? 'ugc.engine.voiceAdded' : 'ugc.engine.voice')}
            <Input type="file" accept="audio/*" disabled={!voiceConsent} className="mt-1 w-64" onChange={(e) => e.target.files?.[0] && addVoice(e.target.files[0])} />
          </Label>
          {canApprove && item.status === 'approved' && (
            <>
              <select className="h-9 rounded-md border border-input bg-background px-2" aria-label={t('ugc.engine.presenters')} value={chosen} onChange={(e) => setPresenter(e.target.value)}>
                {presenters.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <Button size="sm" disabled={!status.data?.engine_ready || !chosen || action.isPending}
                onClick={() => action.mutate({ action: 'queue_render', body: { item_id: item.id, presenter_id: chosen } }, { onError: fail })}>{t('ugc.engine.makeVideo')}</Button>
            </>
          )}
        </div>
      )}
      {job && <p className="text-xs">{t(`ugc.engine.job.${job.status}`)}</p>}
      {job?.status === 'done' && job.output_path && <Preview path={job.output_path} kind="video" label={item.topic || t('ugc.engine.video')} />}
      {post && <p className="text-xs">{t(`ugc.engine.post.${post.status}`)}</p>}
      {canApprove && job?.status === 'done' && (!post || ['failed', 'cancelled'].includes(post.status)) && (
        <div className="space-y-2">
          <Textarea rows={2} maxLength={2000} aria-label={t('ugc.engine.caption')} placeholder={t('ugc.engine.caption')} value={caption ?? item.topic} onChange={(e) => setCaption(e.target.value)} />
          <Button size="sm" disabled={action.isPending} onClick={() => action.mutate({ rpc: 'ugc_approve_video', args: { p_job: job.id, p_caption: caption ?? item.topic } }, { onError: fail })}>{t('ugc.engine.release')}</Button>
        </div>
      )}
      {canApprove && post && ['scheduled', 'processing'].includes(post.status) && (
        <Button size="sm" variant="outline" onClick={() => action.mutate({ rpc: 'ugc_cancel_publication', args: { p_id: post.id } }, { onError: fail })}>{t('ugc.engine.cancelPost')}</Button>
      )}
    </div>
  );
}
