import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { toast } from 'sonner';
import { Copy, Loader2, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { invokeFunction } from '@/lib/functions';
import { useI18n } from '@/lib/i18n';
import { extractFrames } from '@/lib/videoFrames';
import { blockedFrom, type BlockedReason } from '@/hooks/api/useSocialPublishing';
import { CONTENT_PLATFORMS, captionWithLink, type ContentPlatform, type ContentVariant } from '../../../../supabase/functions/_shared/contentEngine';

// content_campaigns is newer than the generated Database types.
const db = supabase as unknown as SupabaseClient;

const NAMES: Record<ContentPlatform, string> = {
  instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', tiktok: 'TikTok', youtube: 'YouTube', google_business: 'Google Business',
};
const TIKTOK_PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];
const YOUTUBE_PRIVACY = ['public', 'unlisted', 'private'];
/** OpenPost calls Google Business "googlebusiness". */
const accountPlatform = (p: ContentPlatform) => (p === 'google_business' ? 'googlebusiness' : p);

interface Campaign {
  id: string;
  title: string;
  keyword: string;
  offer_url: string | null;
  media_path: string | null;
  variants: Partial<Record<ContentPlatform, ContentVariant>>;
}
interface Account { id: string; platform: string; username: string | null; status: string }
interface PublishResult { outcome: string; reason?: BlockedReason; error?: string }
interface Post { platform: string; account_id: string; post_id: string; label: string }
interface Rule { id: string; platform: string; post_id: string; active: boolean; content_campaign_id: string | null }
interface Reply { id: string; platform: string; from_name: string | null; text: string; private_reply_sent_at: string | null; public_reply_sent_at: string | null; reply_queued_at: string | null; reply_error: string | null }

function postText(c: Campaign, platform: ContentPlatform, text: string) {
  const v = c.variants[platform];
  if (!v) return '';
  return [captionWithLink(text, platform, c.offer_url, c.id), v.hashtags.join(' ')].filter(Boolean).join('\n\n');
}

function PublishPanel({ campaign, platform, accounts, unsaved }: { campaign: Campaign; platform: ContentPlatform; accounts: Account[]; unsaved: boolean }) {
  const { t } = useI18n();
  const { locale = 'da' } = useParams();
  const qc = useQueryClient();
  const [accountId, setAccountId] = useState('');
  const [at, setAt] = useState('');
  const [title, setTitle] = useState(() => (campaign.variants.youtube?.text ?? '').split('\n')[0].slice(0, 100));
  const [privacy, setPrivacy] = useState('');
  const [allowComments, setAllowComments] = useState(false);
  const youtube = platform === 'youtube';
  const tiktok = platform === 'tiktok';

  const publish = useMutation({
    mutationFn: () => invokeFunction<{ result: PublishResult }>('content-campaign', {
      body: {
        action: 'publish', content_campaign_id: campaign.id, account_id: accountId,
        text: campaign.variants[platform]?.text, hashtags: campaign.variants[platform]?.hashtags,
        scheduled_for: at ? new Date(at).toISOString() : undefined,
        youtube_title: youtube ? title : undefined, privacy: privacy || undefined, allow_comments: allowComments,
      },
    }),
    onSuccess: ({ result }) => {
      if (result.outcome === 'blocked') toast.error(result.reason?.[locale === 'da' ? 'da' : 'en']);
      else if (result.outcome === 'failed') toast.error(result.error);
      else toast.success(t('contentEngine.sent'));
    },
    onError: (e: Error) => {
      // Fetch the current drafts, so a text changed by someone else is on the screen.
      void qc.invalidateQueries({ queryKey: ['content-campaigns'] });
      toast.error(blockedFrom(e)[0]?.[locale === 'da' ? 'da' : 'en'] ?? e.message);
    },
  });

  if (!accounts.length) {
    return <Link className="text-sm text-primary underline" to={`/${locale}/app/marketing/social`}>{t('contentEngine.connectAccount')}</Link>;
  }
  const privacyOptions = youtube ? YOUTUBE_PRIVACY : tiktok ? TIKTOK_PRIVACY : [];
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <Select value={accountId} onValueChange={setAccountId}>
        <SelectTrigger aria-label={t('contentEngine.account')}><SelectValue placeholder={t('contentEngine.account')} /></SelectTrigger>
        <SelectContent>{accounts.map((a) => <SelectItem key={a.id} value={a.id}>@{a.username ?? a.id}</SelectItem>)}</SelectContent>
      </Select>
      {youtube && <Input aria-label={t('contentEngine.videoTitle')} placeholder={t('contentEngine.videoTitle')} maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />}
      {!!privacyOptions.length && (
        <Select value={privacy} onValueChange={setPrivacy}>
          <SelectTrigger aria-label={t('contentEngine.visibility')}><SelectValue placeholder={t('contentEngine.visibility')} /></SelectTrigger>
          <SelectContent>{privacyOptions.map((o) => <SelectItem key={o} value={o}>{t(`contentEngine.privacy.${o}`)}</SelectItem>)}</SelectContent>
        </Select>
      )}
      {tiktok && (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={allowComments} onChange={(e) => setAllowComments(e.target.checked)} />{t('contentEngine.allowComments')}
          </label>
          <p className="text-xs text-muted-foreground">{t('contentEngine.tiktokConsent')}</p>
        </>
      )}
      <Label className="text-xs text-muted-foreground" htmlFor={`ce-at-${platform}`}>{t('contentEngine.scheduleAt')}</Label>
      <Input id={`ce-at-${platform}`} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
      <Button
        size="sm"
        disabled={unsaved || !accountId || publish.isPending || (youtube && !title.trim()) || (!!privacyOptions.length && !privacy)}
        onClick={() => publish.mutate()}
      >
        {publish.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
        {at ? t('contentEngine.approveSchedule') : t('contentEngine.approvePublish')}
      </Button>
    </div>
  );
}

