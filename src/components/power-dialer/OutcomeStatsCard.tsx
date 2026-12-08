import { useCallOutcomeStats } from '@/hooks/api/useCallOutcomeStats';
import { MIN_LEADS_FOR_RATE, rate, type OutcomeStats } from '@/lib/callOutcomeStats';
import { useI18n } from '@/lib/i18n';

/**
 * How calls to Lead Generation leads go compared with other leads, from the
 * outcomes salespeople register. A report to learn from, not proof of cause.
 */
export function OutcomeStatsCard() {
  const { t } = useI18n();
  const { data, isLoading, error } = useCallOutcomeStats(30);
  if (isLoading || error || !data) return null;

  const column = (label: string, s: OutcomeStats) => {
    const pct = (n: number) => {
      const r = rate(n, s);
      return r === null ? `${n}` : `${n} (${r} %)`;
    };
    return (
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-semibold uppercase text-workspace-surface-label">{label}</p>
        <p className="text-sm">{t('outcomeStats.leads')}: <span className="font-semibold">{s.leads}</span> · {t('outcomeStats.attempts')}: {s.attempts}</p>
        <p className="text-sm">{t('outcomeStats.interested')}: {pct(s.interested)}</p>
        <p className="text-sm">{t('outcomeStats.callback')}: {pct(s.callback)}</p>
        <p className="text-sm">{t('outcomeStats.notInterested')}: {pct(s.notInterested)}</p>
        <p className="text-sm">{t('outcomeStats.noAnswer')}: {pct(s.noAnswer)}</p>
      </div>
    );
  };

  const tooFew = data.stats.lead_gen.leads < MIN_LEADS_FOR_RATE || data.stats.other.leads < MIN_LEADS_FOR_RATE;
  return (
    <section className="border-b border-workspace-surface-line px-5 py-4 sm:px-7" aria-label={t('outcomeStats.title')}>
      <h3 className="text-sm font-semibold">{t('outcomeStats.title')}</h3>
      <div className="mt-2 flex flex-col gap-4 sm:flex-row">
        {column(t('outcomeStats.leadGen'), data.stats.lead_gen)}
        {column(t('outcomeStats.other'), data.stats.other)}
      </div>
      <p className="mt-2 text-xs text-workspace-surface-label">
        {tooFew ? t('outcomeStats.tooFew').replace('{n}', String(MIN_LEADS_FOR_RATE)) : t('outcomeStats.note')}
        {data.truncated && ` ${t('outcomeStats.truncated')}`}
      </p>
    </section>
  );
}
