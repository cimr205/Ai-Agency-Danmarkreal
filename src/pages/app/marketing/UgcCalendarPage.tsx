import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Check, Info, Loader2, Minus, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { EngineSettingsCard, ItemVideo, PresentersCard } from '@/components/marketing/UgcEngine';
import { errorCode, useEngineAction } from '@/hooks/api/useUgcEngine';
import { useAuth } from '@/hooks/useAuth';
import { type UgcItem, type UgcPlan, useUgcAction, useUgcCalendar, useUgcDraft } from '@/hooks/api/useUgcCalendar';
import { fromCopenhagenInput, toCopenhagenInput } from '@/lib/copenhagenTime';
import { AppError } from '@/lib/functions';
import { useI18n } from '@/lib/i18n';

const MANAGE = ['owner', 'company_admin', 'manager', 'system_admin'];
const COMPOSE = [...MANAGE, 'employee'];
const DEFAULT_PLAN: UgcPlan = { version: 0, videos_per_week: 3, post_days: [1, 2, 3, 4, 5, 6, 7], post_times: ['11:00', '17:00'], language: 'da', brief: '', paused: false };

function useSaveError() {
  const { t } = useI18n();
  return (e: unknown) => {
    const code = e instanceof Error ? e.message : '';
    const known = ['ugc_forbidden', 'ugc_time_in_past', 'ugc_changed_meanwhile', 'ugc_script_missing', 'ugc_time_taken'];
    toast.error(t(`ugc.error.${known.includes(code) ? code : 'generic'}`));
  };
}

function PlanEditor({ saved, canEdit }: { saved: UgcPlan | null; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const action = useUgcAction();
  const onError = useSaveError();
  const stored = saved ?? DEFAULT_PLAN;
  // null = not edited, so the form follows the stored plan. A draft remembers the version it began from.
  const [edited, setEdited] = useState<UgcPlan | null>(null);
  const plan = edited ?? stored;
  const conflict = edited !== null && edited.version !== stored.version;

  const times = new Set(plan.post_times);
  const duplicateTimes = times.size !== plan.post_times.length;
  const max = Math.min(14, plan.post_days.length * times.size);
  const set = (patch: Partial<UgcPlan>) => setEdited((p) => ({ ...(p ?? stored), ...patch }));
  // 2024-01-01 was a Monday.
  const dayName = (d: number) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, d)));

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{t('ugc.planTitle')}</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-1">
          <Label htmlFor="ugc-volume">{t('ugc.videosPerWeek')}</Label>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="icon" aria-label={t('ugc.fewer')} disabled={!canEdit || plan.videos_per_week <= 0} onClick={() => set({ videos_per_week: plan.videos_per_week - 1 })}><Minus className="h-4 w-4" /></Button>
            <Input id="ugc-volume" type="number" min={0} max={14} className="w-20 text-center" disabled={!canEdit} value={plan.videos_per_week}
              onChange={(e) => set({ videos_per_week: Math.max(0, Math.min(14, Math.trunc(Number(e.target.value) || 0))) })} />
            <Button type="button" variant="outline" size="icon" aria-label={t('ugc.more')} disabled={!canEdit || plan.videos_per_week >= 14} onClick={() => set({ videos_per_week: plan.videos_per_week + 1 })}><Plus className="h-4 w-4" /></Button>
          </div>
          {plan.videos_per_week > max && <p role="alert" className="text-xs text-destructive">{t('ugc.tooFewSlots').replace('{max}', String(max))}</p>}
        </div>

        <fieldset className="space-y-1">
          <legend className="font-medium">{t('ugc.days')}</legend>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <Button key={d} type="button" size="sm" aria-pressed={plan.post_days.includes(d)} variant={plan.post_days.includes(d) ? 'default' : 'outline'}
                disabled={!canEdit || (plan.post_days.length === 1 && plan.post_days.includes(d))}
                onClick={() => set({ post_days: plan.post_days.includes(d) ? plan.post_days.filter((x) => x !== d) : [...plan.post_days, d].sort() })}>
                {dayName(d)}
              </Button>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-1">
          <legend className="font-medium">{t('ugc.times')}</legend>
          <div className="flex flex-wrap items-center gap-2">
            {plan.post_times.map((time, i) => (
              <div key={i} className="flex items-center gap-1">
                <Input type="time" aria-label={`${t('ugc.time')} ${i + 1}`} className="w-32" disabled={!canEdit} value={time}
                  onChange={(e) => set({ post_times: plan.post_times.map((x, j) => (j === i ? e.target.value : x)) })} />
                {plan.post_times.length > 1 && canEdit && (
                  <Button type="button" variant="ghost" size="icon" aria-label={t('ugc.removeTime')} onClick={() => set({ post_times: plan.post_times.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
                )}
              </div>
            ))}
            {plan.post_times.length < 3 && canEdit && <Button type="button" variant="outline" size="sm" onClick={() => set({ post_times: [...plan.post_times, '12:00'] })}>{t('ugc.addTime')}</Button>}
          </div>
        </fieldset>

        <div className="space-y-1">
          <Label htmlFor="ugc-brief">{t('ugc.brief')}</Label>
          <Textarea id="ugc-brief" rows={3} maxLength={4000} disabled={!canEdit} value={plan.brief} placeholder={t('ugc.briefPlaceholder')} onChange={(e) => set({ brief: e.target.value })} />
        </div>

        <div className="flex items-center gap-3">
          <Switch id="ugc-paused" disabled={!canEdit} checked={plan.paused} onCheckedChange={(paused) => set({ paused })} />
          <Label htmlFor="ugc-paused">{t('ugc.paused')}</Label>
        </div>

        {duplicateTimes && <p role="alert" className="text-xs text-destructive">{t('ugc.duplicateTimes')}</p>}
        {conflict && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
            <span>{t('ugc.planConflict')}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => setEdited(null)}>{t('ugc.reload')}</Button>
          </div>
        )}

        {canEdit
          ? <Button disabled={action.isPending || conflict || duplicateTimes || plan.post_times.some((x) => !x)} onClick={() => action.mutate({ type: 'save_plan', plan }, { onSuccess: () => { setEdited(null); toast.success(t('ugc.saved')); }, onError })}>{t('ugc.save')}</Button>
          : <p className="text-muted-foreground">{t('ugc.planReadOnly')}</p>}
      </CardContent>
    </Card>
  );
}

