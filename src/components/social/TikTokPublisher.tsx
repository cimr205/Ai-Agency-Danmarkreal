import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { invokeFunction } from '@/lib/functions';
import { explainError } from '@/lib/errors';
import { showError } from '@/lib/showError';
import { useI18n } from '@/lib/i18n';

const MAX_BYTES = 50 * 1024 * 1024;
const MUSIC = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const BRANDED = 'https://www.tiktok.com/legal/page/global/bc-policy/en';

type Status = { configured: boolean; connected: boolean; account?: string; audited?: boolean };
type Creator = {
  creator_nickname: string; creator_username: string; creator_avatar_url?: string; privacy_level_options: string[];
  comment_disabled: boolean; duet_disabled: boolean; stitch_disabled: boolean; max_video_post_duration_sec: number;
};
type Result = { status: string; failReason?: string | null };

const tiktok = <T,>(body: Record<string, unknown>) => invokeFunction<T>('tiktok', { body });
const DONE = ['PUBLISH_COMPLETE', 'FAILED', 'SEND_TO_USER_INBOX'];
const header = (value: unknown) => btoa(Array.from(new TextEncoder().encode(JSON.stringify(value)), (b) => String.fromCharCode(b)).join(''));

export function TikTokPublisher() {
  const { t } = useI18n();
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState(0);
  const [title, setTitle] = useState('');
  // TikTok requires that the user picks privacy; there is no default.
  const [privacy, setPrivacy] = useState('');
  const [allow, setAllow] = useState({ comment: false, duet: false, stitch: false });
  const [commercial, setCommercial] = useState({ on: false, yourBrand: false, brandedContent: false });
  const [isAigc, setIsAigc] = useState(false);
  const [postId, setPostId] = useState<string | null>(null);

  const status = useQuery({ queryKey: ['tiktok-status', profile?.company_id], queryFn: () => tiktok<Status>({ action: 'status' }), retry: false });
  const connected = !!status.data?.connected;
  const creator = useQuery({ queryKey: ['tiktok-creator', profile?.company_id, status.data?.account], enabled: connected, staleTime: 0, queryFn: () => tiktok<{ creator: Creator }>({ action: 'creator' }) });
  const info = creator.data?.creator;
  const audited = !!status.data?.audited;

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const connect = useMutation({
    mutationFn: () => tiktok<{ authorization_url: string }>({ action: 'start' }),
    onSuccess: (r) => window.location.assign(r.authorization_url),
    onError: (e) => showError(e, { module: 'tiktok' }),
  });
  const disconnect = useMutation({
    mutationFn: () => tiktok({ action: 'disconnect' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tiktok-status'] }),
    onError: (e) => showError(e, { module: 'tiktok' }),
  });

  const choice = {
    privacy: privacy || null, title, allowComment: allow.comment, allowDuet: allow.duet, allowStitch: allow.stitch,
    commercial, isAigc, durationSec: duration, consentShown: true,
  };

  // Kept in the browser until TikTok has answered, so that trying again after a
  // lost connection or a reload cannot post the same file twice.
  const attemptKey = file ? `tiktok-attempt:${profile?.company_id}:${status.data?.account}:${file.name}:${file.size}:${file.lastModified}` : '';

  const post = useMutation({
    mutationFn: () => {
      const id = localStorage.getItem(attemptKey) ?? crypto.randomUUID();
      localStorage.setItem(attemptKey, id);
      setPostId(id);
      return invokeFunction<Result>('tiktok', {
        body: file!,
        headers: { 'Content-Type': file!.type, 'x-tiktok-post': header({ postId: id, account: status.data?.account, choice }) },
      });
    },
    onError: (e) => showError(e, { module: 'tiktok' }),
  });

  const progress = useQuery({
    queryKey: ['tiktok-post', postId],
    enabled: !!postId && !post.isPending,
    queryFn: () => tiktok<Result>({ action: 'post_status', postId: postId! }),
    refetchInterval: (q) => (q.state.data && DONE.includes(q.state.data.status) ? false : 5000),
  });

  const result = progress.data ?? post.data;
  const finished = !!result && DONE.includes(result.status);
  useEffect(() => { if (finished && attemptKey) localStorage.removeItem(attemptKey); }, [finished, attemptKey]);

  if (status.isLoading) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />;
  if (status.isError) {
    // Only owners and admins may use it; others see nothing.
    if ((status.error as { status?: number }).status === 403) return null;
    return (
      <Card>
        <CardHeader><CardTitle className="text-base">TikTok</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-destructive">{explainError(status.error).message}</p>
          <Button variant="outline" size="sm" onClick={() => void status.refetch()}>{t('tiktok.retry')}</Button>
        </CardContent>
      </Card>
    );
  }

  const tooLong = !!info && duration > info.max_video_post_duration_sec;
  const commercialIncomplete = commercial.on && !commercial.yourBrand && !commercial.brandedContent;
  // An accepted post that has not failed must not be sent again.
  const sent = !!result && result.status !== 'FAILED';
  const ready = !!file && duration > 0 && !!privacy && !tooLong && !commercialIncomplete && !post.isPending && !sent;

  const toggle = (id: 'comment' | 'duet' | 'stitch', disabled: boolean) => (
    <div className="flex items-center gap-2" key={id}>
      <Switch id={`tt-${id}`} checked={allow[id]} disabled={disabled} onCheckedChange={(v) => setAllow({ ...allow, [id]: v })} />
      <Label htmlFor={`tt-${id}`}>{t(`tiktok.allow.${id}`)}</Label>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">TikTok</CardTitle>
        <CardDescription>{t('tiktok.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!status.data?.configured ? (
          <p className="text-sm text-muted-foreground">{t('tiktok.notConfigured')}</p>
        ) : !connected ? (
          <Button onClick={() => connect.mutate()} disabled={connect.isPending}>{t('tiktok.connect')}</Button>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              {info?.creator_avatar_url && <img src={info.creator_avatar_url} alt="" className="h-9 w-9 rounded-full" />}
              <p className="text-sm font-medium">{info ? `${t('tiktok.postingAs')} ${info.creator_nickname} (@${info.creator_username})` : ''}</p>
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>{t('tiktok.disconnect')}</Button>
            </div>
            {creator.isError && <p className="text-sm text-destructive">{explainError(creator.error).message}</p>}
            {info && (
              <div className="grid gap-4 md:grid-cols-[1fr_220px]">
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="tt-file">{t('tiktok.video')}</Label>
                    <Input
                      id="tt-file" type="file" accept="video/mp4,video/quicktime"
                      onChange={(e) => {
                        const next = e.target.files?.[0] ?? null;
                        setDuration(0); setPostId(null); post.reset();
                        setTitle(''); setPrivacy(''); setIsAigc(false);
                        setAllow({ comment: false, duet: false, stitch: false });
                        setCommercial({ on: false, yourBrand: false, brandedContent: false });
                        setFile(next && next.size <= MAX_BYTES ? next : null);
                        if (next && next.size > MAX_BYTES) showError(new Error(t('tiktok.tooBig')), { module: 'tiktok' });
                      }}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="tt-title">{t('tiktok.caption')}</Label>
                    <Textarea id="tt-title" rows={3} maxLength={2200} value={title} onChange={(e) => setTitle(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>{t('tiktok.privacy')}</Label>
                    <Select value={privacy} onValueChange={setPrivacy}>
                      <SelectTrigger aria-label={t('tiktok.privacy')}><SelectValue placeholder={t('tiktok.choose')} /></SelectTrigger>
                      <SelectContent>
                        {info.privacy_level_options.map((p) => (
                          <SelectItem key={p} value={p} disabled={(!audited && p !== 'SELF_ONLY') || (commercial.brandedContent && p === 'SELF_ONLY')}>{t(`tiktok.levels.${p}`)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {!audited && <p className="text-xs text-muted-foreground">{t('tiktok.unaudited')}</p>}
                  </div>
                  <div className="flex flex-wrap gap-4">
                    {toggle('comment', info.comment_disabled)}
                    {toggle('duet', info.duet_disabled)}
                    {toggle('stitch', info.stitch_disabled)}
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Switch id="tt-commercial" checked={commercial.on} onCheckedChange={(on) => setCommercial({ on, yourBrand: false, brandedContent: false })} />
                      <Label htmlFor="tt-commercial">{t('tiktok.commercial')}</Label>
                    </div>
                    {commercial.on && (
                      <div className="flex flex-wrap gap-4 pl-4">
                        <div className="flex items-center gap-2">
                          <Switch id="tt-own" checked={commercial.yourBrand} onCheckedChange={(v) => setCommercial({ ...commercial, yourBrand: v })} />
                          <Label htmlFor="tt-own">{t('tiktok.yourBrand')}</Label>
                        </div>
                        <div className="flex items-center gap-2">
                          <Switch id="tt-branded" checked={commercial.brandedContent} disabled={privacy === 'SELF_ONLY'} onCheckedChange={(v) => setCommercial({ ...commercial, brandedContent: v })} />
                          <Label htmlFor="tt-branded">{t('tiktok.brandedContent')}</Label>
                        </div>
                      </div>
                    )}
                    {commercialIncomplete && <p className="text-xs text-destructive">{t('tiktok.chooseCommercial')}</p>}
                    {commercial.on && (privacy === 'SELF_ONLY' || commercial.brandedContent) && <p className="text-xs text-muted-foreground">{t('tiktok.brandedPrivate')}</p>}
                    {commercial.brandedContent ? <p className="text-xs">{t('tiktok.labelPartnership')}</p>
                      : commercial.yourBrand && <p className="text-xs">{t('tiktok.labelPromotional')}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch id="tt-ai" checked={isAigc} onCheckedChange={setIsAigc} />
                    <Label htmlFor="tt-ai">{t('tiktok.aiLabel')}</Label>
                  </div>
                </div>
                <div className="space-y-2">
                  {preview && <video src={preview} controls className="w-full rounded-md border border-border" onLoadedMetadata={(e) => setDuration(Math.ceil(e.currentTarget.duration))} />}
                  {tooLong && <p className="text-xs text-destructive">{t('tiktok.tooLong')} ({info.max_video_post_duration_sec} s)</p>}
                </div>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {t('tiktok.consent')}{' '}
              {commercial.on && commercial.brandedContent && <><a className="underline" href={BRANDED} target="_blank" rel="noreferrer">Branded Content Policy</a>{' · '}</>}
              <a className="underline" href={MUSIC} target="_blank" rel="noreferrer">Music Usage Confirmation</a>
            </p>
            <Button onClick={() => post.mutate()} disabled={!ready}>
              {post.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('tiktok.post')}
            </Button>
            {(post.error as { code?: string } | null)?.code === 'unaudited_client_can_only_post_to_private_accounts' && <p className="text-sm text-destructive">{t('tiktok.privateAccount')}</p>}
            {progress.isError && <p className="text-sm text-destructive">{explainError(progress.error).message}</p>}
            {result && (
              <p className="text-sm" role="status">
                {result.status === 'FAILED' ? `${t('tiktok.failed')} ${result.failReason ?? ''}`
                  : result.status === 'PUBLISH_COMPLETE' ? t('tiktok.published')
                  : t('tiktok.processing')}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
