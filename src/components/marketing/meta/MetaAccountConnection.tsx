import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCanManageAds } from "@/hooks/useCanManageAds";
import { refreshMetaData } from "@/hooks/api/useMetaAdsData";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Link2, CheckCircle2, RefreshCw, AlertCircle, XCircle, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { invokeFunction } from "@/lib/functions";
import { showError } from "@/lib/showError";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { useI18n } from "@/lib/i18n";

type MetaConnection = {
  id: string;
  status: string;
  meta_user_name: string | null;
  meta_user_id: string | null;
  connected_at: string;
  token_expires_at: string | null;
  last_sync_at?: string | null;
  sync_status?: string;
  sync_error?: string | null;
};

type MetaAdAccount = {
  id: string;
  account_id: string;
  account_name: string | null;
  business_name: string | null;
  currency: string | null;
  account_status: number | null;
};

const statusColor: Record<string, string> = {
  connected: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
  disconnected: "border-muted bg-muted text-muted-foreground",
  error: "border-destructive/30 bg-destructive/10 text-destructive",
  pending: "border-amber-500/30 bg-amber-500/10 text-amber-400",
};
const statusIcon: Record<string, typeof CheckCircle2> = {
  connected: CheckCircle2,
  disconnected: XCircle,
  error: AlertCircle,
  pending: Loader2,
};
const statusLabelKey: Record<string, string> = {
  connected: "metaAds.statusConnected",
  disconnected: "metaAds.statusDisconnected",
  error: "metaAds.statusError",
  pending: "metaAds.statusPending",
};