function ItemRow({ item, canEdit, canApprove }: { item: UgcItem; canEdit: boolean; canApprove: boolean }) {
  const { t, locale } = useI18n();
  const action = useUgcAction();
  const onError = useSaveError();
  const [open, setOpen] = useState(false);
  // The version the editor was opened on; saving over a newer one is refused.
  const [openedVersion, setOpenedVersion] = useState(item.version);
  const stale = open && openedVersion !== item.version;
  const [topic, setTopic] = useState('');
  const [script, setScript] = useState('');
  const [when, setWhen] = useState('');
  const draft = useUgcDraft();
  const write = () => draft.mutate({ item_id: item.id, topic }, {
    onSuccess: (d) => { setTopic(d.topic); setScript(d.script); },
    onError: (e) => toast.error(t(e instanceof AppError && e.serverMessage === 'ai_limit' ? 'ugc.draftLimit' : 'ugc.draftFailed')),
  });
  const toggle = () => {
    setOpenedVersion(item.version);
    setTopic(item.topic);
    setScript(item.script);
    setWhen(toCopenhagenInput(item.scheduled_for));
    setOpen((v) => !v);
  };
  const date = new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Copenhagen', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(item.scheduled_for));
  const save = () => {
    const scheduled_for = fromCopenhagenInput(when);
    if (!scheduled_for) return onError(new Error('ugc_time_in_past'));
    action.mutate({ type: 'update_item', id: item.id, version: openedVersion, topic, script, scheduled_for }, { onSuccess: () => setOpen(false), onError });
  };
  return (
    <li className="rounded-md border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium tabular-nums">{date}</span>
        <Badge variant={item.status === 'approved' ? 'default' : 'outline'}>{t(`ugc.status.${item.status}`)}</Badge>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{item.topic || t('ugc.noTopic')}</span>
        {canEdit && <Button variant="outline" size="sm" aria-expanded={open} disabled={draft.isPending} onClick={toggle}>{t(open ? 'ugc.close' : 'ugc.edit')}</Button>}
        {canApprove && !open && item.status === 'scripted' && (
          <Button size="sm" disabled={action.isPending} onClick={() => action.mutate({ type: 'set_status', id: item.id, version: item.version, status: 'approved' }, { onError })}><Check className="mr-1 h-4 w-4" />{t('ugc.approve')}</Button>
        )}
        {canApprove && (
          <Button variant="ghost" size="icon" aria-label={t('ugc.remove')} disabled={action.isPending} onClick={() => action.mutate({ type: 'set_status', id: item.id, version: item.version, status: 'cancelled' }, { onError })}><Trash2 className="h-4 w-4" /></Button>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`when-${item.id}`}>{t('ugc.when')}</Label>
            <Input id={`when-${item.id}`} type="datetime-local" className="w-60" value={when} onChange={(e) => setWhen(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`topic-${item.id}`}>{t('ugc.topic')}</Label>
            <Input id={`topic-${item.id}`} maxLength={200} value={topic} disabled={draft.isPending} onChange={(e) => setTopic(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`script-${item.id}`}>{t('ugc.script')}</Label>
            <Textarea id={`script-${item.id}`} rows={5} maxLength={4000} value={script} disabled={draft.isPending} onChange={(e) => setScript(e.target.value)} />
          </div>
          {stale && <p role="alert" className="text-xs text-destructive">{t('ugc.itemConflict')}</p>}
          <p className="text-xs text-muted-foreground">{t('ugc.draftNote')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={draft.isPending} onClick={write}>
              {draft.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}{t('ugc.draft')}
            </Button>
            <Button size="sm" disabled={action.isPending || draft.isPending || stale} onClick={save}>{t('ugc.saveVideo')}</Button>
          </div>
        </div>
      )}
      {(item.status === 'approved' || item.status === 'scripted') && <ItemVideo item={item} />}
    </li>
  );
}

/** Instagram sends the person back here with ?code&state after they allow access. */
function useInstagramReturn() {
  const { t } = useI18n();
  const action = useEngineAction();
  const done = useRef(false);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const code = query.get('code');
    const state = query.get('state');
    if (!state || !code || done.current) return;
    done.current = true;
    window.history.replaceState({}, '', window.location.pathname);
    action.mutate({ action: 'connect_finish', body: { code, state } }, {
      onSuccess: () => toast.success(t('ugc.engine.connected')),
      onError: (e) => toast.error(`${t('ugc.engine.connectFailed')} (${errorCode(e)})`),
    });
  }, [action, t]);
}

