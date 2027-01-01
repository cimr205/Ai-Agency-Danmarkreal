import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Lightbulb, Link2, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useMetaCampaigns } from "@/hooks/api/useMetaAdsData";
import { campaignAdvice } from "./campaignAdvice";

export function MetaAIRecommendations() {
  const { t } = useI18n();
  const { data: campaigns, isLoading, isError, refetch } = useMetaCampaigns();
  const advice = campaignAdvice(campaigns ?? []);

  return (
    <Card className="border-border">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-primary" />
          <CardTitle className="text-base font-semibold">{t('metaAds.aiRecommendations')}</CardTitle>
          <Badge variant="secondary" className="text-[10px]">{t('metaAds.basedOnFigures')}</Badge>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground mx-auto my-8" />
          : isError ? (
            <div className="py-8 text-center">
              <p className="text-sm text-destructive">{t('metaAds.campaignsLoadFailed')}</p>
              <button type="button" className="text-xs underline mt-1" onClick={() => void refetch()}>{t('metaAds.retry')}</button>
            </div>
          ) : advice.length ? (
            <ul className="space-y-3">
              {advice.map((a) => (
                <li key={`${a.kind}-${a.campaignId}`} className="text-sm">
                  <p className="font-medium text-foreground truncate">{a.campaignName}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{t(`metaAds.advice.${a.kind}`)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3">
                <Link2 className="h-6 w-6 text-muted-foreground" />
              </div>
              <p className="text-sm font-medium text-foreground">{t('metaAds.noRecommendationsYet')}</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                {t(campaigns?.length ? 'metaAds.nothingToImprove' : 'metaAds.connectAccountForRecommendations')}
              </p>
            </div>
          )}
      </CardContent>
    </Card>
  );
}
