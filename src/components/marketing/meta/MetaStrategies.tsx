import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AD_STRATEGIES } from '@/lib/adStrategies';
import { type DayRow, measure, MIN_RESULTS } from '../../../../supabase/functions/_shared/metaStrategies/rules';

const KEY = ['meta-strategies'];
const ERRORS = ['ads_owner_required', 'ads_forbidden', 'ads_consent_missing', 'ads_ceiling_missing', 'ads_campaign_unsupported', 'ads_changed_meanwhile'];
const NOTES = ['stopped', 'rules_changed', 'cooldown', 'stale_data', 'step_too_large', 'daily_ceiling', 'monthly_ceiling',
  'budget_changed_at_meta', 'not_active', 'reconnect_meta', 'meta_unreadable', 'meta_no_answer', 'not_applied'];
const money = (n: number) => `${new Intl.NumberFormat('da-DK', { maximumFractionDigits: 2 }).format(n)} kr.`;

async function load() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen' }).format(new Date());
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const [settings, configs, actions, campaigns, insights] = await Promise.all([
    supabase.from('meta_strategy_settings').select('*').maybeSingle(),
    supabase.from('meta_strategy_configs').select('*'),
    supabase.from('meta_strategy_actions').select('*').order('created_at', { ascending: false }).limit(50),
    supabase.from('meta_campaigns').select('meta_campaign_id,name,daily_budget,status,effective_status').order('name'),
    supabase.from('meta_daily_insights').select('campaign_id,insight_date,spend,actions').eq('level', 'ad').gte('insight_date', since)
      .order('insight_date', { ascending: false }).limit(1000),
  ]);
  for (const r of [settings, configs, actions, campaigns, insights]) if (r.error) throw r.error;
  return {
    today,
    settings: settings.data,
    configs: configs.data ?? [],
    actions: actions.data ?? [],
    campaigns: campaigns.data ?? [],
    insights: (insights.data ?? []) as unknown as Array<DayRow & { campaign_id: string }>,
    // the page shows at most this many rows; never present a part as the whole
    truncated: (insights.data?.length ?? 0) >= 1000,
  };
}
type Data = Awaited<ReturnType<typeof load>>;

function useStrategyAction() {
  const { t } = useI18n();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (run: () => PromiseLike<{ error: { message: string } | null }>) => {
      const { error } = await run();
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast({ title: t('metaStrategies.saved') });
      return client.invalidateQueries({ queryKey: KEY });
    },
    onError: (e: Error) => {
      const code = ERRORS.find((c) => e.message.includes(c));
      toast({ title: t(`metaStrategies.error.${code ?? 'generic'}`), variant: 'destructive' });
    },
  });
}

function Limits({ settings }: { settings: Data['settings'] }) {
  const { t } = useI18n();
  const action = useStrategyAction();
  const [daily, setDaily] = useState(String(settings?.daily_ceiling || ''));
  const [monthly, setMonthly] = useState(String(settings?.monthly_ceiling || ''));
  const [step, setStep] = useState(String(settings?.max_step ?? 50));
  const [auto, setAuto] = useState(settings?.auto_apply ?? false);
  const [consent, setConsent] = useState(settings?.auto_apply ?? false);
  const save = (enabled: boolean) => action.mutate(() => supabase.rpc('meta_strategy_save_settings', {
    p_enabled: enabled, p_auto: enabled && auto, p_daily: Number(daily) || 0, p_monthly: Number(monthly) || 0,
    p_max_step: Number(step) || 50, p_consent: consent,
  }));

  return (
    <Card className="border border-border/60 shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-[14px] font-medium">
          {t('metaStrategies.limits')}
          <Badge variant={settings?.enabled ? 'default' : 'secondary'}>{t(settings?.enabled ? 'metaStrategies.on' : 'metaStrategies.off')}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-3">
          {([['daily', daily, setDaily], ['monthly', monthly, setMonthly], ['step', step, setStep]] as const).map(([id, value, set]) => (
            <div key={id}>
              <Label htmlFor={`ads-${id}`}>{t(`metaStrategies.${id}`)}</Label>
              <Input id={`ads-${id}`} type="number" min="0" value={value} onChange={(e) => set(e.target.value)} />
            </div>
          ))}
        </div>
        <label className="flex gap-2"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />{t('metaStrategies.auto')}</label>
        {auto && (
          <label className="flex gap-2"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{t('metaStrategies.consent')}</label>
        )}
        <p className="text-xs text-muted-foreground">{t('metaStrategies.limitsNote')}</p>
        <div className="flex gap-2">
          <Button size="sm" disabled={action.isPending || (auto && !consent)} onClick={() => save(true)}>{t('metaStrategies.saveAndStart')}</Button>
          <Button size="sm" variant="destructive" disabled={action.isPending || !settings?.enabled} onClick={() => save(false)}>{t('metaStrategies.stop')}</Button>
        </div>
      </CardContent>
    </Card>
  );
}

