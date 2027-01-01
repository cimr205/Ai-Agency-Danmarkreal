import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { invokeFunction } from "@/lib/functions";
import { supabase } from "@/integrations/supabase/client";
import { DollarSign, Eye, MousePointerClick, BarChart3, TrendingUp, CreditCard, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import { useCampaignAttribution } from "@/hooks/api/useMetaAdsData";
import { allRows } from "@/lib/allRows";

interface AdAccount {
  account_id: string;
  account_name: string | null;
  currency: string | null;
}

export function MetaOverviewKPIs() {
  const { t, locale } = useI18n();
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const { data: attribution } = useCampaignAttribution();

  const accountsQuery = useQuery({
    queryKey: ['meta-overview', 'accounts'],
    queryFn: async (): Promise<AdAccount[]> => {
      const { data, error } = await supabase.rpc("get_meta_connection_status");
      if (error) throw error;
      const status = data as unknown as { status?: string; ad_accounts?: AdAccount[] };
      return status.status === "connected" ? status.ad_accounts ?? [] : [];
    },
  });
  const accounts = accountsQuery.data ?? [];
  const selectedAccount = accounts.find(a => a.account_id === selectedAccountId) ?? accounts[0];
  const actId = selectedAccount?.account_id;
  const currency = selectedAccount?.currency || "DKK";

  const kpis = useQuery({
    queryKey: ['meta-overview', 'kpis', actId],
    enabled: !!actId,
    queryFn: async () => {
      const since = new Date(Date.now() - 30 * 86_400_000).toISOString().split("T")[0];
      const { data: account, error } = await supabase.from("meta_ad_accounts").select("id").eq("account_id", actId!).single();
      if (error) throw error;
      const rows = await allRows((from, to) => supabase.from("meta_daily_insights")
        .select("spend,impressions,clicks").eq("ad_account_id", account.id).gte("insight_date", since)
        .order("id").range(from, to));
      const totals = rows.reduce((acc, row) => ({
        spend: acc.spend + Number(row.spend || 0),
        impressions: acc.impressions + Number(row.impressions || 0),
        clicks: acc.clicks + Number(row.clicks || 0),
      }), { spend: 0, impressions: 0, clicks: 0 });
      const campaigns = await allRows((from, to) => supabase.from("meta_campaigns").select("id").eq("ad_account_id", account.id).order("id").range(from, to));
      return { ...totals, hasData: rows.length > 0, campaignIds: campaigns.map((c) => c.id) };
    },
  });
  const billing = useQuery({
    queryKey: ['meta-overview', 'billing', actId],
    enabled: !!actId,
    retry: false,
    queryFn: () => invokeFunction<{ outstanding: number | null }>("meta-manage", { body: { action: "billing", accountId: actId } }),
  });

  const data = kpis.data?.hasData ? kpis.data : null;
  const money = (value: number) => new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
  const count = (value: number) => new Intl.NumberFormat(locale).format(value);
  const revenue = attribution && kpis.data ? kpis.data.campaignIds.reduce((sum, id) => sum + (attribution[id]?.revenue ?? 0), 0) : null;
  const selectedLabel = selectedAccount?.account_name || selectedAccount?.account_id || t('metaAds.selectAccount');
  const loading = kpis.isFetching;

  const kpiDefs = [
    { label: t('metaAds.outstanding'), icon: CreditCard, value: billing.data?.outstanding != null ? money(billing.data.outstanding) : "–", highlight: true },
    { label: t('metaAds.spend30d'), icon: DollarSign, value: data ? money(data.spend) : "–" },
    { label: t('metaAds.impressions'), icon: Eye, value: data ? count(data.impressions) : "–" },
    { label: t('metaAds.clicks'), icon: MousePointerClick, value: data ? count(data.clicks) : "–" },
    { label: t('metaAds.avgCtr'), icon: BarChart3, value: data && data.impressions > 0 ? `${((data.clicks / data.impressions) * 100).toFixed(2)}%` : "–" },
    { label: t('metaAds.roas'), icon: TrendingUp, value: revenue !== null && data && data.spend > 0 ? `${(revenue / data.spend).toFixed(1)}x` : "–" },
  ];

  return (
    <div className="space-y-3">
      {(accountsQuery.isError || kpis.isError) && <p className="text-sm text-destructive">{t('metaAds.figuresLoadFailed')}</p>}
      {/* Account selector */}
      {accounts.length > 1 && (
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">{t('metaAds.adAccount')}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium",
                  "bg-muted hover:bg-muted/80 text-foreground transition-colors",
                  loading && "opacity-50 pointer-events-none"
                )}
              >
                {selectedLabel}
                <ChevronDown className="h-3 w-3 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {accounts.map((acc) => (
                <DropdownMenuItem
                  key={acc.account_id}
                  onClick={() => setSelectedAccountId(acc.account_id)}
                  className={cn(
                    "text-xs",
                    acc.account_id === actId && "bg-accent"
                  )}
                >
                  <span className="font-medium">{acc.account_name || acc.account_id}</span>
                  {acc.currency && (
                    <span className="ml-2 text-muted-foreground">({acc.currency})</span>
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {/* Overview — flowing stats strip, no boxes */}
      <div className={cn(
        "flex flex-wrap items-stretch gap-x-8 gap-y-4 py-4 border-y border-border/60",
        loading && "opacity-50 transition-opacity",
      )}>
        {kpiDefs.map((kpiItem, i) => (
          <div key={kpiItem.label} className="flex items-stretch gap-x-8">
            {i > 0 && <div className="hidden sm:block w-px bg-border/60" aria-hidden />}
            <div className="shrink-0">
              <div className="text-[11.5px] text-muted-foreground first-letter:uppercase">{kpiItem.label}</div>
              <div className="text-[19px] font-semibold tracking-tight tabular-nums mt-0.5">{kpiItem.value}</div>
              {kpiItem.highlight ? (
                <div className="flex items-center gap-3 mt-1">
                  <a
                    href={actId ? `https://business.facebook.com/ads/manager/account_settings/account_billing/?act=${actId}` : "https://business.facebook.com/billing"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-primary hover:underline"
                  >
                    {t('metaAds.addFunds')}
                  </a>
                </div>
              ) : (
                <p className="text-[10.5px] text-muted-foreground/60 mt-0.5">
                  {kpiItem.value === "–" ? t('metaAds.noDataYet') : t('metaAds.last30Days')}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
