import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { savedStrategy, useCreateCallStrategy, type CallStrategy, type CallStrategyBlock } from '@/hooks/api/useCallStrategy';
import { getErrorMessage } from '@/lib/errors';
import { useI18n } from '@/lib/i18n';

/**
 * The call strategy for the lead being called: why this company, what to
 * open with, neutral questions with follow-ups, objections and when to stop.
 * It is a suggestion for the salesperson to read, never an instruction to call.
 */
export function CallStrategyPanel({ lead }: { lead: { id: string; ai_recommendation?: string | null } }) {
  const { t, locale } = useI18n();
  const create = useCreateCallStrategy();
  const [fresh, setFresh] = useState<{ leadId: string; strategy?: CallStrategy; blocked?: CallStrategyBlock } | null>(null);
  const current = fresh?.leadId === lead.id ? fresh : null;
  const strategy = current?.strategy ?? savedStrategy(lead.ai_recommendation);
  const blocked = current?.blocked;

  const run = () => create.mutate(lead.id, { onSuccess: (r) => setFresh({ leadId: lead.id, ...r }) });
  const button = (
    <Button size="sm" variant="outline" className="gap-1.5" onClick={run} disabled={create.isPending}>
      {create.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : strategy ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
      {strategy ? t('callStrategy.refresh') : t('callStrategy.create')}
    </Button>
  );

  return (
    <section className="mt-5 rounded-xl border border-workspace-surface-line p-4" aria-label={t('callStrategy.title')}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t('callStrategy.title')}</h3>
        {button}
      </div>

      {create.isError && <p className="mt-2 text-sm text-destructive">{getErrorMessage(create.error)}</p>}
      {blocked === 'protected' && <p className="mt-2 text-sm font-bold text-destructive">{t('callStrategy.blockedProtected')}</p>}
      {blocked === 'no_approved_offers' && (
        <p className="mt-2 text-sm">
          {t('callStrategy.noOffers')}{' '}
          <Link className="font-medium text-primary underline" to={`/${locale}/app/settings/company`}>{t('callStrategy.addOffers')}</Link>
        </p>
      )}
      {!strategy && !blocked && !create.isError && <p className="mt-2 text-sm text-muted-foreground">{t('callStrategy.empty')}</p>}

      {strategy && (
        <div className="mt-3 space-y-3 text-sm">
          {strategy.status === 'not_a_fit' && <p className="font-semibold text-warning">{t('callStrategy.notAFit')}</p>}
          {strategy.summary && <p>{strategy.summary}</p>}
          {strategy.why_company.length > 0 && (
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">{t('callStrategy.whyCompany')}</p>
              <ul className="ml-4 list-disc">{strategy.why_company.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
          )}
          {strategy.opening && (
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">{t('callStrategy.opening')}</p>
              <p className="italic">“{strategy.opening}”</p>
            </div>
          )}
          {strategy.questions.length > 0 && (
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">{t('callStrategy.questions')}</p>
              <ol className="ml-4 list-decimal space-y-1">
                {strategy.questions.map((q) => (
                  <li key={q.ask}>
                    <span className="font-medium">{q.ask}</span>
                    {q.if_yes && <span className="block text-xs text-muted-foreground">{t('callStrategy.ifYes')}: {q.if_yes}</span>}
                    {q.if_no && <span className="block text-xs text-muted-foreground">{t('callStrategy.ifNo')}: {q.if_no}</span>}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {strategy.objections.length > 0 && (
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">{t('callStrategy.objections')}</p>
              <ul className="space-y-1">
                {strategy.objections.map((o) => <li key={o.objection}><span className="font-medium">“{o.objection}”</span> → {o.answer}</li>)}
              </ul>
            </div>
          )}
          {strategy.stop_if.length > 0 && (
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">{t('callStrategy.stopIf')}</p>
              <ul className="ml-4 list-disc">{strategy.stop_if.map((s) => <li key={s}>{s}</li>)}</ul>
            </div>
          )}
          {strategy.unknowns.length > 0 && (
            <div>
              <p className="text-xs font-medium uppercase text-muted-foreground">{t('callStrategy.unknowns')}</p>
              <ul className="ml-4 list-disc">{strategy.unknowns.map((s) => <li key={s}>{s}</li>)}</ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {t(`callStrategy.next_${strategy.next_step}`)} · {t('callStrategy.reviewNote')}
            {strategy.offers.length > 0 && ` · ${t('callStrategy.offers')}: ${strategy.offers.join(', ')}`}
            {' · '}
            {strategy.learned_from
              ? t('callStrategy.learnedFrom').replace('{count}', String(strategy.learned_from))
              : t('callStrategy.learnedNothing')}
          </p>
        </div>
      )}
    </section>
  );
}
