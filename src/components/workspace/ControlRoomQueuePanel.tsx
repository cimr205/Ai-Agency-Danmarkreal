import { Link } from 'react-router-dom';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Panel, PanelHeader } from '@/components/dashboard/cockpit';
import { useControlRoomQueue, KIND_HREF, QUEUE_KINDS, type QueueItem, type QueueKind } from '@/hooks/api/useControlRoomQueue';
import { formatMoney } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { useTr } from '@/lib/priorities/useTr';
import { cn } from '@/lib/utils';

const TITLED_KINDS: QueueKind[] = ['overdue_invoice', 'blocked_journey', 'workflow_failure'];
const SHOWN = 8;

const SEVERITY_DOT: Record<QueueItem['severity'], string> = {
  high: 'bg-destructive',
  medium: 'bg-primary',
  low: 'bg-muted-foreground/50',
};

export function ControlRoomQueuePanel({ base }: { base: string }) {
  const tr = useTr();
  const { locale } = useI18n();
  const tag = locale === 'da' ? 'da-DK' : locale === 'de' ? 'de-DE' : 'en-GB';
  const { data, isLoading, isError, refetch, isFetching } = useControlRoomQueue();

  const itemTitle = (i: QueueItem) => (TITLED_KINDS.includes(i.kind) ? tr(`controlRoomQueue.itemTitle.${i.kind}`, { title: i.title }) : i.title);
  const link = (href: string) => `${base}/${href.replace(/^\/+/, '')}`;

  return (
    <Panel>
      <PanelHeader eyebrow={tr('controlRoomQueue.eyebrow')} title={tr('controlRoomQueue.title')} />
      <p className="mt-2 px-1 text-sm text-muted-foreground">{tr('controlRoomQueue.intro')}</p>

      {isLoading ? (
        <div className="mt-5 space-y-2.5" data-testid="queue-loading">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-11 w-full rounded-2xl" />)}
        </div>
      ) : isError ? (
        <div role="alert" className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{tr('controlRoomQueue.error')}</span>
          <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />{tr('controlRoomQueue.retry')}
          </Button>
        </div>
      ) : !data || data.total === 0 ? (
        <div className="mt-5 flex items-center gap-3 rounded-2xl border border-border bg-card/60 p-4 text-sm text-muted-foreground">
          <Inbox className="h-4 w-4 shrink-0" />{tr('controlRoomQueue.empty')}
        </div>
      ) : (
        <>
          <div className="mt-5 flex flex-wrap gap-3">
            <span className="rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background tabular-nums">
              {tr('controlRoomQueue.total', { count: data.total })}
            </span>
            {QUEUE_KINDS.filter(k => data.counts[k] > 0).map(k => (
              <Link key={k} to={link(KIND_HREF[k])} data-testid={`queue-count-${k}`}
                className="rounded-full border border-border bg-card/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent">
                {tr(`controlRoomQueue.kind.${k}`)} <span className="ml-1 font-semibold tabular-nums">{data.counts[k]}</span>
              </Link>
            ))}
          </div>

          <ul className="mt-4 space-y-2">
            {data.items.slice(0, SHOWN).map(i => (
              <li key={`${i.kind}-${i.source_id}`}>
                <Link to={link(i.href)} className="flex items-center gap-3 rounded-2xl border border-border bg-card/70 px-3 py-3 transition-colors hover:bg-accent">
                  <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', SEVERITY_DOT[i.severity])} title={tr(`controlRoomQueue.severity.${i.severity}`)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{itemTitle(i)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {tr(`controlRoomQueue.kind.${i.kind}`)}
                      {i.kind === 'workflow_failure' && <> · {tr('controlRoomQueue.readOnly')}</>}
                    </span>
                  </span>
                  {i.amount != null && i.currency && (
                    <span className="text-sm font-semibold text-foreground tabular-nums">{formatMoney(i.currency, i.amount)}</span>
                  )}
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {new Date(i.created_at).toLocaleDateString(tag, { day: 'numeric', month: 'short' })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {data.total > Math.min(SHOWN, data.items.length) && (
            <p className="mt-3 px-1 text-xs text-muted-foreground">
              {tr('controlRoomQueue.showing', { shown: Math.min(SHOWN, data.items.length), total: data.total })}
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
