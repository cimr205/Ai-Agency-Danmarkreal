import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Copy, Download, Eye, Loader2, Pencil, Target, Trash2 } from "lucide-react";
import { invokeFunction } from "@/lib/functions";
import { showError } from "@/lib/showError";
import { useI18n } from "@/lib/i18n";
import { explainError } from "@/lib/errors";
import { useCanManageAds } from "@/hooks/useCanManageAds";
import { MetaProfit } from "./MetaProfit";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { MetaDailyChart } from "./MetaDailyChart";
import { AdSetTargetingDialog } from "./AdSetTargetingDialog";
import { useCampaignAttribution, useMetaCampaigns } from "@/hooks/api/useMetaAdsData";

type Level = "campaign" | "adset" | "ad";
type Row = {
  id: string; name: string; status: string; effectiveStatus: string; campaignId: string; adSetId: string | null;
  objective: string | null; dailyBudget: number | null; lifetimeBudget: number | null; endTime: string | null; thumbnailUrl: string | null;
  spend: number; impressions: number; reach: number; clicks: number; ctr: number; cpc: number; cpm: number; frequency: number;
  leads: number; purchases: number; linkClicks: number;
};
type Segment = Pick<Row, "spend" | "impressions" | "reach" | "clicks" | "ctr" | "cpc" | "leads" | "purchases"> & { segment: string };
type Account = { account_id: string; account_name: string | null; currency: string | null };
type Confirm = { row: Row; kind: "activate" | "delete" };
type Figures = Pick<Row, "spend" | "reach" | "ctr" | "leads">;
type Daily = { days: (Figures & { date: string })[]; total: Figures };
export type MetaTool = "connections" | "copy" | "media";

const TILES = ["spend", "reach", "ctr", "leads", "cpl"] as const;
type Metric = typeof TILES[number];
/** null when there is nothing to divide by, which is not the same as zero. */
const figure = (f: Figures, m: Metric): number | null => (m === "cpl" ? (f.leads > 0 ? f.spend / f.leads : null) : f[m]);
const pill = "h-9 w-auto gap-1.5 rounded-[12px] border-[#0A0A0A]/10 bg-white px-2.5 text-[13px] font-semibold text-[#0A0A0A]";

const PRESETS = ["today", "yesterday", "last_7d", "last_14d", "last_30d", "last_90d", "this_month", "last_month", "maximum"];
const BREAKDOWNS = ["age", "gender", "country", "publisher_platform", "platform_position", "impression_device"];
const FORMATS = ["DESKTOP_FEED_STANDARD", "MOBILE_FEED_STANDARD", "INSTAGRAM_STANDARD", "INSTAGRAM_STORY"];
const manage = <T,>(body: Record<string, unknown>) => invokeFunction<T>("meta-manage", { body });

