import { useParams } from "react-router-dom";
import { useMemo } from "react";
import { useClientGraph } from "@/hooks/useClientGraph";
import { ClientHeader } from "@/components/clients/ClientHeader";
import { ClientTimeline } from "@/components/clients/ClientTimeline";
import { ClientDeals } from "@/components/clients/ClientDeals";
import { ClientLedger } from "@/components/clients/ClientLedger";
import { ClientRelationshipBar } from "@/components/clients/ClientRelationshipBar";
import { ClientCompanyCard } from "@/components/clients/ClientCompanyCard";
import { danishCvr } from "@/lib/companyLookup";
import { ClientContextSidebar } from "@/components/clients/ClientContextSidebar";
import { LogActivityForm } from "@/components/clients/LogActivityForm";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/shared/ErrorState";
import { deriveClientSignals, buildAiSummary } from "@/lib/clientIntelligence";
import { useI18n } from "@/lib/i18n";

function SectionLabel({ children }: { children: string }) {
  return (
    <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground/50 mb-5">
      {children}
    </div>
  );
}

export default function ClientView() {
  const { id } = useParams();
  const { t } = useI18n();
  const { data, isLoading, error, refetch } = useClientGraph(id);

  const intelligence = useMemo(() => {
    if (!data) return null;
    const signals = deriveClientSignals(data);
    const summary = buildAiSummary({ customer: data.customer, stats: data.stats, signals });
    // null = no contact logged. It must read as exactly that, not as "active"
    // (measured from creation) or "inactive" (999 days).
    const lastTouchAt = data.stats.lastTouch ? new Date(data.stats.lastTouch).getTime() : NaN;
    const days = Number.isFinite(lastTouchAt) ? Math.max(0, Math.floor((Date.now() - lastTouchAt) / 86400000)) : null;
    return { signals, summary, daysSinceTouch: days };
  }, [data]);

  if (isLoading) {
    return (
      <div className="space-y-10">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-14 w-80" />
        <Skeleton className="h-32 max-w-3xl" />
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-12">
          <Skeleton className="h-96" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }
  if (error || !data || !intelligence) {
    return <ErrorState title={t('clientView.loadError')} onRetry={() => refetch()} bare />;
  }

  const { customer, timeline, stats, deals, invoices, quotes, payments } = data;
  const cvr = danishCvr(customer.vat_number, customer.country);

  return (
    <div className="space-y-16 pb-20">
      <ClientHeader customer={customer} stats={stats} />

      <ClientRelationshipBar
        customer={customer}
        summary={intelligence.summary}
        daysSinceTouch={intelligence.daysSinceTouch}
        pipelineValue={stats.pipelineValue}
        invoicedThisYear={stats.invoicedThisYear}
        invoicedThisYearOther={stats.invoicedThisYearOther}
        lastTouch={stats.lastTouch}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_260px] gap-x-16 gap-y-14">
        <section className="space-y-5">
          <SectionLabel>{t('clientView.timeline')}</SectionLabel>
          <LogActivityForm entityType="customer" entityId={customer.id} />
          <ClientTimeline events={timeline.slice(0, 60)} />
        </section>

        <aside className="lg:sticky lg:top-16 lg:self-start">
          <SectionLabel>{t('clientView.context')}</SectionLabel>
          <ClientContextSidebar signals={intelligence.signals} deals={deals} />
          {/* Keyed, so it closes when another client is opened. */}
          {cvr && <ClientCompanyCard key={customer.id} cvr={cvr} />}
        </aside>
      </div>

      {deals.length > 0 && (
        <section>
          <SectionLabel>{t('nav.deals')}</SectionLabel>
          <ClientDeals deals={deals} />
        </section>
      )}

      {(invoices.length > 0 || payments.length > 0 || quotes.length > 0) && (
        <section>
          <SectionLabel>{t('nav.finance')}</SectionLabel>
          <ClientLedger invoices={invoices} payments={payments} quotes={quotes} />
        </section>
      )}
    </div>
  );
}
