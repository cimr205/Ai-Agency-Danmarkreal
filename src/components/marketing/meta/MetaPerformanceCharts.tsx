import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BarChart3, Loader2 } from "lucide-react";
import { useState } from "react";
import { Area, AreaChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { useI18n } from "@/lib/i18n";
import { useMetaPerformance } from "@/hooks/api/useMetaAdsData";

export function MetaPerformanceCharts() {
  const { t, locale } = useI18n();
  const [period, setPeriod] = useState("30");
  const { data, isLoading, isError, refetch } = useMetaPerformance(Number(period));

  const count = (value: number) => new Intl.NumberFormat(locale).format(value);
  const day = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const hasData = !!data?.hasData;

  const placeholder = (
    <div className="h-full flex items-center justify-center rounded-lg bg-muted/40 border border-border/50">
      <div className="text-center px-3">
        {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
          : isError ? (
            <>
              <p className="text-[11px] text-destructive">{t('metaAds.figuresLoadFailed')}</p>
              <button type="button" className="text-[11px] underline mt-1" onClick={() => void refetch()}>{t('metaAds.retry')}</button>
            </>
          ) : (
            <>
              <BarChart3 className="h-6 w-6 text-muted-foreground/40 mx-auto mb-1" />
              <p className="text-[11px] text-muted-foreground/70">{t('metaAds.noDataYet')}</p>
            </>
          )}
      </div>
    </div>
  );

  return (
    <div className="rounded-2xl bg-card border border-border/60 p-5 min-w-0">
      <div className="flex items-center justify-between gap-2 mb-5">
        <span className="text-[13px] font-medium text-foreground truncate">{t('metaAds.performance')}</span>
        <Select value={period} onValueChange={setPeriod}>
          <SelectTrigger className="h-7 w-[112px] text-[11px] shrink-0" aria-label={t('metaManager.period')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">{t('metaAds.last7')}</SelectItem>
            <SelectItem value="14">{t('metaAds.last14')}</SelectItem>
            <SelectItem value="30">{t('metaAds.last30')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-baseline gap-8 mb-4 flex-wrap">
        <div className="min-w-0">
          <p className="text-[19px] font-semibold tracking-tight">{hasData ? count(data.clicks) : "–"}</p>
          <p className="text-[11px] text-muted-foreground truncate">{t('metaAds.clicks')}</p>
        </div>
        <div className="min-w-0">
          <p className="text-[19px] font-semibold tracking-tight">{hasData ? count(data.conversions) : "–"}</p>
          <p className="text-[11px] text-muted-foreground truncate">{t('metaAds.conversions')}</p>
        </div>
      </div>
      <div className="h-28">
        {hasData ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data.days} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
              <XAxis dataKey="date" tickFormatter={day} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} minTickGap={24} />
              <Tooltip labelFormatter={day} contentStyle={{ fontSize: 11 }} />
              <Line type="monotone" dataKey="clicks" name={t('metaAds.clicks')} stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="conversions" name={t('metaAds.conversions')} stroke="hsl(var(--success))" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        ) : placeholder}
      </div>

      <div className="h-px bg-border/50 my-5" />

      <p className="text-[11.5px] text-muted-foreground mb-3">
        {t('metaAds.spendTrend')}{data?.currency ? ` (${data.currency})` : ""}
      </p>
      <div className="h-24">
        {hasData ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.days} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
              <XAxis dataKey="date" hide />
              <Tooltip labelFormatter={day} contentStyle={{ fontSize: 11 }} />
              <Area type="monotone" dataKey="spend" name={t('metaManager.spend')} stroke="hsl(var(--primary))" fill="hsl(var(--primary) / 0.12)" />
            </AreaChart>
          </ResponsiveContainer>
        ) : placeholder}
      </div>

      <div className="flex items-center gap-4 mt-3">
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-primary" />
          <span className="text-[10.5px] text-muted-foreground">{t('metaAds.clicks')}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-success" />
          <span className="text-[10.5px] text-muted-foreground">{t('metaAds.conversions')}</span>
        </div>
      </div>
    </div>
  );
}