function download(name: string, rows: (string | number | null)[][]) {
  // A leading =, +, - or @ would be run as a formula by spreadsheet programs.
  const cell = (v: string | number | null) => {
    const s = String(v ?? "");
    return `"${(typeof v === "string" && /^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(";")).join("\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function MetaAdsManager({ onCreate, onTool }: { onCreate: () => void; onTool: (tool: MetaTool) => void }) {
  const { t, locale } = useI18n();
  const { profile } = useAuth();
  const queryClient = useQueryClient();
  const canManage = useCanManageAds();
  const [accountId, setAccountId] = useState("");
  const [level, setLevel] = useState<Level>("campaign");
  const [report, setReport] = useState(false);
  const [metric, setMetric] = useState<Metric>("leads");
  const [selected, setSelected] = useState("");
  const [parent, setParent] = useState<{ level: Level; id: string; name: string } | null>(null);
  const [preset, setPreset] = useState("last_30d");
  const [breakdown, setBreakdown] = useState("age");
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [editing, setEditing] = useState<{ row: Row; name: string; budget: string } | null>(null);
  const [preview, setPreview] = useState<{ row: Row; format: string } | null>(null);

  const [targeting, setTargeting] = useState<Row | null>(null);

  const accounts = useQuery({
    queryKey: ["meta-manage-accounts", profile?.company_id],
    queryFn: () => manage<{ connected: boolean; accounts: Account[] }>({ action: "accounts" }),
  });
  const list = accounts.data?.accounts ?? [];
  const account = list.find((a) => a.account_id === accountId) ?? list[0];
  const enabled = !!account && !!accounts.data?.connected;

  const rows = useQuery({
    queryKey: ["meta-manage", account?.account_id, level, preset],
    enabled: enabled && !report,
    queryFn: () => manage<{ rows: Row[] }>({ action: "list", accountId: account!.account_id, level, datePreset: preset }),
  });
  const segments = useQuery({
    queryKey: ["meta-report", account?.account_id, breakdown, preset],
    enabled: enabled && report,
    queryFn: () => manage<{ rows: Segment[] }>({ action: "report", accountId: account!.account_id, breakdown, datePreset: preset }),
  });
  const frame = useQuery({
    queryKey: ["meta-preview", preview?.row.id, preview?.format],
    enabled: !!preview && enabled,
    queryFn: () => manage<{ url: string | null }>({ action: "preview", accountId: account!.account_id, objectId: preview!.row.id, format: preview!.format }),
  });

  const daily = useQuery({
    queryKey: ["meta-manage", account?.account_id, "daily", preset],
    enabled,
    queryFn: () => manage<Daily>({ action: "daily", accountId: account!.account_id, datePreset: preset }),
  });
  // The ads behind the preview: Meta renders the selected one itself.
  const ads = useQuery({
    queryKey: ["meta-manage", account?.account_id, "ad", preset],
    enabled,
    queryFn: () => manage<{ rows: Row[] }>({ action: "list", accountId: account!.account_id, level: "ad", datePreset: preset }),
  });
  const shownAd = (ads.data?.rows ?? []).find((a) => !selected || a.id === selected || a.campaignId === selected || a.adSetId === selected);
  const inline = useQuery({
    queryKey: ["meta-preview", shownAd?.id, FORMATS[1]],
    enabled: enabled && !!shownAd,
    queryFn: () => manage<{ url: string | null }>({ action: "preview", accountId: account!.account_id, objectId: shownAd!.id, format: FORMATS[1] }),
  });

  const write = useMutation({
    mutationFn: (body: Record<string, unknown>) => manage({ ...body, accountId: account!.account_id }),
    onSuccess: () => { setConfirm(null); setEditing(null); },
    onError: (error) => showError(error, { module: "meta-manage" }),
    // Meta is read again even after a failure: the change may have gone through.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["meta-manage"] }),
  });

  // What the CRM knows about each campaign; Meta does not.
  const { data: crmCampaigns } = useMetaCampaigns();
  const { data: attribution } = useCampaignAttribution();
  const crm = (metaId: string) => attribution?.[crmCampaigns?.find((c) => c.metaCampaignId === metaId)?.id ?? ""];

  const money = (value: number | null) => value == null ? "—"
    : new Intl.NumberFormat(locale, account?.currency ? { style: "currency", currency: account.currency } : { maximumFractionDigits: 2 }).format(value);
  const count = (value: number) => new Intl.NumberFormat(locale).format(value);

  const shown = (rows.data?.rows ?? []).filter((r) =>
    r.name.toLowerCase().includes(search.toLowerCase())
    && (!parent || (parent.level === "campaign" ? r.campaignId === parent.id : r.adSetId === parent.id)));

  const statusLabel = (status: string) => {
    const key = `metaAds.campaignStatus.${status}`;
    const label = t(key);
    return label === key ? status.toLowerCase().replace(/_/g, " ") : label;
  };

  const open = (row: Row) => {
    if (level === "ad") return;
    setParent({ level, id: row.id, name: row.name });
    setLevel(level === "campaign" ? "adset" : "ad");
    setSearch("");
  };

  const exportCsv = () => {
    const head = [t("metaManager.name"), t("metaManager.spend"), t("metaManager.impressions"), t("metaManager.reach"), t("metaManager.clicks"), "CTR %", "CPC", t("metaManager.leads"), t("metaManager.purchases")];
    const body = report
      ? (segments.data?.rows ?? []).map((r) => [r.segment, r.spend, r.impressions, r.reach, r.clicks, r.ctr, r.cpc, r.leads, r.purchases])
      : shown.map((r) => [r.name, r.spend, r.impressions, r.reach, r.clicks, r.ctr, r.cpc, r.leads, r.purchases]);
    download(`meta-${report ? breakdown : level}-${preset}.csv`, [head, ...body]);
  };

  const saveEdit = () => {
    if (!editing) return;
    const budget = Number(editing.budget.replace(",", "."));
    const change: Record<string, unknown> = {};
    if (editing.name.trim() !== editing.row.name) change.name = editing.name.trim();
    if (editing.row.dailyBudget != null && budget !== editing.row.dailyBudget) Object.assign(change, { dailyBudget: budget, confirmed: true });
    if (!Object.keys(change).length) return setEditing(null);
    write.mutate({ action: "update", objectId: editing.row.id, change });
  };

  const query = report ? segments : rows;
  const columns = report ? 9 : 12 + (level === "campaign" ? 2 : 0);
  const format = (m: Metric, v: number | null) => v === null ? "—"
    : m === "spend" || m === "cpl" ? money(v) : m === "ctr" ? `${v.toFixed(1)} %` : count(v);
  const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const days = daily.data?.days ?? [];
  const openLevel = (l: Level) => { setReport(false); setLevel(l); setParent(null); setSelected(""); };
  const tab = (on: boolean) => cn("rounded-full px-4 py-1.5 text-[13px] font-medium", on && "bg-[#0A0A0A] text-white");

  return (
    <div className="-mx-4 -my-6 min-h-full bg-cal-app-bg p-2 font-cal text-[#0A0A0A] sm:-mx-8 sm:-my-8" style={{ fontFeatureSettings: '"tnum"' }}>
      <header className="rounded-[28px] p-4" style={{ background: "var(--cal-panel-gradient)" }}>
        <div className="flex flex-wrap items-center gap-1.5">
          <h1 className="mr-auto text-[24px] font-bold tracking-[-0.02em]">Meta Ads</h1>
          {enabled && (
            <>
              <Select value={account!.account_id} onValueChange={(v) => { setAccountId(v); setParent(null); setSelected(""); }}>
                <SelectTrigger className={pill} aria-label={t("metaManager.account")}><SelectValue /></SelectTrigger>
                <SelectContent>{list.map((a) => <SelectItem key={a.account_id} value={a.account_id}>{a.account_name || a.account_id}{a.currency ? ` · ${a.currency}` : ""}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={preset} onValueChange={setPreset}>
                <SelectTrigger className={pill} aria-label={t("metaManager.period")}><SelectValue /></SelectTrigger>
                <SelectContent>{PRESETS.map((p) => <SelectItem key={p} value={p}>{t(`metaManager.presets.${p}`)}</SelectItem>)}</SelectContent>
              </Select>
            </>
          )}
          <Button variant="outline" className={pill} onClick={() => onTool("connections")}>{t("metaManager.connections")}</Button>
          <Button variant="outline" className={pill} onClick={() => onTool("copy")}>{t("metaManager.writeCopy")}</Button>
          <Button variant="outline" className={pill} onClick={() => onTool("media")}>{t("pages.meta.aiMedia")}</Button>
          {canManage && <Button className={cn(pill, "bg-[#0A0A0A] text-white hover:bg-[#0A0A0A]/90")} onClick={onCreate}>+ {t("pages.meta.createCampaign")}</Button>}
        </div>
        {enabled && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {TILES.map((m) => (
              <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}
                className={cn("rounded-[16px] px-3 py-2.5 text-left", metric === m ? "bg-white text-[#6A5AE0]" : "bg-white/45")}>
                <span className="block text-[12px]">{t(`metaManager.tiles.${m}`)}</span>
                <span className="block truncate text-[22px] font-bold tracking-[-0.02em]">{daily.data ? format(m, figure(daily.data.total, m)) : "—"}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      {!enabled ? (
        <div className="mt-2 rounded-[22px] bg-white px-4 py-10 text-center">
          {accounts.isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin" />
            : accounts.isError ? (
              <p role="alert">
                {t("metaManager.loadFailed")} <button type="button" className="underline" onClick={() => void accounts.refetch()}>{t("metaAds.retry")}</button>
              </p>
            )
            : (
              <>
                <p>{t(accounts.data?.connected ? "metaManager.noAccounts" : "metaManager.notConnected")}</p>
                <Button className={cn(pill, "mt-4")} variant="outline" onClick={() => onTool("connections")}>{t("metaManager.connections")}</Button>
              </>
            )}
        </div>
      ) : (
        <>
          <div className="mt-2 grid gap-2 lg:grid-cols-[minmax(0,1fr)_320px]">
            <section className="min-w-0 rounded-[22px] bg-white p-4">
              <h2 className="text-[14px] font-semibold">{t(`metaManager.tiles.${metric}`)}</h2>
              {daily.isLoading ? <Loader2 className="mx-auto my-16 h-5 w-5 animate-spin" />
                : daily.isError ? (
                  <p role="alert" className="py-16 text-center text-[#6B6B70]">
                    {explainError(daily.error).message} <button type="button" className="underline" onClick={() => void daily.refetch()}>{t("metaAds.retry")}</button>
                  </p>
                )
                : !days.length ? <p className="py-16 text-center text-[#6B6B70]">{t("metaManager.noFigures")}</p>
                : <MetaDailyChart days={days.map((d) => d.date)} values={days.map((d) => figure(d, metric))}
                    format={(v) => format(metric, v)} dayLabel={dayLabel} label={t(`metaManager.tiles.${metric}`)} />}
            </section>
            <section className="rounded-[22px] bg-white p-4">
              <h2 className="truncate text-[14px] font-semibold">{shownAd?.name ?? t("metaManager.preview")}</h2>
              {ads.isLoading || (shownAd && inline.isLoading) ? <Loader2 className="mx-auto my-16 h-5 w-5 animate-spin" />
                : inline.data?.url ? <iframe title={t("metaManager.preview")} src={inline.data.url} sandbox="allow-scripts allow-same-origin allow-popups" className="mt-2 h-[380px] w-full" />
                : ads.isError || inline.isError ? (
                  <p role="alert" className="py-16 text-center text-[#6B6B70]">
                    {explainError(ads.error ?? inline.error).message}{" "}
                    <button type="button" className="underline" onClick={() => void (ads.isError ? ads : inline).refetch()}>{t("metaAds.retry")}</button>
                  </p>
                )
                : <p className="py-16 text-center text-[#6B6B70]">{t(shownAd ? "metaManager.noPreview" : "metaManager.noAd")}</p>}
            </section>
          </div>

          <section className="mt-2 rounded-[22px] bg-white py-2">
            <div className="flex flex-wrap items-center gap-1 border-b border-[#ECECEF] px-3 pb-2">
              {(["campaign", "adset", "ad"] as const).map((l) => (
                <button key={l} type="button" aria-pressed={!report && level === l} className={tab(!report && level === l)} onClick={() => openLevel(l)}>
                  {t(`metaManager.level.${l}`)}
                </button>
              ))}
              <button type="button" aria-pressed={report} className={tab(report)} onClick={() => setReport(true)}>{t("metaManager.report")}</button>
              {parent && !report && <Badge variant="outline" className="cursor-pointer" onClick={() => setParent(null)}>{parent.name} ×</Badge>}
              <div className="ml-auto flex items-center gap-2">
                {report ? (
                  <Select value={breakdown} onValueChange={setBreakdown}>
                    <SelectTrigger className="h-8 w-40 rounded-full text-[13px]" aria-label={t("metaManager.breakdown")}><SelectValue /></SelectTrigger>
                    <SelectContent>{BREAKDOWNS.map((b) => <SelectItem key={b} value={b}>{t(`metaManager.breakdowns.${b}`)}</SelectItem>)}</SelectContent>
                  </Select>
                ) : (
                  <Input className="h-8 w-44 rounded-full text-[13px]" placeholder={t("metaManager.search")} value={search} onChange={(e) => setSearch(e.target.value)} />
                )}
                <Button size="sm" variant="outline" className="gap-1.5 rounded-full" onClick={exportCsv} disabled={!(report ? segments.data?.rows : shown)?.length}>
                  <Download className="h-3.5 w-3.5" /> CSV
                </Button>
              </div>
            </div>
            <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {!report && <TableHead>{t("metaManager.on")}</TableHead>}
              <TableHead>{report ? t("metaManager.segment") : t("metaManager.name")}</TableHead>
              {!report && <TableHead className="text-right">{t("metaManager.dailyBudget")}</TableHead>}
              <TableHead className="text-right">{t("metaManager.spend")}</TableHead>
              <TableHead className="text-right">{t("metaManager.impressions")}</TableHead>
              <TableHead className="text-right">{t("metaManager.reach")}</TableHead>
              <TableHead className="text-right">{t("metaManager.clicks")}</TableHead>
              <TableHead className="text-right">CTR</TableHead>
              <TableHead className="text-right">CPC</TableHead>
              <TableHead className="text-right">{t("metaManager.leads")}</TableHead>
              <TableHead className="text-right">{t("metaManager.purchases")}</TableHead>
              {!report && level === "campaign" && <TableHead className="text-right">{t("metaManager.won")}</TableHead>}
              {!report && level === "campaign" && <TableHead className="text-right">{t("metaManager.revenue")}</TableHead>}
              {!report && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isLoading ? (
              <TableRow><TableCell colSpan={columns} className="py-10"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></TableCell></TableRow>
            ) : query.isError ? (
              <TableRow><TableCell colSpan={columns} className="py-10 text-center text-sm text-destructive">{explainError(query.error).message}</TableCell></TableRow>
            ) : (report ? segments.data?.rows : shown)?.length === 0 ? (
              <TableRow><TableCell colSpan={columns} className="py-10 text-center text-sm text-muted-foreground">{t("metaManager.empty")}</TableCell></TableRow>
            ) : report ? (
              segments.data?.rows.map((r) => (
                <TableRow key={r.segment}>
                  <TableCell className="text-sm font-medium">{r.segment}</TableCell>
                  <TableCell className="text-right">{money(r.spend)}</TableCell>
                  <TableCell className="text-right">{count(r.impressions)}</TableCell>
                  <TableCell className="text-right">{count(r.reach)}</TableCell>
                  <TableCell className="text-right">{count(r.clicks)}</TableCell>
                  <TableCell className="text-right">{r.ctr.toFixed(2)}%</TableCell>
                  <TableCell className="text-right">{money(r.cpc)}</TableCell>
                  <TableCell className="text-right">{count(r.leads)}</TableCell>
                  <TableCell className="text-right">{count(r.purchases)}</TableCell>
                </TableRow>
              ))
            ) : (
              shown.map((r) => (
                <TableRow key={r.id} onClick={() => setSelected(r.id)} className={cn("cursor-pointer", selected === r.id && "bg-[#F4F2FE]")}>
                  <TableCell>
                    <Switch
                      checked={r.status === "ACTIVE"}
                      disabled={write.isPending || !canManage}
                      aria-label={`${t("metaManager.on")}: ${r.name}`}
                      onCheckedChange={(on) => on ? setConfirm({ row: r, kind: "activate" })
                        : write.mutate({ action: "update", objectId: r.id, change: { status: "PAUSED" } })}
                    />
                  </TableCell>
                  <TableCell className="min-w-48">
                    <div className="flex items-center gap-2">
                      {r.thumbnailUrl && <img src={r.thumbnailUrl} alt="" className="h-8 w-8 rounded object-cover" />}
                      {level === "ad" ? <span className="text-sm font-medium">{r.name}</span>
                        : <button type="button" className="text-sm font-medium text-left hover:underline" onClick={() => open(r)}>{r.name}</button>}
                    </div>
                    <span className="text-xs text-muted-foreground">{statusLabel(r.effectiveStatus)}</span>
                  </TableCell>
                  <TableCell className="text-right">{money(r.dailyBudget)}</TableCell>
                  <TableCell className="text-right">{money(r.spend)}</TableCell>
                  <TableCell className="text-right">{count(r.impressions)}</TableCell>
                  <TableCell className="text-right">{count(r.reach)}</TableCell>
                  <TableCell className="text-right">{count(r.clicks)}</TableCell>
                  <TableCell className="text-right">{r.ctr.toFixed(2)}%</TableCell>
                  <TableCell className="text-right">{money(r.cpc)}</TableCell>
                  <TableCell className="text-right">{count(r.leads)}</TableCell>
                  <TableCell className="text-right">{count(r.purchases)}</TableCell>
                  {level === "campaign" && <TableCell className="text-right">{crm(r.id)?.won ?? 0}</TableCell>}
                  {level === "campaign" && <TableCell className="text-right">{money(crm(r.id)?.revenue ?? 0)}</TableCell>}
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {level === "ad" && (
                        <Button size="icon" variant="ghost" aria-label={t("metaManager.preview")} onClick={() => setPreview({ row: r, format: FORMATS[0] })}><Eye className="h-4 w-4" /></Button>
                      )}
                      {level === "adset" && canManage && (
                        <Button size="icon" variant="ghost" aria-label={t("metaManager.targeting.title")} onClick={() => setTargeting(r)}><Target className="h-4 w-4" /></Button>
                      )}
                      {canManage && <>
                      <Button size="icon" variant="ghost" aria-label={t("metaManager.edit")} onClick={() => setEditing({ row: r, name: r.name, budget: String(r.dailyBudget ?? "") })}><Pencil className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" aria-label={t("metaManager.copy")} disabled={write.isPending} onClick={() => write.mutate({ action: "copy", level, objectId: r.id })}><Copy className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" aria-label={t("metaManager.delete")} onClick={() => setConfirm({ row: r, kind: "delete" })}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                      </>}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
            </div>
          </section>
          {canManage && account && <MetaProfit accountId={account.account_id} />}
        </>
      )}

      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{confirm && t(`metaManager.confirm.${confirm.kind}`)}</DialogTitle></DialogHeader>
          <p className="text-sm font-medium">{confirm?.row.name}</p>
          <p className="text-sm text-muted-foreground">{confirm && t(`metaManager.confirm.${confirm.kind}Text`)}</p>
          {confirm?.kind === "activate" && confirm.row.dailyBudget != null && (
            <p className="text-sm">{t("metaManager.dailyBudget")}: {money(confirm.row.dailyBudget)}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>{t("metaManager.cancel")}</Button>
            <Button
              variant={confirm?.kind === "delete" ? "destructive" : "default"}
              disabled={write.isPending}
              onClick={() => confirm && write.mutate(confirm.kind === "delete"
                ? { action: "delete", objectId: confirm.row.id, confirmed: true }
                : { action: "update", objectId: confirm.row.id, change: { status: "ACTIVE", confirmed: true } })}
            >
              {confirm && t(`metaManager.confirm.${confirm.kind}`)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("metaManager.edit")}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{t("metaManager.name")}</Label>
              <Input value={editing?.name ?? ""} onChange={(e) => editing && setEditing({ ...editing, name: e.target.value })} />
            </div>
            {editing?.row.dailyBudget != null && (
              <div className="space-y-1.5">
                <Label>{t("metaManager.dailyBudget")} ({account?.currency})</Label>
                <Input inputMode="decimal" value={editing.budget} onChange={(e) => setEditing({ ...editing, budget: e.target.value })} />
                <p className="text-xs text-muted-foreground">{t("metaManager.budgetNote")}</p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{t("metaManager.cancel")}</Button>
            <Button onClick={saveEdit} disabled={write.isPending || !editing?.name.trim()}>{t("metaManager.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{preview?.row.name}</DialogTitle></DialogHeader>
          <Select value={preview?.format ?? FORMATS[0]} onValueChange={(format) => preview && setPreview({ ...preview, format })}>
            <SelectTrigger aria-label={t("metaManager.preview")}><SelectValue /></SelectTrigger>
            <SelectContent>{FORMATS.map((f) => <SelectItem key={f} value={f}>{t(`metaManager.formats.${f}`)}</SelectItem>)}</SelectContent>
          </Select>
          {frame.isLoading ? <Loader2 className="h-5 w-5 animate-spin mx-auto" />
            : frame.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {t("metaManager.previewFailed")} <button type="button" className="underline" onClick={() => void frame.refetch()}>{t("metaAds.retry")}</button>
              </p>
            )
            : frame.data?.url ? <iframe title={t("metaManager.preview")} src={frame.data.url} sandbox="allow-scripts allow-same-origin allow-popups" className="w-full h-[560px] rounded border border-border" />
            : <p className="text-sm text-muted-foreground">{t("metaManager.noPreview")}</p>}
        </DialogContent>
      </Dialog>
      {targeting && <AdSetTargetingDialog accountId={account!.account_id} adSet={targeting} onClose={() => setTargeting(null)} />}
    </div>
  );
}
