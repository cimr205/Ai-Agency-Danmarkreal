import { useState, useCallback, useRef, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import {
  Sparkles, Zap, Settings2, Wand2, ArrowLeft, ArrowRight, Check,
  Target, Users, DollarSign, Calendar, Send,
  Loader2, ChevronRight, Globe, X, Plus, Copy, Trash2, FlaskConical
} from "lucide-react";
import { cn } from "@/lib/utils";
import { invokeFunction } from "@/lib/functions";
import { showError } from "@/lib/showError";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "@/hooks/use-toast";
import { getErrorMessage } from '@/lib/errors';
import { useI18n } from '@/lib/i18n';
import { refreshMetaData } from '@/hooks/api/useMetaAdsData';

type WizardMode = "simple" | "advanced" | "ai";
type BudgetLevel = "campaign" | "adset";
type PublishOptions = {
  accounts: { account_id: string; account_name: string | null; currency: string | null }[];
  pages: { page_id: string; page_name: string | null }[];
};

type AspectRatio = "1:1" | "9:16" | "16:9" | "4:5";

type AdVariant = {
  id: string;
  name: string;
  primaryText: string;
  headline: string;
  description: string;
  callToAction: string;
  aspectRatio: AspectRatio;
  imageUrl: string;
  linkUrl: string;
  aiGeneratedImage: string | null;
};

const aspectRatioOptions: { value: AspectRatio; label: string; desc: string }[] = [
  { value: "1:1", label: "1:1", desc: "ratioSquare" },
  { value: "9:16", label: "9:16", desc: "ratioStory" },
  { value: "16:9", label: "16:9", desc: "ratioLandscape" },
  { value: "4:5", label: "4:5", desc: "ratioFeed" },
];

const aspectRatioClass: Record<AspectRatio, string> = {
  "1:1": "aspect-square",
  "9:16": "aspect-[9/16]",
  "16:9": "aspect-video",
  "4:5": "aspect-[4/5]",
};

const createVariant = (index: number): AdVariant => ({
  id: `variant-${Date.now()}-${index}`,
  name: `Variant ${String.fromCharCode(65 + index)}`,
  primaryText: "",
  headline: "",
  description: "",
  callToAction: "LEARN_MORE",
  aspectRatio: "1:1",
  imageUrl: "",
  linkUrl: "",
  aiGeneratedImage: null,
});

type CampaignData = {
  name: string;
  objective: string;
  budgetLevel: BudgetLevel;
  dailyBudget: string;
  startDate: string;
  endDate: string;
  ageMin: string;
  ageMax: string;
  genders: string;
  locations: string;
  aiPrompt: string;
};

const defaultData: CampaignData = {
  name: "",
  objective: "OUTCOME_TRAFFIC",
  budgetLevel: "adset",
  dailyBudget: "50",
  startDate: "",
  endDate: "",
  ageMin: "18",
  ageMax: "65",
  genders: "all",
  locations: "DK",
  aiPrompt: "",
};

const objectives = [
  { value: "OUTCOME_TRAFFIC", label: "objTraffic", desc: "objTrafficDesc" },
  { value: "OUTCOME_AWARENESS", label: "objAwareness", desc: "objAwarenessDesc" },
];

const ctaOptions = [
  { value: "LEARN_MORE", label: "ctaLearnMore" },
  { value: "SHOP_NOW", label: "ctaShopNow" },
  { value: "SIGN_UP", label: "ctaSignUp" },
  { value: "CONTACT_US", label: "ctaContactUs" },
  { value: "GET_OFFER", label: "ctaGetOffer" },
  { value: "BOOK_NOW", label: "ctaBookNow" },
  { value: "DOWNLOAD", label: "ctaDownload" },
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateCampaignWizard({ open, onOpenChange }: Props) {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<WizardMode | null>(null);
  const [step, setStep] = useState(0);
  const [data, setData] = useState<CampaignData>({ ...defaultData });
  const [variants, setVariants] = useState<AdVariant[]>([createVariant(0)]);
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiImageGenerating, setAiImageGenerating] = useState(false);
  // Stable for the whole wizard session so a retry after a dropped
  // response reuses the same key instead of publishing a second live
  // campaign; reset() issues a fresh one for the next campaign.
  const publishIdempotencyKeyRef = useRef<string>(crypto.randomUUID());
  const publishedPayloadRef = useRef("");

  const [accountId, setAccountId] = useState("");
  const [pageId, setPageId] = useState("");
  const options = useQuery({
    queryKey: ['meta-publish-options'],
    enabled: open,
    queryFn: () => invokeFunction<PublishOptions>("meta-publish-campaign", { body: { action: "options" } }),
  });
  const accounts = options.data?.accounts ?? [];
  const pages = options.data?.pages ?? [];
  const chosenAccount = accountId || (accounts.length === 1 ? accounts[0].account_id : "");
  const chosenPage = pageId || (pages.length === 1 ? pages[0].page_id : "");
  const currency = accounts.find(a => a.account_id === chosenAccount)?.currency ?? "";
  const readyToPublish = !!chosenAccount && !!chosenPage && data.name.trim().length > 0
    && parseFloat(data.dailyBudget.replace(",", ".")) > 0
    && variants.every(v => v.primaryText.trim() && v.linkUrl.trim().startsWith("https://"));

  const update = (partial: Partial<CampaignData>) => setData(prev => ({ ...prev, ...partial }));

  const updateVariant = (idx: number, partial: Partial<AdVariant>) => {
    setVariants(prev => prev.map((v, i) => i === idx ? { ...v, ...partial } : v));
  };

  const addVariant = () => {
    if (variants.length >= 5) {
      toast({ title: t('campaignWizard.maxVariantsTitle'), description: t('campaignWizard.maxVariantsDesc'), variant: "destructive" });
      return;
    }
    setVariants(prev => [...prev, createVariant(prev.length)]);
    setActiveVariantIdx(variants.length);
  };

  const duplicateVariant = (idx: number) => {
    if (variants.length >= 5) return;
    const source = variants[idx];
    const newVariant: AdVariant = {
      ...source,
      id: `variant-${Date.now()}-${variants.length}`,
      name: `Variant ${String.fromCharCode(65 + variants.length)}`,
            };
    setVariants(prev => [...prev, newVariant]);
    setActiveVariantIdx(variants.length);
  };

  const removeVariant = (idx: number) => {
    if (variants.length <= 1) return;
    setVariants(prev => prev.filter((_, i) => i !== idx));
    setActiveVariantIdx(Math.min(activeVariantIdx, variants.length - 2));
  };

  const reset = () => {
    setMode(null);
    setStep(0);
    setData({ ...defaultData });
    setVariants([createVariant(0)]);
    setActiveVariantIdx(0);
    publishIdempotencyKeyRef.current = crypto.randomUUID();
    publishedPayloadRef.current = "";
  };

  const handleClose = () => {
    reset();
    onOpenChange(false);
  };

  const simpleSteps = ["stepInfo", "stepAds", "stepPublish"];
  const advancedSteps = ["stepInfo", "stepBudget", "stepAudience", "stepAds", "stepReview"];
  const aiSteps = ["stepDescribe", "stepSuggestion", "stepReview"];

  const steps = mode === "simple" ? simpleSteps : mode === "advanced" ? advancedSteps : aiSteps;
  const maxStep = steps.length - 1;

  const activeVariant = variants[activeVariantIdx] || variants[0];

  const incompleteVariant = variants.find(v => !v.primaryText.trim() || !v.headline.trim());

  const canNext = () => {
    if (mode === "simple") {
      if (step === 0) return data.name.trim().length > 0;
      if (step === 1) return !incompleteVariant;
    }
    if (mode === "advanced") {
      if (step === 0) return data.name.trim().length > 0;
      if (step === 1) return parseFloat(data.dailyBudget.replace(",", ".")) > 0;
      if (step === 2) return true;
      if (step === 3) return !incompleteVariant;
    }
    if (mode === "ai") {
      if (step === 0) return data.aiPrompt.trim().length > 0;
      if (step === 1) return data.name.trim().length > 0;
    }
    return true;
  };

  const handleAiGenerate = async () => {
    setAiGenerating(true);
    try {
      const result = await invokeFunction<{ primaryTexts?: string[]; headlines?: string[]; hooks?: string[] }>("meta-ads-ai", {
        body: {
          type: "generate",
          product: data.aiPrompt,
          audience: "",
          offer: "",
          objective: "conversions",
          tone: "professional",
          cta: "",
        },
      });

      // Generate 2 A/B variants from AI
      const variantA: AdVariant = {
        ...createVariant(0),
        primaryText: result.primaryTexts?.[0] || "",
        headline: result.headlines?.[0] || "",
        description: result.hooks?.[0] || "",
      };
      const variantB: AdVariant = {
        ...createVariant(1),
        primaryText: result.primaryTexts?.[1] || result.primaryTexts?.[0] || "",
        headline: result.headlines?.[1] || result.headlines?.[0] || "",
        description: result.hooks?.[1] || result.hooks?.[0] || "",
      };

      update({
        name: `${t('campaignWizard.aiCampaignName')} – ${new Date().toLocaleDateString(locale)}`,
      });
      setVariants([variantA, variantB]);
      setActiveVariantIdx(0);
      setStep(1);
    } catch (err) {
      showError(err, { module: "meta-ads-ai" });
    } finally {
      setAiGenerating(false);
    }
  };

  const handleAiImage = async () => {
    if (!activeVariant.primaryText && !data.aiPrompt) return;
    setAiImageGenerating(true);
    try {
      const result = await invokeFunction<{ output_url?: string }>("ai-generate", {
        body: {
          prompt: `Professional Meta/Facebook ad image: ${data.aiPrompt || activeVariant.primaryText}. Clean, high-quality, modern design suitable for social media advertising.`,
          generation_type: "ad_creative",
        },
      });
      if (result?.output_url) {
        updateVariant(activeVariantIdx, { imageUrl: result.output_url, aiGeneratedImage: result.output_url });
        toast({ title: t('campaignWizard.imageReady') });
      }
    } catch (err) {
      showError(err, { module: "ai-generate" });
    } finally {
      setAiImageGenerating(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      // Publish each variant as a separate ad under the same campaign
      const payload: Record<string, unknown> = {
        campaign_name: data.name,
        objective: data.objective,
        ad_account_id: chosenAccount,
        page_id: chosenPage,
        start_time: data.startDate || undefined,
        end_time: data.endDate || undefined,
        budget_level: data.budgetLevel,
        budget_amount: parseFloat(data.dailyBudget.replace(",", ".")),
        targeting: {
          age_min: parseInt(data.ageMin) || 18,
          age_max: parseInt(data.ageMax) || 65,
          genders: data.genders === "male" ? [1] : data.genders === "female" ? [2] : [1, 2],
          geo_locations: { countries: data.locations.split(",").map(s => s.trim().toUpperCase()).filter(Boolean) },
        },
        // Send all variants for A/B testing
        ad_variants: variants.map(v => ({
          name: v.name,
          primary_text: v.primaryText,
          headline: v.headline,
          description: v.description,
          call_to_action: v.callToAction,
          image_url: v.imageUrl,
          link_url: v.linkUrl,
        })),
      };
      // A changed campaign is a new attempt; an unchanged one can never be created twice.
      const attempt = JSON.stringify(payload);
      if (publishedPayloadRef.current && publishedPayloadRef.current !== attempt) publishIdempotencyKeyRef.current = crypto.randomUUID();
      publishedPayloadRef.current = attempt;
      payload.idempotency_key = publishIdempotencyKeyRef.current;

      const result = await invokeFunction<{ error?: string; detail?: string }>("meta-publish-campaign", {
        body: payload,
      });

      if (result?.error) {
        const msg = result.detail || result.error;
        if (msg.includes("ikke forbundet") || msg.includes("No connection") || msg.includes("Forbind")) {
          toast({ title: t('campaignWizard.notConnectedTitle'), description: t('campaignWizard.notConnectedDesc'), variant: "destructive" });
          setPublishing(false);
          return;
        }
        if (msg.includes("Ingen annonce-konto") || msg.includes("No ad account")) {
          toast({ title: t('campaignWizard.noAdAccountTitle'), description: t('campaignWizard.noAdAccountDesc'), variant: "destructive" });
          setPublishing(false);
          return;
        }
        throw new Error(msg);
      }

      refreshMetaData(queryClient);
      toast({ title: t('campaignWizard.createdPausedTitle'), description: t('campaignWizard.createdPausedDesc') });
      handleClose();
    } catch (err) {
      const msg = (getErrorMessage(err) || t('campaignWizard.unknownError'))
        .replace(/Campaign creation failed/i, t('campaignWizard.failCampaign'))
        .replace(/Ad Set creation failed/i, t('campaignWizard.failAdSet'))
        .replace(/Creative creation failed/i, t('campaignWizard.failCreative'))
        .replace(/Ad creation failed/i, t('campaignWizard.failAd'))
        .replace(/Unauthorized|No authorization header/i, t('campaignWizard.notSignedIn'))
        .replace(/No company found/i, t('campaignWizard.noCompany'));
      toast({ title: t('campaignWizard.publishFailed'), description: msg, variant: "destructive" });
    } finally {
      setPublishing(false);
    }
  };

  // Mode selection screen
  if (!mode) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-xl">{t('campaignWizard.dialogTitle')}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground mb-4">{t('campaignWizard.dialogSubtitle')}</p>
          <div className="grid grid-cols-3 gap-4">
            <ModeCard icon={Zap} title={t('campaignWizard.modeSimple')} desc={t('campaignWizard.modeSimpleDesc')} onClick={() => { setMode("simple"); setStep(0); }} accent="text-emerald-600" />
            <ModeCard icon={Settings2} title={t('campaignWizard.modeAdvanced')} desc={t('campaignWizard.modeAdvancedDesc')} onClick={() => { setMode("advanced"); setStep(0); }} accent="text-primary" />
            <ModeCard icon={Wand2} title={t('campaignWizard.modeAi')} desc={t('campaignWizard.modeAiDesc')} onClick={() => { setMode("ai"); setStep(0); }} accent="text-purple-600" />
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader className="shrink-0">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-lg">
              {t(`campaignWizard.${mode === "simple" ? "titleSimple" : mode === "advanced" ? "titleAdvanced" : "titleAi"}`)}
            </DialogTitle>
            <Button variant="ghost" size="sm" onClick={reset} className="text-xs text-muted-foreground">
              {t('campaignWizard.switchMode')}
            </Button>
          </div>
          <div className="flex items-center gap-2 mt-3">
            {steps.map((s, i) => (
              <div key={s} className="flex items-center gap-2">
                <div className={cn(
                  "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-all",
                  i < step ? "bg-primary/10 text-primary" :
                  i === step ? "bg-primary text-primary-foreground" :
                  "bg-muted text-muted-foreground"
                )}>
                  {i < step ? <Check className="h-3 w-3" /> : <span>{i + 1}</span>}
                  <span className="hidden sm:inline">{t(`campaignWizard.${s}`)}</span>
                </div>
                {i < steps.length - 1 && <ChevronRight className="h-3 w-3 text-muted-foreground" />}
              </div>
            ))}
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto py-4 space-y-4">
          {/* SIMPLE MODE */}
          {mode === "simple" && step === 0 && <StepCampaignInfo data={data} update={update} />}
          {mode === "simple" && step === 1 && (
            <VariantEditor
              variants={variants}
              activeIdx={activeVariantIdx}
              setActiveIdx={setActiveVariantIdx}
              updateVariant={updateVariant}
              addVariant={addVariant}
              duplicateVariant={duplicateVariant}
              removeVariant={removeVariant}
              onAiImage={handleAiImage}
              aiImageGenerating={aiImageGenerating}
            />
          )}
          {mode === "simple" && step === 2 && <StepReview data={data} variants={variants} />}

          {/* ADVANCED MODE */}
          {mode === "advanced" && step === 0 && <StepCampaignInfo data={data} update={update} />}
          {mode === "advanced" && step === 1 && <StepBudgetSchedule data={data} update={update} />}
          {mode === "advanced" && step === 2 && <StepAudience data={data} update={update} />}
          {mode === "advanced" && step === 3 && (
            <VariantEditor
              variants={variants}
              activeIdx={activeVariantIdx}
              setActiveIdx={setActiveVariantIdx}
              updateVariant={updateVariant}
              addVariant={addVariant}
              duplicateVariant={duplicateVariant}
              removeVariant={removeVariant}
              onAiImage={handleAiImage}
              aiImageGenerating={aiImageGenerating}
            />
          )}
          {mode === "advanced" && step === 4 && <StepReview data={data} variants={variants} />}

          {/* AI MODE */}
          {mode === "ai" && step === 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 mb-2">
                <Wand2 className="h-5 w-5 text-purple-600" />
                <h3 className="font-semibold">{t('campaignWizard.stepDescribe')}</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                {t('campaignWizard.aiIntro')}
              </p>
              <Textarea
                placeholder={t('campaignWizard.aiPlaceholder')}
                value={data.aiPrompt}
                onChange={e => update({ aiPrompt: e.target.value })}
                rows={5}
                className="resize-none"
              />
              <div className="flex flex-wrap gap-2">
                {["ideaSales", "ideaLeads", "ideaBrand"].map(k => t(`campaignWizard.${k}`)).map(s => (
                  <Badge key={s} variant="outline" className="cursor-pointer hover:bg-primary/5 transition-colors" onClick={() => update({ aiPrompt: s })}>
                    {s}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {mode === "ai" && step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 mb-2">
                <Sparkles className="h-5 w-5 text-purple-600" />
                <h3 className="font-semibold">{t('campaignWizard.aiVariants')}</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                {t('campaignWizard.aiCreated').replace('{count}', String(variants.length))}
              </p>
              <StepCampaignInfo data={data} update={update} />
              <VariantEditor
                variants={variants}
                activeIdx={activeVariantIdx}
                setActiveIdx={setActiveVariantIdx}
                updateVariant={updateVariant}
                addVariant={addVariant}
                duplicateVariant={duplicateVariant}
                removeVariant={removeVariant}
                onAiImage={handleAiImage}
                aiImageGenerating={aiImageGenerating}
                compact
              />
            </div>
          )}
          {mode === "ai" && step === 2 && <StepReview data={data} variants={variants} />}

          {step === maxStep && (
            <Card>
              <CardContent className="p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>{t('campaignWizard.adAccount')}</Label>
                    <Select value={chosenAccount} onValueChange={setAccountId}>
                      <SelectTrigger><SelectValue placeholder={t('campaignWizard.choose')} /></SelectTrigger>
                      <SelectContent>
                        {accounts.map(a => <SelectItem key={a.account_id} value={a.account_id}>{a.account_name || a.account_id}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>{t('campaignWizard.page')}</Label>
                    <Select value={chosenPage} onValueChange={setPageId}>
                      <SelectTrigger><SelectValue placeholder={t('campaignWizard.choose')} /></SelectTrigger>
                      <SelectContent>
                        {pages.map(p => <SelectItem key={p.page_id} value={p.page_id}>{p.page_name || p.page_id}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {options.isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                {options.isError && (
                  <p className="text-sm text-destructive">
                    {t('campaignWizard.optionsFailed')} <button type="button" className="underline" onClick={() => void options.refetch()}>{t('campaignWizard.retry')}</button>
                  </p>
                )}
                {options.isSuccess && (accounts.length === 0 || pages.length === 0) && (
                  <p className="text-sm text-destructive">{t('campaignWizard.nothingConnected')}</p>
                )}
                <div className="space-y-2">
                  <Label>{t('campaignWizard.dailyBudgetIn')}{currency && ` (${currency})`}</Label>
                  <Input inputMode="decimal" value={data.dailyBudget} onChange={e => update({ dailyBudget: e.target.value })} />
                </div>
                <p className="text-xs text-muted-foreground">{t('campaignWizard.pausedNote')}</p>
                {!readyToPublish && <p className="text-xs text-muted-foreground">{t('campaignWizard.missingFields')}</p>}
              </CardContent>
            </Card>
          )}
        </div>

        {incompleteVariant && ((mode === "simple" && step === 1) || (mode === "advanced" && step === 3)) && variants.length > 1 && (
          <p className="text-xs text-muted-foreground shrink-0">{t('campaignWizard.variantIncomplete').replace('{name}', incompleteVariant.name)}</p>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between pt-4 border-t border-border shrink-0">
          <Button variant="outline" onClick={() => step > 0 ? setStep(step - 1) : reset()} className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            {t(step === 0 ? 'campaignWizard.back' : 'campaignWizard.previous')}
          </Button>

          {step < maxStep ? (
            <Button
              onClick={() => {
                if (mode === "ai" && step === 0) handleAiGenerate();
                else setStep(step + 1);
              }}
              disabled={!canNext() || (mode === "ai" && step === 0 && aiGenerating)}
              className="gap-2"
            >
              {mode === "ai" && step === 0 ? (
                aiGenerating ? <><Loader2 className="h-4 w-4 animate-spin" /> {t('campaignWizard.generating')}</> : <><Wand2 className="h-4 w-4" /> {t('campaignWizard.generate')}</>
              ) : (
                <>{t('campaignWizard.next')} <ArrowRight className="h-4 w-4" /></>
              )}
            </Button>
          ) : (
            <Button onClick={handlePublish} disabled={publishing || !readyToPublish} className="gap-2">
              {publishing ? (
                <><Loader2 className="h-4 w-4 animate-spin" /> {t('campaignWizard.creating')}</>
              ) : (
                <><Send className="h-4 w-4" /> {t('campaignWizard.createPaused')}</>
              )}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// --- Sub components ---

function ModeCard({ icon: Icon, title, desc, onClick, accent }: {
  icon: React.ComponentType<{ className?: string }>; title: string; desc: string; onClick: () => void; accent: string;
}) {
  return (
    <Card className="cursor-pointer hover:shadow-md hover:border-primary/30 transition-all group" onClick={onClick}>
      <CardContent className="p-5 text-center space-y-3">
        <div className={cn("mx-auto h-10 w-10 rounded-lg flex items-center justify-center bg-muted group-hover:bg-primary/10 transition-colors", accent)}>
          <Icon className="h-5 w-5" />
        </div>
        <h4 className="font-semibold text-sm">{title}</h4>
        <p className="text-xs text-muted-foreground leading-relaxed">{desc}</p>
      </CardContent>
    </Card>
  );
}

function StepCampaignInfo({ data, update }: { data: CampaignData; update: (d: Partial<CampaignData>) => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <Target className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">{t('campaignWizard.infoTitle')}</h3>
      </div>
      <div className="space-y-2">
        <Label>{t('campaignWizard.campaignName')} *</Label>
        <Input placeholder={t('campaignWizard.namePlaceholder')} value={data.name} onChange={e => update({ name: e.target.value })} />
      </div>
      <div className="space-y-2">
        <Label>{t('campaignWizard.goal')}</Label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {objectives.map(obj => (
            <div key={obj.value} onClick={() => update({ objective: obj.value })} className={cn(
              "p-3 rounded-lg border cursor-pointer transition-all text-left",
              data.objective === obj.value ? "border-primary bg-primary/5" : "border-border hover:border-primary/30"
            )}>
              <p className="text-sm font-medium">{t(`campaignWizard.${obj.label}`)}</p>
              <p className="text-xs text-muted-foreground">{t(`campaignWizard.${obj.desc}`)}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function StepBudgetSchedule({ data, update }: { data: CampaignData; update: (d: Partial<CampaignData>) => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <DollarSign className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">{t('campaignWizard.stepBudget')}</h3>
      </div>
      <div className="space-y-2">
        <Label>{t('campaignWizard.budgetLevel')}</Label>
        <div className="grid grid-cols-2 gap-3">
          <div onClick={() => update({ budgetLevel: "campaign" })} className={cn("p-3 rounded-lg border cursor-pointer transition-all text-left", data.budgetLevel === "campaign" ? "border-primary bg-primary/5" : "border-border hover:border-primary/30")}>
            <p className="text-sm font-medium">{t('campaignWizard.campaignBudget')}</p>
            <p className="text-xs text-muted-foreground">{t('campaignWizard.campaignBudgetDesc')}</p>
          </div>
          <div onClick={() => update({ budgetLevel: "adset" })} className={cn("p-3 rounded-lg border cursor-pointer transition-all text-left", data.budgetLevel === "adset" ? "border-primary bg-primary/5" : "border-border hover:border-primary/30")}>
            <p className="text-sm font-medium">{t('campaignWizard.adSetBudget')}</p>
            <p className="text-xs text-muted-foreground">{t('campaignWizard.adSetBudgetDesc')}</p>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4">
        <div className="space-y-2">
          <Label>{t('campaignWizard.dailyBudget')} *</Label>
          <Input type="number" value={data.dailyBudget} onChange={e => update({ dailyBudget: e.target.value })} min="1" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>{t('campaignWizard.startDate')}</Label>
          <Input type="date" value={data.startDate} onChange={e => update({ startDate: e.target.value })} />
        </div>
        <div className="space-y-2">
          <Label>{t('campaignWizard.endDate')}</Label>
          <Input type="date" value={data.endDate} onChange={e => update({ endDate: e.target.value })} />
        </div>
      </div>
    </div>
  );
}

function StepAudience({ data, update }: { data: CampaignData; update: (d: Partial<CampaignData>) => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <Users className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">{t('campaignWizard.stepAudience')}</h3>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>{t('campaignWizard.ageMin')}</Label>
          <Input type="number" min="13" max="65" value={data.ageMin} onChange={e => update({ ageMin: e.target.value })} />
        </div>
        <div className="space-y-2">
          <Label>{t('campaignWizard.ageMax')}</Label>
          <Input type="number" min="13" max="65" value={data.ageMax} onChange={e => update({ ageMax: e.target.value })} />
        </div>
      </div>
      <div className="space-y-2">
        <Label>{t('campaignWizard.gender')}</Label>
        <Select value={data.genders} onValueChange={v => update({ genders: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('campaignWizard.genderAll')}</SelectItem>
            <SelectItem value="male">{t('campaignWizard.genderMale')}</SelectItem>
            <SelectItem value="female">{t('campaignWizard.genderFemale')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label>{t('campaignWizard.countries')}</Label>
        <Input placeholder="DK, SE, NO" value={data.locations} onChange={e => update({ locations: e.target.value })} />
      </div>
    </div>
  );
}

// --- A/B Variant Editor ---

function VariantEditor({ variants, activeIdx, setActiveIdx, updateVariant, addVariant, duplicateVariant, removeVariant, onAiImage, aiImageGenerating, compact }: {
  variants: AdVariant[];
  activeIdx: number;
  setActiveIdx: (i: number) => void;
  updateVariant: (i: number, p: Partial<AdVariant>) => void;
  addVariant: () => void;
  duplicateVariant: (i: number) => void;
  removeVariant: (i: number) => void;
  onAiImage: () => void;
  aiImageGenerating: boolean;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const v = variants[activeIdx] || variants[0];
  const idx = activeIdx;

  return (
    <div className="space-y-4">
      {!compact && (
        <div className="flex items-center gap-2 mb-2">
          <FlaskConical className="h-5 w-5 text-primary" />
          <h3 className="font-semibold">{t('campaignWizard.adVariants')}</h3>
        </div>
      )}

      {/* Variant tabs */}
      <div className="flex items-center gap-2 flex-wrap">
        {variants.map((variant, i) => (
          <button
            key={variant.id}
            type="button"
            onClick={() => setActiveIdx(i)}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all",
              i === activeIdx
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-muted/50 text-muted-foreground hover:border-primary/30"
            )}
          >
            <FlaskConical className="h-3 w-3" />
            {variant.name}
          </button>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={addVariant} className="gap-1 text-xs h-8" disabled={variants.length >= 5}>
          <Plus className="h-3 w-3" /> {t('campaignWizard.addVariant')}
        </Button>
      </div>

      {/* Variant actions */}
      {variants.length > 1 && (
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => duplicateVariant(idx)} className="gap-1 text-xs h-7" disabled={variants.length >= 5}>
            <Copy className="h-3 w-3" /> {t('campaignWizard.duplicate')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => removeVariant(idx)} className="gap-1 text-xs h-7 text-destructive hover:text-destructive">
            <Trash2 className="h-3 w-3" /> {t('campaignWizard.remove')}
          </Button>
          <span className="text-[10px] text-muted-foreground ml-auto">
            {t('campaignWizard.variantsNote').replace('{count}', String(variants.length))}
          </span>
        </div>
      )}

      {/* Active variant editor */}
      <Card className="border-primary/20">
        <CardContent className="p-4 space-y-4">
          <div className="space-y-2">
            <Label>{t('campaignWizard.primaryText')} *</Label>
            <Textarea
              placeholder={t('campaignWizard.primaryTextPlaceholder')}
              value={v.primaryText}
              onChange={e => updateVariant(idx, { primaryText: e.target.value })}
              rows={compact ? 2 : 3}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>{t('campaignWizard.headline')} *</Label>
              <Input placeholder={t('campaignWizard.headlinePlaceholder')} value={v.headline} onChange={e => updateVariant(idx, { headline: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>{t('campaignWizard.cta')}</Label>
              <Select value={v.callToAction} onValueChange={val => updateVariant(idx, { callToAction: val })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ctaOptions.map(o => <SelectItem key={o.value} value={o.value}>{t(`campaignWizard.${o.label}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label>{t('campaignWizard.description')}</Label>
            <Input placeholder={t('campaignWizard.descriptionPlaceholder')} value={v.description} onChange={e => updateVariant(idx, { description: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label>{t('campaignWizard.linkUrl')}</Label>
            <Input placeholder="https://din-side.dk/landing" value={v.linkUrl} onChange={e => updateVariant(idx, { linkUrl: e.target.value })} />
          </div>
            {/* Aspect Ratio selector */}
            <div className="space-y-2">
              <Label className="text-xs">{t('campaignWizard.format')}</Label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {aspectRatioOptions.map(ar => (
                  <button
                    key={ar.value}
                    type="button"
                    onClick={() => updateVariant(idx, { aspectRatio: ar.value })}
                    className={cn(
                      "px-3 py-1.5 rounded-md text-xs font-medium border transition-all",
                      v.aspectRatio === ar.value
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:border-primary/30"
                    )}
                  >
                    {ar.label} <span className="text-[10px] opacity-70 ml-1">{t(`campaignWizard.${ar.desc}`)}</span>
                  </button>
                ))}
              </div>
            </div>

          {/* Media */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label>{t('campaignWizard.media')}</Label>
              <Button variant="outline" size="sm" onClick={onAiImage} disabled={aiImageGenerating} className="gap-1.5 text-xs">
                {aiImageGenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                {t('campaignWizard.generate')}
              </Button>
            </div>
            {v.imageUrl && (
              <div className={cn("relative rounded-lg overflow-hidden border border-border mx-auto", v.aspectRatio === "9:16" ? "max-w-[200px]" : v.aspectRatio === "4:5" ? "max-w-[280px]" : "w-full")}>
                <img src={v.imageUrl} alt={t('campaignWizard.adPreview')} className={cn("w-full object-cover", aspectRatioClass[v.aspectRatio])} />
                <Button variant="destructive" size="sm" className="absolute top-2 right-2 h-7 text-xs gap-1" onClick={() => updateVariant(idx, { imageUrl: "", aiGeneratedImage: null })}>
                  <X className="h-3 w-3" /> {t('campaignWizard.remove')}
                </Button>
              </div>
            )}
            <Input placeholder="https://" aria-label={t('campaignWizard.imageUrl')} value={v.imageUrl} onChange={e => updateVariant(idx, { imageUrl: e.target.value })} />
            <p className="text-xs text-muted-foreground">{t('campaignWizard.imageUrl')}</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function StepReview({ data, variants }: { data: CampaignData; variants: AdVariant[] }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <Check className="h-5 w-5 text-emerald-600" />
        <h3 className="font-semibold">{t('campaignWizard.stepReview')}</h3>
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground uppercase">{t('campaignWizard.campaign')}</span>
            <Badge variant="outline">{data.name || t('campaignWizard.unnamed')}</Badge>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground uppercase">{t('campaignWizard.goal')}</span>
            <span className="text-sm">{t(`campaignWizard.${objectives.find(o => o.value === data.objective)?.label ?? "objTraffic"}`)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground uppercase">{t('campaignWizard.budget')}</span>
            <span className="text-sm">{data.dailyBudget} {t('campaignWizard.perDay')} ({t(data.budgetLevel === 'campaign' ? 'campaignWizard.campaignBudget' : 'campaignWizard.adSetBudget')})</span>
          </div>
          {variants.length > 1 && (
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground uppercase">{t('campaignWizard.variants')}</span>
              <Badge className="bg-primary/10 text-primary border-primary/20">
                <FlaskConical className="h-3 w-3 mr-1" />
                {variants.length}
              </Badge>
            </div>
          )}
        </CardContent>
      </Card>

      {/* All variant previews */}
      {variants.map((v, i) => (
        <Card key={v.id}>
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground uppercase">
                {variants.length > 1 ? v.name : t('campaignWizard.adPreview')}
              </span>
            </div>
            <div className="border border-border rounded-lg p-4 space-y-3 bg-muted/30">
              <p className="text-sm">{v.primaryText || t('campaignWizard.noPrimaryText')}</p>
              {v.imageUrl && (
                <img src={v.imageUrl} alt={t('campaignWizard.adPreview')} className="w-full rounded-lg max-h-48 object-cover" />
              )}
              <div className="border-t border-border pt-3">
                <p className="text-xs text-muted-foreground">{v.linkUrl || "din-side.dk"}</p>
                <p className="text-sm font-semibold">{v.headline || t('campaignWizard.noHeadline')}</p>
                <p className="text-xs text-muted-foreground">{v.description}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