export default function UgcCalendarPage() {
  const { t } = useI18n();
  const { roles } = useAuth();
  const canManage = roles.some((r) => MANAGE.includes(r.role));
  const canCompose = roles.some((r) => COMPOSE.includes(r.role));
  const calendar = useUgcCalendar(canCompose);
  useInstagramReturn();

  if (calendar.isLoading) return <Skeleton className="h-64 w-full rounded-2xl" />;
  if (calendar.isError || !calendar.data) {
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p className="text-destructive">{t('ugc.loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={() => calendar.refetch()}>{t('ugc.retry')}</Button>
      </div>
    );
  }
  const { plan, items } = calendar.data;
  return (
    <div className="space-y-6">
      <p className="flex gap-2 rounded-md border border-border p-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />{t('ugc.notGeneratingYet')}
      </p>
      <PlanEditor saved={plan} canEdit={canManage} />
      <PresentersCard />
      <EngineSettingsCard />
      <section aria-labelledby="ugc-calendar-title" className="space-y-3">
        <h2 id="ugc-calendar-title" className="text-base font-semibold">{t('ugc.calendarTitle')}</h2>
        {items.length === 0
          ? <p className="text-sm text-muted-foreground">{t('ugc.empty')}</p>
          : <ul className="space-y-2">{items.map((item) => <ItemRow key={item.id} item={item} canEdit={canCompose} canApprove={canManage} />)}</ul>}
      </section>
    </div>
  );
}
