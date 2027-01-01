import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, TrendingUp, TrendingDown, Minus, Megaphone, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { useMetaCampaigns, useCampaignAttribution } from "@/hooks/api/useMetaAdsData";

export function MetaCampaignsTable({ compact }: { compact?: boolean }) {
  const { t, locale } = useI18n();
  const money = (value: number, currency: string | null) =>
    new Intl.NumberFormat(locale, currency ? { style: 'currency', currency } : { maximumFractionDigits: 2 }).format(value);
  // Meta sends identifiers; an unknown one is shown readably instead of as a missing key.
  const label = (group: string, value: string | null) => {
    if (!value) return '—';
    const key = `metaAds.${group}.${value}`;
    const text = t(key);
    return text === key ? value.toLowerCase().replace(/_/g, ' ') : text;
  };
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const { data: campaigns = [], isLoading, isError, refetch } = useMetaCampaigns();
  const { data: attribution } = useCampaignAttribution();

  const filtered = useMemo(() => campaigns.filter((c) => {
    const matchesSearch = c.name.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === "all" || (c.effectiveStatus ?? c.status ?? "").toLowerCase() === statusFilter;
    return matchesSearch && matchesStatus;
  }), [campaigns, search, statusFilter]);

  return (
    <Card className="border border-border/60 shadow-none">
      <CardHeader className="pb-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <CardTitle className="text-[14px] font-medium">{t('metaAds.campaigns')}</CardTitle>
          {!compact && (
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input placeholder={t('metaAds.searchCampaigns')} value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8 h-8 w-48 text-sm" />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-8 w-32 text-sm">
                  <SelectValue placeholder={t('metaAds.status')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('metaAds.allStatus')}</SelectItem>
                  <SelectItem value="active">{t('metaAds.active')}</SelectItem>
                  <SelectItem value="paused">{t('metaAds.paused')}</SelectItem>
                  <SelectItem value="completed">{t('metaAds.completed')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-xs">{t('metaAds.campaign')}</TableHead>
                <TableHead className="text-xs">{t('metaAds.status')}</TableHead>
                {!compact && <TableHead className="text-xs">{t('metaAds.objective')}</TableHead>}
                <TableHead className="text-xs text-right">{t('metaAds.spend')}</TableHead>
                <TableHead className="text-xs text-right">{t('metaAds.ctr')}</TableHead>
                <TableHead className="text-xs text-right">{t('metaAds.cpc')}</TableHead>
                <TableHead className="text-xs text-right">{t('metaAds.conv')}</TableHead>
                {!compact && <TableHead className="text-xs text-right">{t('metaAds.leads')}</TableHead>}
                {!compact && <TableHead className="text-xs text-right">{t('metaAds.won')}</TableHead>}
                <TableHead className="text-xs text-right">{t('metaAds.revenue')}</TableHead>
                <TableHead className="text-xs text-right">{t('metaAds.roas')}</TableHead>
                <TableHead className="text-xs text-center">{t('metaAds.trend')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={compact ? 9 : 12} className="text-center py-12">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto" />
                  </TableCell>
                </TableRow>
              ) : isError ? (
                <TableRow>
                  <TableCell colSpan={compact ? 9 : 12} className="text-center py-12">
                    <p className="text-sm text-destructive mb-2">{t('metaAds.campaignsLoadFailed')}</p>
                    <Button size="sm" variant="outline" onClick={() => void refetch()}>{t('metaAds.retry')}</Button>
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={compact ? 9 : 12} className="text-center py-12">
                    <div className="flex flex-col items-center">
                      <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center mb-2">
                        <Megaphone className="h-5 w-5 text-muted-foreground" />
                      </div>
                      <p className="text-sm font-medium text-foreground">{t('metaAds.noCampaignsYet')}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{t('metaAds.createFirstCampaign')}</p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((c) => {
                  const attr = attribution?.[c.id];
                  const roas = attr && c.spend > 0 ? attr.revenue / c.spend : null;
                  return (
                  <TableRow key={c.id}>
                    <TableCell className="text-sm font-medium">{c.name}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{label('campaignStatus', c.effectiveStatus ?? c.status)}</Badge>
                    </TableCell>
                    {!compact && <TableCell className="text-sm text-muted-foreground">{label('objectives', c.objective)}</TableCell>}
                    <TableCell className="text-sm text-right">{money(c.spend, c.currency)}</TableCell>
                    <TableCell className="text-sm text-right">{c.ctr.toFixed(2)}%</TableCell>
                    <TableCell className="text-sm text-right">{money(c.cpc, c.currency)}</TableCell>
                    <TableCell className="text-sm text-right">{c.conversions}</TableCell>
                    {!compact && <TableCell className="text-sm text-right text-muted-foreground">{attr?.leads ?? 0}</TableCell>}
                    {!compact && <TableCell className="text-sm text-right text-muted-foreground">{attr?.won ?? 0}</TableCell>}
                    <TableCell className="text-sm text-right">{attr && attr.revenue > 0 ? money(attr.revenue, 'DKK') : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-sm text-right">{roas !== null ? `${roas.toFixed(1)}x` : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-center">
                      {c.trend === 'up' ? <TrendingUp className="h-3.5 w-3.5 text-emerald-500 mx-auto" /> :
                       c.trend === 'down' ? <TrendingDown className="h-3.5 w-3.5 text-destructive mx-auto" /> :
                       <Minus className="h-3.5 w-3.5 text-muted-foreground mx-auto" />}
                    </TableCell>
                  </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
