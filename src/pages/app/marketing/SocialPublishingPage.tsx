import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, ExternalLink, Instagram, Link2, Loader2, OctagonX, RefreshCw, Send, Sparkles, Unplug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useI18n } from '@/lib/i18n';
import { TikTokPublisher } from '@/components/social/TikTokPublisher';
import {
  blockedFrom, type BlockedReason, type SocialAccount, type SocialPlatform, type SocialPolicy, type SocialPost,
  useSocialCompose, useSocialConnect, useSocialPosts, useSocialPublish, useSocialStatus,
} from '@/hooks/api/useSocialPublishing';

const STATE_KEY = 'aad.social.oauth_state';
const ADMIN = ['owner', 'company_admin', 'system_admin'];
const APPROVER = ['owner', 'company_admin', 'manager', 'system_admin'];

function Blocked({ reasons }: { reasons: BlockedReason[] }) {
  const { t, locale } = useI18n();
  if (!reasons.length) return null;
  return (
    <Card className="border-destructive/40">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4 text-destructive" />{t('social.blockedTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-1 text-sm">
          {reasons.map((r, i) => (
            <li key={`${r.code}-${i}`}><Badge variant="outline" className="mr-2 font-mono text-xs">BLOCKED</Badge>{locale === 'da' ? r.da : r.en}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function onError(e: unknown, fallback: string, locale: string) {
  const reasons = blockedFrom(e);
  toast.error(reasons.length ? reasons.map((r) => (locale === 'da' ? r.da : r.en)).join(' ') : e instanceof Error ? e.message : fallback);
}

function PolicyEditor({ account, policy, canEdit }: { account: SocialAccount; policy?: SocialPolicy; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const publish = useSocialPublish();
  const [draft, setDraft] = useState<SocialPolicy | undefined>(policy);
  useEffect(() => setDraft(policy), [policy]);
  if (!draft) return null;
  const save = (patch: Partial<SocialPolicy>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    publish.mutate({ action: 'set_policy', social_account_id: account.id, ...patch }, { onError: (e) => onError(e, t('social.saveFailed'), locale) });
  };
  return (
    <div className="grid gap-3 rounded-md border border-border p-3 text-sm sm:grid-cols-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`auto-${account.id}`}>{t('social.autoMode')}</Label>
        <Switch id={`auto-${account.id}`} disabled={!canEdit} checked={draft.mode === 'auto'} onCheckedChange={(v) => save({ mode: v ? 'auto' : 'manual' })} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`pause-${account.id}`}>{t('social.paused')}</Label>
        <Switch id={`pause-${account.id}`} disabled={!canEdit} checked={draft.paused} onCheckedChange={(v) => save({ paused: v })} />
      </div>
      <div className="space-y-1">
        <Label>{t('social.maxPerDay')}</Label>
        <Input type="number" min={1} max={25} disabled={!canEdit} value={draft.max_posts_per_day} onChange={(e) => setDraft({ ...draft, max_posts_per_day: Number(e.target.value) })} onBlur={() => save({ max_posts_per_day: draft.max_posts_per_day })} />
      </div>
      <div className="space-y-1">
        <Label>{t('social.minGap')}</Label>
        <Input type="number" min={0} max={1440} disabled={!canEdit} value={draft.min_minutes_between_posts} onChange={(e) => setDraft({ ...draft, min_minutes_between_posts: Number(e.target.value) })} onBlur={() => save({ min_minutes_between_posts: draft.min_minutes_between_posts })} />
      </div>
      <div className="space-y-1">
        <Label>{t('social.quietHours')}</Label>
        <div className="flex gap-3">
          <Input type="time" disabled={!canEdit} value={draft.quiet_hours_start} onChange={(e) => setDraft({ ...draft, quiet_hours_start: e.target.value })} onBlur={() => save({ quiet_hours_start: draft.quiet_hours_start })} />
          <Input type="time" disabled={!canEdit} value={draft.quiet_hours_end} onChange={(e) => setDraft({ ...draft, quiet_hours_end: e.target.value })} onBlur={() => save({ quiet_hours_end: draft.quiet_hours_end })} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">
        {account.first_publish_approved_at ? t('social.autoUnlocked') : t('social.firstPublishNote')}
      </p>
    </div>
  );
}

function PostRow({ post, account, canApprove }: { post: SocialPost; account?: SocialAccount; canApprove: boolean }) {
  const { t, locale } = useI18n();
  const publish = useSocialPublish();
  const run = (action: string) => publish.mutate({ action, post_id: post.id, payload_hash: post.payload_hash }, {
    onSuccess: (r) => {
      const res = (r as { publish?: { outcome?: string; reason?: BlockedReason } }).publish ?? (r as { outcome?: string; reason?: BlockedReason });
      if (res?.outcome === 'blocked' && res.reason) toast.warning(locale === 'da' ? res.reason.da : res.reason.en);
      else toast.success(t('social.done'));
    },
    onError: (e) => onError(e, t('social.actionFailed'), locale),
  });
  const unverified = post.unverified_claims ?? [];
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Badge variant="secondary">{post.platform}</Badge>
        <span className="text-muted-foreground">@{account?.username ?? '—'}</span>
        <Badge variant={post.status === 'published' ? 'default' : post.status === 'failed' || post.status === 'blocked' ? 'destructive' : 'outline'}>{t(`social.status.${post.status}`)}</Badge>
        {post.scheduled_for && <span className="text-muted-foreground">{new Date(post.scheduled_for).toLocaleString(locale === 'da' ? 'da-DK' : locale === 'de' ? 'de-DE' : 'en-GB')}</span>}
        <span className="ml-auto font-mono text-xs text-muted-foreground">{post.model} · {post.prompt_version}</span>
      </div>
      <p className="whitespace-pre-wrap text-sm text-foreground">{post.caption}</p>
      {post.cta && <p className="text-sm font-medium text-foreground">{post.cta}</p>}
      {!!post.hashtags?.length && <p className="text-sm text-muted-foreground">{post.hashtags.join(' ')}</p>}
      {!!unverified.length && (
        <div className="rounded-md border border-destructive/40 p-2 text-xs">
          <p className="font-medium text-destructive">{t('social.unverifiedClaims')}</p>
          <ul className="list-disc pl-4">{unverified.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </div>
      )}
      {post.last_error && <p className="text-xs text-destructive">{post.last_error_code}: {post.last_error}</p>}
      <div className="flex flex-wrap gap-3">
        {canApprove && ['awaiting_approval', 'blocked', 'draft'].includes(post.status) && (
          <Button size="sm" onClick={() => run('approve')} disabled={publish.isPending}><CheckCircle2 className="mr-1 h-4 w-4" />{t('social.approvePublish')}</Button>
        )}
        {canApprove && post.status === 'approved' && (
          <Button size="sm" onClick={() => run('publish')} disabled={publish.isPending}><Send className="mr-1 h-4 w-4" />{t('social.publish')}</Button>
        )}
        {canApprove && ['failed', 'blocked'].includes(post.status) && (
          <Button size="sm" variant="outline" onClick={() => run('retry')} disabled={publish.isPending}><RefreshCw className="mr-1 h-4 w-4" />{t('social.retry')}</Button>
        )}
        {canApprove && ['draft', 'awaiting_approval', 'approved', 'failed', 'blocked'].includes(post.status) && (
          <Button size="sm" variant="ghost" onClick={() => run('cancel')} disabled={publish.isPending}>{t('social.cancel')}</Button>
        )}
        {post.external_url && (
          <Button size="sm" variant="link" asChild><a href={post.external_url} target="_blank" rel="noreferrer noopener"><ExternalLink className="mr-1 h-4 w-4" />{t('social.viewPost')}</a></Button>
        )}
      </div>
    </div>
  );
}

export default function SocialPublishingPage() {
  const { t, locale } = useI18n();
  const status = useSocialStatus();
  const posts = useSocialPosts();
  const connect = useSocialConnect();
  const compose = useSocialCompose();
  const publish = useSocialPublish();
  const [workspaceId, setWorkspaceId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [igMode, setIgMode] = useState<'instagram_login' | 'oauth'>('instagram_login');
  const [composeAccount, setComposeAccount] = useState('');
  const [assetId, setAssetId] = useState('');
  const [notes, setNotes] = useState('');
  const [ugcTools, setUgcTools] = useState<string[] | null>(null);

  const s = status.data;
  const roles = s?.roles ?? [];
  const isAdmin = roles.some((r) => ADMIN.includes(r));
  // The workspace mapping is the platform operator's task.
  const isOperator = roles.includes('system_admin');
  const canApprove = roles.some((r) => APPROVER.includes(r));
  const accounts = useMemo(() => (s?.accounts ?? []).filter((a) => a.status !== 'disconnected'), [s]);
  const accountById = useMemo(() => new Map((s?.accounts ?? []).map((a) => [a.id, a])), [s]);

  // UGCdrop OAuth return: ?ugcdrop=callback&code=…&state=…
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('ugcdrop') !== 'callback' || !q.get('code') || !q.get('state')) return;
    const code = q.get('code')!;
    const state = q.get('state')!;
    window.history.replaceState({}, '', window.location.pathname);
    connect.mutate({ action: 'ugcdrop_complete', code, state }, {
      onSuccess: () => toast.success(t('social.ugcdropConnected')),
      onError: (e) => onError(e, t('social.actionFailed'), locale),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startConnect = (platform: SocialPlatform) => {
    // Open the tab synchronously (popup blockers), then point it at the provider's official OAuth page.
    const tab = window.open('about:blank', '_blank');
    connect.mutate({ action: 'start', platform, connection_mode: platform === 'instagram' ? igMode : undefined }, {
      onSuccess: (r) => {
        const { authorization_url, state } = r as { authorization_url: string; state: string };
        sessionStorage.setItem(STATE_KEY, state);
        if (tab) {
          tab.opener = null;
          tab.location.href = authorization_url;
        } else window.location.assign(authorization_url);
      },
      onError: (e) => { tab?.close(); onError(e, t('social.actionFailed'), locale); },
    });
  };

  const finishConnect = () => {
    const state = sessionStorage.getItem(STATE_KEY);
    const body = state ? { action: 'complete', state } : { action: 'sync' };
    connect.mutate(body, {
      onSuccess: (r) => {
        sessionStorage.removeItem(STATE_KEY);
        toast.success(`${t('social.accountsSynced')}: ${(r as { accounts?: number }).accounts ?? 0}`);
        const skipped = (r as { skipped_over_limit?: number }).skipped_over_limit ?? 0;
        if (skipped) toast.warning(`${t('social.overLimit')}: ${skipped}`);
      },
      onError: (e) => onError(e, t('social.actionFailed'), locale),
    });
  };

  if (status.isLoading) return <div className="flex items-center gap-3 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t('social.loading')}</div>;
  if (status.error) {
    return <div className="space-y-6"><h1 className="text-2xl font-semibold text-foreground">{t('social.title')}</h1><Blocked reasons={blockedFrom(status.error)} /><p className="text-sm text-destructive">{(status.error as Error).message}</p><TikTokPublisher /></div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t('social.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('social.subtitle')}</p>
        </div>
        <Button
          variant={s?.settings.emergency_stop ? 'outline' : 'destructive'}
          disabled={s?.settings.emergency_stop ? !isAdmin : !canApprove}
          onClick={() => publish.mutate({ action: 'emergency_stop', on: !s?.settings.emergency_stop }, { onError: (e) => onError(e, t('social.actionFailed'), locale) })}
        >
          <OctagonX className="mr-1 h-4 w-4" />{s?.settings.emergency_stop ? t('social.emergencyOff') : t('social.emergencyOn')}
        </Button>
      </div>

      <Blocked reasons={s?.readiness.blocked ?? []} />

      <TikTokPublisher />

      {isAdmin && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t('social.setupTitle')}</CardTitle><CardDescription>{t('social.setupDescription')}</CardDescription></CardHeader>
          <CardContent className="space-y-6">
            {isOperator && (
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor="op-ws">{t('social.openpostWorkspace')}</Label>
                  <Input id="op-ws" placeholder={s?.openpost_workspace_id ?? 'ws_…'} value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="op-company">{t('social.companyIdOptional')}</Label>
                  <Input id="op-company" value={companyId} onChange={(e) => setCompanyId(e.target.value)} />
                </div>
                <Button variant="outline" disabled={!workspaceId || connect.isPending} onClick={() => connect.mutate({ action: 'set_workspace', openpost_workspace_id: workspaceId, company_id: companyId.trim() || undefined }, { onSuccess: () => toast.success(t('social.done')), onError: (e) => onError(e, t('social.actionFailed'), locale) })}>{t('social.save')}</Button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Badge variant={s?.ugcdrop?.status === 'connected' ? 'default' : 'outline'}>UGCdrop: {s?.ugcdrop?.status ?? t('social.notConnected')}</Badge>
              <Button variant="outline" size="sm" disabled={connect.isPending} onClick={() => connect.mutate({ action: 'ugcdrop_start' }, { onSuccess: (r) => window.location.assign((r as { authorization_url: string }).authorization_url), onError: (e) => onError(e, t('social.actionFailed'), locale) })}>
                <Link2 className="mr-1 h-4 w-4" />{t('social.connectUgcdrop')}
              </Button>
              {s?.ugcdrop?.status === 'connected' && (
                <Button variant="ghost" size="sm" onClick={() => connect.mutate({ action: 'ugcdrop_tools' }, { onSuccess: (r) => setUgcTools(((r as { tools: Array<{ name: string }> }).tools ?? []).map((x) => x.name)), onError: (e) => onError(e, t('social.actionFailed'), locale) })}>{t('social.showUgcdropTools')}</Button>
              )}
            </div>
            {ugcTools && <p className="font-mono text-xs text-muted-foreground">{ugcTools.join(', ') || '—'}</p>}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">{t('social.accountsTitle')}</CardTitle><CardDescription>{t('social.accountsDescription')} {t('social.accountCount')}: {accounts.length}/{s?.account_limit ?? 10}</CardDescription></CardHeader>
        <CardContent className="space-y-6">
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-3">
              <Select value={igMode} onValueChange={(v) => setIgMode(v as 'instagram_login' | 'oauth')}>
                <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="instagram_login">{t('social.igDirect')}</SelectItem>
                  <SelectItem value="oauth">{t('social.igViaFacebook')}</SelectItem>
                </SelectContent>
              </Select>
              <Button disabled={!s?.readiness.canConnect || connect.isPending} onClick={() => startConnect('instagram')}><Instagram className="mr-1 h-4 w-4" />{t('social.connectInstagram')}</Button>
              <Button disabled={!s?.readiness.canConnect || connect.isPending} onClick={() => startConnect('tiktok')}>{t('social.connectTiktok')}</Button>
              {(['facebook', 'linkedin', 'youtube', 'googlebusiness'] as const).map((p) => (
                <Button key={p} variant="outline" disabled={!s?.readiness.canConnect || connect.isPending} onClick={() => startConnect(p)}>{t(`social.connectMore.${p}`)}</Button>
              ))}
              <Button variant="outline" disabled={!s?.readiness.canConnect || connect.isPending} onClick={finishConnect}><RefreshCw className="mr-1 h-4 w-4" />{t('social.finishConnect')}</Button>
            </div>
          )}
          {!accounts.length && <p className="text-sm text-muted-foreground">{t('social.noAccounts')}</p>}
          {accounts.map((a) => (
            <div key={a.id} className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Badge variant="secondary">{a.platform}</Badge>
                <span className="font-medium text-foreground">@{a.username ?? a.id}</span>
                <Badge variant={a.status === 'connected' ? 'default' : 'destructive'}>{t(`social.accountStatus.${a.status}`)}</Badge>
                {isAdmin && (
                  <div className="ml-auto flex gap-3">
                    <Button size="sm" variant="ghost" onClick={() => connect.mutate({ action: 'disconnect', account_id: a.id, revoke: false }, { onError: (e) => onError(e, t('social.actionFailed'), locale) })}><Unplug className="mr-1 h-4 w-4" />{t('social.disconnect')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => connect.mutate({ action: 'disconnect', account_id: a.id, revoke: true }, { onError: (e) => onError(e, t('social.actionFailed'), locale) })}>{t('social.revoke')}</Button>
                  </div>
                )}
              </div>
              <PolicyEditor account={a} policy={s?.policies.find((p) => p.social_account_id === a.id)} canEdit={isAdmin} />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t('social.composeTitle')}</CardTitle><CardDescription>{t('social.composeDescription')}</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select value={composeAccount} onValueChange={setComposeAccount}>
              <SelectTrigger><SelectValue placeholder={t('social.chooseAccount')} /></SelectTrigger>
              <SelectContent>{accounts.filter((a) => a.status === 'connected' && (a.platform === 'instagram' || a.platform === 'tiktok')).map((a) => <SelectItem key={a.id} value={a.id}>{a.platform} · @{a.username ?? a.id}</SelectItem>)}</SelectContent>
            </Select>
            <Input placeholder={t('social.assetId')} value={assetId} onChange={(e) => setAssetId(e.target.value)} />
          </div>
          <Textarea placeholder={t('social.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
          <Button
            disabled={!s?.readiness.canCompose || !composeAccount || !assetId || compose.isPending}
            onClick={() => compose.mutate({ social_account_id: composeAccount, ugcdrop_asset_id: assetId, notes: notes || undefined }, {
              onSuccess: (r) => { setAssetId(''); setNotes(''); toast.success((r as { approval_required?: boolean }).approval_required ? t('social.awaitingApproval') : t('social.autoQueued')); },
              onError: (e) => onError(e, t('social.actionFailed'), locale),
            })}
          >
            {compose.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}{t('social.generate')}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{t('social.postsTitle')}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {posts.isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          {posts.data && !posts.data.length && <p className="text-sm text-muted-foreground">{t('social.noPosts')}</p>}
          {posts.data?.map((p) => <PostRow key={p.id} post={p} account={accountById.get(p.social_account_id)} canApprove={canApprove} />)}
        </CardContent>
      </Card>
    </div>
  );
}