export function MetaAccountConnection() {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const canManage = useCanManageAds();
  const [loadFailed, setLoadFailed] = useState(false);
  const companyId = user?.company_id;
  const [connection, setConnection] = useState<MetaConnection | null>(null);
  const [adAccounts, setAdAccounts] = useState<MetaAdAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);
  const [pages, setPages] = useState<{ page_id: string; page_name: string | null; leadgen_subscribed: boolean }[]>([]);

  const fetchConnection = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.rpc("get_meta_connection_status");
      if (error) throw error;
      const status = data as unknown as MetaConnection & { ad_accounts?: MetaAdAccount[] };
      setConnection(status.status === "disconnected" ? null : status);
      setAdAccounts(status.ad_accounts ?? []);
      const { data: pageRows, error: pagesError } = await supabase
        .from("meta_pages").select("page_id,page_name,leadgen_subscribed").order("page_name");
      if (pagesError) throw pagesError;
      setPages(pageRows ?? []);
      setLoadFailed(false);
    } catch (err) {
      setLoadFailed(true);
      showError(err, { module: "meta-status" });
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    fetchConnection();
  }, [fetchConnection]);

  const handleConnect = async () => {
    setLoading(true);
    try {
      const data = await invokeFunction<{ error?: string; detail?: string; authorization_url?: string }>("meta-oauth-start", { body: {} });
      if (data?.error) throw new Error(data.detail || data.error);
      if (!data?.authorization_url) throw new Error(t('metaAds.authUrlMissing'));
      window.location.assign(data.authorization_url);
    } catch (err) {
      showError(err, { module: "meta-oauth-start" });
      setLoading(false);
    }
  };

  const handleSync = async () => {
    setLoading(true);
    try {
      const data = await invokeFunction<{ error?: string; detail?: string; records_synced?: number; warnings?: string[] }>("meta-sync", { body: {} });
      if (data?.error) throw new Error(data.detail || data.error);
      toast({
        title: t(data.warnings?.length ? 'metaAds.updatedWithProblems' : 'metaAds.updatedToast'),
        description: data.warnings?.length ? data.warnings.join('; ') : t('metaAds.recordsSynced').replace('{count}', String(data.records_synced)),
        variant: data.warnings?.length ? "destructive" : "default",
      });
    } catch (err) {
      showError(err, { module: "meta-sync" });
    } finally {
      // Also after a failure: the saved status and any partial figures changed.
      refreshMetaData(queryClient);
      await fetchConnection();
    }
  };

  const handleDisconnect = async () => {
    if (!companyId) return;
    setDisconnecting(true);
    try {
      await invokeFunction("meta-disconnect", { body: { company_id: companyId } });
      toast({ title: t('metaAds.disconnectedToast') });
      refreshMetaData(queryClient);
      await fetchConnection();
    } catch (err) {
      showError(err, { module: "meta-disconnect" });
    } finally {
      setDisconnecting(false);
    }
  };

  const isConnected = connection?.status === "connected";
  const statusKey = connection?.status || "disconnected";
  const cfg = { color: statusColor[statusKey] ?? statusColor.disconnected, label: t(statusLabelKey[statusKey] ?? statusLabelKey.disconnected) };
  const StatusIcon = statusIcon[statusKey] ?? statusIcon.disconnected;

  if (loading) {
    return (
      <Card className="border border-border/60 shadow-none">
        <CardContent className="flex items-center justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  if (loadFailed) {
    return (
      <Card className="border border-border/60 shadow-none">
        <CardContent className="flex flex-col items-center gap-3 py-8 text-center">
          <p className="text-sm text-destructive">{t('metaAds.statusLoadFailed')}</p>
          <Button size="sm" variant="outline" onClick={fetchConnection}>{t('metaAds.retry')}</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border border-border/60 shadow-none">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-[14px] font-medium">{t('metaAds.connectionTitle')}</CardTitle>
          {!canManage ? null : !isConnected ? (
            <Button size="sm" className="gap-2" onClick={handleConnect}>
              <Link2 className="h-4 w-4" />
              {t('metaAds.connectMetaAds')}
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" className="gap-2 text-muted-foreground" onClick={handleSync}>
                <RefreshCw className="h-3.5 w-3.5" />
                {t('adminContact.refresh')}
              </Button>
              <Button size="sm" variant="outline" className="gap-2 text-muted-foreground hover:text-destructive" onClick={handleDisconnect} disabled={disconnecting}>
                {disconnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                {t('metaAds.disconnect')}
              </Button>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {!connection || connection.status === "disconnected" ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3">
              <Link2 className="h-6 w-6 text-muted-foreground" />
            </div>
            <p className="text-sm font-medium text-foreground">{t('metaAds.noAccountConnected')}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {t('metaAds.connectAccountToManageCampaigns')}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Connection status */}
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/40 border border-border">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/10">
                  <StatusIcon className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {connection.meta_user_name || t('metaAds.metaUser')}
                  </p>
                  <p className="text-xs text-muted-foreground">ID: {connection.meta_user_id}</p>
                </div>
              </div>
              <Badge variant="outline" className={`text-[10px] ${cfg.color}`}>
                <StatusIcon className="h-2.5 w-2.5 mr-1" />
                {cfg.label}
              </Badge>
            </div>

            {connection.status === "error" && <p className="text-xs text-destructive">{t('metaAds.reconnectNeeded')}</p>}
            {connection.sync_error && <p className="text-xs text-destructive break-words">{t('metaAds.lastSyncProblem')}: {connection.sync_error}</p>}
            <p className="text-xs text-muted-foreground">
              {connection.last_sync_at
                ? `${t('metaAds.lastSynced')}: ${new Date(connection.last_sync_at).toLocaleString(locale)}`
                : t('metaAds.neverSynced')}
            </p>

            {/* Pages that deliver lead-form submissions */}
            {isConnected && (
              <div>
                <p className="text-xs font-semibold text-foreground mb-2">{t('metaAds.leadPages')}</p>
                {pages.length > 0 && (
                  <div className="space-y-2">
                    {pages.map((page) => (
                      <div key={page.page_id} className="flex items-center justify-between p-2.5 rounded-md border border-border bg-muted/20">
                        <p className="text-sm font-medium text-foreground">{page.page_name || page.page_id}</p>
                        <Badge variant="outline" className="text-[10px]">
                          {page.leadgen_subscribed ? t('metaAds.leadsOn') : t('metaAds.leadsOff')}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
                {!pages.some((page) => page.leadgen_subscribed) && (
                  <div className="flex items-center justify-between gap-3 mt-2">
                    <p className="text-xs text-muted-foreground">{t('metaAds.noLeadPages')}</p>
                    {canManage && <Button size="sm" variant="outline" onClick={handleConnect}>{t('metaAds.reconnectForLeads')}</Button>}
                  </div>
                )}
              </div>
            )}

            {/* Ad accounts */}
            {adAccounts.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-foreground mb-2 uppercase tracking-wide">
                  {t('metaAds.adAccounts')} ({adAccounts.length})
                </p>
                <div className="space-y-2">
                  {adAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between p-2.5 rounded-md border border-border bg-muted/20"
                    >
                      <div>
                        <p className="text-sm font-medium text-foreground">
                          {acc.account_name || acc.account_id}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {acc.account_id}
                          {acc.business_name && ` · ${acc.business_name}`}
                          {acc.currency && ` · ${acc.currency}`}
                        </p>
                      </div>
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${
                          acc.account_status === 1
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-amber-200 bg-amber-50 text-amber-700"
                        }`}
                      >
                        {acc.account_status === 1 ? t('metaAds.active') : t('metaAds.inactive')}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {adAccounts.length === 0 && isConnected && (
              <div className="text-center py-4">
                <AlertCircle className="h-5 w-5 text-amber-500 mx-auto mb-1" />
                <p className="text-xs text-muted-foreground">
                  {t('metaAds.noAdAccountsFound')}
                </p>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