function CampaignRules({ data }: { data: Data }) {
  const { t } = useI18n();
  const action = useStrategyAction();
  const [campaignId, setCampaignId] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [event, setEvent] = useState('');
  const [target, setTarget] = useState('');
  const [tracking, setTracking] = useState(false);
  const events = [...new Set(data.insights.filter((r) => r.campaign_id === campaignId)
    .flatMap((r) => (Array.isArray(r.actions) ? r.actions : []).map((a) => String((a as { action_type?: string }).action_type))))].sort();
  const pick = (id: string) => {
    const c = data.configs.find((x) => x.meta_campaign_id === id);
    setCampaignId(id);
    setChosen(c?.strategies ?? []);
    setEvent(c?.result_action ?? '');
    setTarget(c ? String(c.target_cpa) : '');
    setTracking(c?.tracking_confirmed ?? false);
  };

  return (
    <Card className="border border-border/60 shadow-none">
      <CardHeader className="pb-3"><CardTitle className="text-[14px] font-medium">{t('metaStrategies.choose')}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div>
          <Label htmlFor="ads-campaign">{t('metaStrategies.campaign')}</Label>
          <select id="ads-campaign" className="h-9 w-full rounded-md border bg-background px-2" value={campaignId} onChange={(e) => pick(e.target.value)}>
            <option value="">{t('metaStrategies.pickCampaign')}</option>
            {data.campaigns.map((c) => <option key={c.meta_campaign_id} value={c.meta_campaign_id}>{c.name}</option>)}
          </select>
        </div>
        <ul className="space-y-2">
          {AD_STRATEGIES.map((s) => (
            <li key={s.id} className="rounded-md border p-3">
              <label className="flex items-start gap-2">
                {s.automated && (
                  <input type="checkbox" className="mt-1" checked={chosen.includes(s.id)}
                    onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))} />
                )}
                <span>
                  <span className="font-medium">{t(`metaStrategies.strategy.${s.id}.name`)}</span>{' '}
                  <Badge variant="outline">{t(`metaStrategies.evidence.${s.evidence}`)}</Badge>{' '}
                  {!s.automated && <Badge variant="secondary">{t('metaStrategies.adviceOnly')}</Badge>}
                  <span className="block text-muted-foreground">{t(`metaStrategies.strategy.${s.id}.text`)}</span>
                  <a className="text-xs underline" href={s.source} target="_blank" rel="noreferrer">{t('metaStrategies.source')}</a>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="ads-event">{t('metaStrategies.result')}</Label>
            <select id="ads-event" className="h-9 w-full rounded-md border bg-background px-2" value={event} onChange={(e) => setEvent(e.target.value)}>
              <option value="">{t('metaStrategies.pickResult')}</option>
              {[...new Set([...(event ? [event] : []), ...events, 'lead', 'purchase'])].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div>
            <Label htmlFor="ads-target">{t('metaStrategies.target')}</Label>
            <Input id="ads-target" type="number" min="1" value={target} onChange={(e) => setTarget(e.target.value)} />
          </div>
        </div>
        <label className="flex gap-2"><input type="checkbox" checked={tracking} onChange={(e) => setTracking(e.target.checked)} />{t('metaStrategies.tracking')}</label>
        <Button size="sm" disabled={action.isPending || !campaignId || !event || !(Number(target) > 0)}
          onClick={() => action.mutate(() => supabase.rpc('meta_strategy_save_config', {
            p_meta_campaign_id: campaignId, p_strategies: chosen, p_result_action: event, p_target_cpa: Number(target), p_tracking_confirmed: tracking,
          }))}>
          {t('metaStrategies.saveRules')}
        </Button>
      </CardContent>
    </Card>
  );
}

function Results({ data }: { data: Data }) {
  const { t } = useI18n();
  const action = useStrategyAction();
  const name = (id: string) => data.campaigns.find((c) => c.meta_campaign_id === id)?.name ?? id;
  const rows = data.configs.map((c) => ({
    ...c, m: measure(data.insights.filter((r) => r.campaign_id === c.meta_campaign_id), c.result_action, data.today),
  }));
  // only compare campaigns that count the same thing and have enough of it
  const ranked = rows.filter((r) => r.m.results >= MIN_RESULTS && r.m.cpa !== null);
  const best = !data.truncated && ranked.length > 1 && ranked.every((r) => r.result_action === ranked[0].result_action)
    ? ranked.reduce((a, b) => (b.m.cpa! < a.m.cpa! ? b : a)) : null;
  const decide = (id: string, approve: boolean) =>
    action.mutate(() => supabase.rpc('meta_strategy_decide', { p_id: id, p_approve: approve }));

  return (
    <Card className="border border-border/60 shadow-none">
      <CardHeader className="pb-3"><CardTitle className="text-[14px] font-medium">{t('metaStrategies.results')}</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        {data.truncated && <p className="text-destructive">{t('metaStrategies.truncated')}</p>}
        <p>{best ? `${t('metaStrategies.best')}: ${name(best.meta_campaign_id)} (${money(best.m.cpa!)})` : t('metaStrategies.tooEarly')}</p>
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap justify-between gap-2 border-b py-1">
              <span>{name(r.meta_campaign_id)} · {r.strategies.map((s) => t(`metaStrategies.strategy.${s}.name`)).join(', ')}</span>
              <span className="text-muted-foreground">
                {money(r.m.spend)} · {r.m.results} {r.result_action} · {r.m.cpa === null ? '–' : money(r.m.cpa)}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t('metaStrategies.honest')}</p>

        <h3 className="font-medium">{t('metaStrategies.changes')}</h3>
        {!data.actions.length && <p className="text-muted-foreground">{t('metaStrategies.noChanges')}</p>}
        <ul className="space-y-2">
          {data.actions.map((a) => {
            const m = a.metrics as { spend?: number; results?: number; cpa?: number | null; from?: string; to?: string };
            return (
              <li key={a.id} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {name(a.meta_campaign_id)}: {a.kind === 'pause' ? t('metaStrategies.pause') : `${money(a.old_budget)} → ${money(a.new_budget ?? 0)}`}
                  </span>
                  <Badge variant="outline">{t(`metaStrategies.status.${a.status}`)}</Badge>
                </div>
                <p className="text-muted-foreground">
                  {t(`metaStrategies.strategy.${a.strategy}.name`)} · {m.from} – {m.to} · {money(m.spend ?? 0)} · {m.results ?? 0} {t('metaStrategies.resultsWord')} · {m.cpa == null ? '–' : money(m.cpa)}
                </p>
                {a.note && <p className="text-xs">{NOTES.includes(a.note) ? t(`metaStrategies.note.${a.note}`) : a.note}</p>}
                {a.status === 'proposed' && !data.settings?.auto_apply && (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" disabled={action.isPending} onClick={() => decide(a.id, true)}>{t('metaStrategies.approve')}</Button>
                    <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => decide(a.id, false)}>{t('metaStrategies.reject')}</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

export function MetaStrategies() {
  const { t } = useI18n();
  const { data, isLoading, isError } = useQuery({ queryKey: KEY, queryFn: load });
  if (isLoading) return <p className="text-sm text-muted-foreground">{t('metaStrategies.loading')}</p>;
  if (isError || !data) return <p className="text-sm text-destructive">{t('metaStrategies.error.generic')}</p>;
  return (
    <div className="space-y-6">
      <Limits settings={data.settings} />
      <CampaignRules data={data} />
      <Results data={data} />
    </div>
  );
}