function VariantCard({ campaign, platform, accounts }: { campaign: Campaign; platform: ContentPlatform; accounts: Account[] }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const saved = campaign.variants[platform]?.text ?? '';
  const [text, setText] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setText(saved);
  }
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await db.rpc('set_content_variant', { _id: campaign.id, _platform: platform, _text: text });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['content-campaigns'] }),
    onError: () => toast.error(t('contentEngine.failed')),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-base">{NAMES[platform]}</CardTitle>
        <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(postText(campaign, platform, text)); toast.success(t('contentEngine.copied')); }}>
          <Copy className="mr-1 h-4 w-4" />{t('contentEngine.copy')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <Textarea rows={8} aria-label={NAMES[platform]} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== saved && save.mutate()} />
        <p className="text-xs text-muted-foreground">{campaign.variants[platform]?.hashtags.join(' ')}</p>
        {/* Publishing uses the saved draft, so an edit must be saved (on blur) first. */}
        {campaign.media_path && <PublishPanel campaign={campaign} platform={platform} accounts={accounts} unsaved={text !== saved} />}
      </CardContent>
    </Card>
  );
}

function ReplyRule({ campaign }: { campaign: Campaign }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [postKey, setPostKey] = useState('');
  const [publicReply, setPublicReply] = useState(() => t('contentEngine.defaultPublic'));
  const [privateMessage, setPrivateMessage] = useState(() =>
    [t('contentEngine.defaultPrivate'), campaign.offer_url ? '{link}' : ''].filter(Boolean).join('\n'));

  const posts = useMutation({
    mutationFn: () => invokeFunction<{ posts: Post[] }>('content-campaign', { body: { action: 'posts' } }),
    onError: (e: Error) => toast.error(e.message),
  });
  const rules = useQuery({
    queryKey: ['content-rules', campaign.id],
    queryFn: async (): Promise<Rule[]> => {
      const { data, error } = await db.from('social_comment_campaigns').select('id, platform, post_id, active, content_campaign_id').eq('content_campaign_id', campaign.id);
      if (error) throw error;
      return (data ?? []) as Rule[];
    },
  });
  const run = useMutation({
    mutationFn: (body: Record<string, unknown>) => invokeFunction('content-campaign', { body }),
    onSuccess: () => { toast.success(t('contentEngine.saved')); void qc.invalidateQueries({ queryKey: ['content-rules', campaign.id] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const connectPage = useMutation({
    mutationFn: () => invokeFunction<{ authorization_url: string }>('meta-oauth-start', { body: { pages: true } }),
    onSuccess: (r) => window.location.assign(r.authorization_url),
    onError: (e: Error) => toast.error(e.message),
  });

  const chosen = posts.data?.posts.find((p) => `${p.platform}:${p.post_id}` === postKey);
  const choosePost = (key: string) => {
    setPostKey(key);
    // YouTube has no direct messages, so the default answer must not promise one.
    const youtube = key.startsWith('youtube:');
    const promise = t('contentEngine.defaultPublic');
    const open = [t('contentEngine.defaultPrivate'), campaign.offer_url ? '{link}' : ''].filter(Boolean).join(' ');
    if (youtube && publicReply === promise) setPublicReply(open);
    if (!youtube && publicReply === open) setPublicReply(promise);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('contentEngine.replyTitle')}</CardTitle>
        <CardDescription>{t('contentEngine.replyHint').replace('{keyword}', campaign.keyword)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={() => posts.mutate()} disabled={posts.isPending}>
            {posts.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{t('contentEngine.loadPosts')}
          </Button>
          <Button variant="ghost" onClick={() => connectPage.mutate()} disabled={connectPage.isPending}>{t('contentEngine.connectPage')}</Button>
        </div>
        {posts.data && !posts.data.posts.length && <p className="text-sm text-muted-foreground">{t('contentEngine.noPosts')}</p>}
        {!!posts.data?.posts.length && (
          <Select value={postKey} onValueChange={choosePost}>
            <SelectTrigger><SelectValue placeholder={t('contentEngine.choosePost')} /></SelectTrigger>
            <SelectContent>
              {posts.data.posts.map((p) => <SelectItem key={`${p.platform}:${p.post_id}`} value={`${p.platform}:${p.post_id}`}>{p.platform} · {p.label}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <div className={chosen?.platform === 'youtube' ? 'hidden' : 'space-y-1'}>
          <Label htmlFor="ce-private">{t('contentEngine.privateMessage')}</Label>
          <Textarea id="ce-private" rows={3} maxLength={1000} value={privateMessage} onChange={(e) => setPrivateMessage(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ce-public">{t('contentEngine.publicReply')}</Label>
          <Input id="ce-public" maxLength={500} value={publicReply} onChange={(e) => setPublicReply(e.target.value)} />
        </div>
        <Button
          disabled={!chosen || run.isPending || (!publicReply.trim() && (chosen.platform === 'youtube' || !privateMessage.trim()))}
          onClick={() => chosen && run.mutate({ action: 'rule', content_campaign_id: campaign.id, platform: chosen.platform, account_id: chosen.account_id, post_id: chosen.post_id, public_reply: publicReply, private_message: privateMessage })}
        >
          {t('contentEngine.activate')}
        </Button>
        {chosen?.platform === 'youtube' && <p className="text-xs text-muted-foreground">{t('contentEngine.youtubeHint')}</p>}
        {rules.data?.map((r) => (
          <div key={r.id} className="flex items-center gap-3 text-sm">
            <Badge variant={r.active ? 'default' : 'outline'}>{r.active ? t('contentEngine.active') : t('contentEngine.stopped')}</Badge>
            <span className="text-muted-foreground">{r.platform} · {r.post_id}</span>
            {r.active && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => run.mutate({ action: 'stop_rule', rule_id: r.id })}>{t('contentEngine.stop')}</Button>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export default function ContentEnginePage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [keyword, setKeyword] = useState('PRIS');
  const [offerUrl, setOfferUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const accounts = useQuery({
    queryKey: ['content-accounts'],
    queryFn: async (): Promise<Account[]> => {
      const { data, error } = await db.from('social_accounts').select('id, platform, username, status').eq('status', 'connected');
      if (error) throw error;
      return (data ?? []) as Account[];
    },
  });
  const campaigns = useQuery({
    queryKey: ['content-campaigns'],
    queryFn: async (): Promise<Campaign[]> => {
      const { data, error } = await db.from('content_campaigns').select('id, title, keyword, offer_url, media_path, variants').order('created_at', { ascending: false }).limit(20);
      if (error) throw error;
      return (data ?? []) as Campaign[];
    },
  });
  const replies = useQuery({
    queryKey: ['content-replies'],
    queryFn: async (): Promise<Reply[]> => {
      const { data, error } = await db.from('social_comment_events').select('id, platform, from_name, text, private_reply_sent_at, public_reply_sent_at, reply_queued_at, reply_error')
        .eq('intent', 'wants_offer').order('received_at', { ascending: false }).limit(20);
      if (error) throw error;
      return (data ?? []) as Reply[];
    },
    refetchInterval: 30_000,
  });

  const generate = useMutation({
    mutationFn: async () => {
      let mediaPath: string | undefined;
      if (file) {
        const { data: profile, error: profileError } = await db.from('profiles').select('company_id').eq('user_id', user!.id).single();
        if (profileError) throw profileError;
        mediaPath = `${profile.company_id}/${crypto.randomUUID()}.${file.name.split('.').pop()?.toLowerCase()}`;
        const { error } = await db.storage.from('content-media').upload(mediaPath, file, { contentType: file.type });
        if (error) throw error;
      }
      let frames: string[] | undefined;
      if (file?.type.startsWith('video/')) {
        // Not every browser can decode every video; the drafts then come from the description.
        frames = await extractFrames(file).catch(() => { toast.warning(t('contentEngine.noFrames')); return undefined; });
      }
      return invokeFunction<{ id: string }>('content-campaign', { body: { action: 'generate', title, brief, keyword, offer_url: offerUrl || undefined, media_path: mediaPath, frames } });
    },
    onSuccess: (r) => { setSelected(r.id); setTitle(''); setBrief(''); setFile(null); void qc.invalidateQueries({ queryKey: ['content-campaigns'] }); },
    onError: (e: Error) => toast.error(e.message || t('contentEngine.failed')),
  });

  const current = campaigns.data?.find((c) => c.id === selected) ?? campaigns.data?.[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{t('contentEngine.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('contentEngine.subtitle')}</p>
      </div>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="space-y-1">
            <Label htmlFor="ce-file">{t('contentEngine.file')}</Label>
            <Input key={file ? 'chosen' : 'empty'} id="ce-file" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <Input aria-label={t('contentEngine.name')} placeholder={t('contentEngine.name')} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea aria-label={t('contentEngine.brief')} placeholder={t('contentEngine.brief')} rows={4} maxLength={4000} value={brief} onChange={(e) => setBrief(e.target.value)} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="ce-keyword">{t('contentEngine.keyword')}</Label>
              <Input id="ce-keyword" maxLength={30} value={keyword} onChange={(e) => setKeyword(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ce-offer">{t('contentEngine.offerUrl')}</Label>
              <Input id="ce-offer" type="url" placeholder="https://" value={offerUrl} onChange={(e) => setOfferUrl(e.target.value)} />
            </div>
          </div>
          <Button disabled={!title.trim() || !brief.trim() || keyword.trim().length < 2 || generate.isPending} onClick={() => generate.mutate()}>
            {generate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}{t('contentEngine.generate')}
          </Button>
        </CardContent>
      </Card>

      {campaigns.error && <p className="text-sm text-destructive">{t('contentEngine.failed')}</p>}
      {!!campaigns.data?.length && (
        <div className="flex flex-wrap gap-3">
          {campaigns.data.map((c) => <Button key={c.id} size="sm" variant={c.id === current?.id ? 'default' : 'outline'} onClick={() => setSelected(c.id)}>{c.title}</Button>)}
        </div>
      )}

      {current && (
        <>
          <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
            {CONTENT_PLATFORMS.map((p) => (
              <VariantCard key={`${current.id}-${p}`} campaign={current} platform={p} accounts={(accounts.data ?? []).filter((a) => a.platform === accountPlatform(p))} />
            ))}
          </div>
          <ReplyRule key={current.id} campaign={current} />
        </>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">{t('contentEngine.leadsTitle')}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {replies.data && !replies.data.length && <p className="text-sm text-muted-foreground">{t('contentEngine.noLeads')}</p>}
          {replies.data?.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 text-sm">
              <Badge variant="secondary">{r.platform}</Badge>
              <span className="font-medium text-foreground">{r.from_name ?? '—'}</span>
              <span className="text-muted-foreground">{r.text}</span>
              <Badge className="ml-auto" variant={r.reply_error ? 'destructive' : 'outline'}>
                {r.reply_error ? t('contentEngine.replyFailed') : r.private_reply_sent_at || r.public_reply_sent_at ? t('contentEngine.replied') : r.reply_queued_at ? t('contentEngine.replyQueued') : t('contentEngine.notReplied')}
              </Badge>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
