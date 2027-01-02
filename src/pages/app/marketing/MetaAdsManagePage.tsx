import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refreshMetaData } from "@/hooks/api/useMetaAdsData";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MetaAccountConnection } from "@/components/marketing/meta/MetaAccountConnection";
import { MetaAdsManager, type MetaTool } from "@/components/marketing/meta/MetaAdsManager";
import { MetaAIAdGenerator } from "@/components/marketing/meta/MetaAIAdGenerator";
import { MetaFollowup } from "@/components/marketing/meta/MetaFollowup";
import { MetaConversions } from "@/components/marketing/meta/MetaConversions";
import { CreateCampaignWizard } from "@/components/marketing/meta/CreateCampaignWizard";
import AiMediaContent from "@/components/marketing/AiMediaContent";
import { useI18n } from "@/lib/i18n";

export default function MetaAdsManagePage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [tool, setTool] = useState<MetaTool | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  // A connection or a new campaign changes what Meta answers.
  const refresh = () => refreshMetaData(queryClient);

  return (
    <>
      <MetaAdsManager onCreate={() => setWizardOpen(true)} onTool={setTool} />
      <Dialog open={tool !== null} onOpenChange={(open) => { if (!open) { setTool(null); refresh(); } }}>
        <DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {tool === "connections" ? t("metaManager.connections") : tool === "copy" ? t("metaManager.writeCopy") : t("pages.meta.aiMedia")}
            </DialogTitle>
          </DialogHeader>
          {tool === "connections" && (
            <div className="space-y-6">
              <MetaAccountConnection />
              <MetaFollowup />
              <MetaConversions />
            </div>
          )}
          {tool === "copy" && <MetaAIAdGenerator />}
          {tool === "media" && <AiMediaContent />}
        </DialogContent>
      </Dialog>
      <CreateCampaignWizard open={wizardOpen} onOpenChange={(open) => { setWizardOpen(open); if (!open) refresh(); }} />
    </>
  );
}
