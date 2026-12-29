import { withOtherCurrencies } from "@/lib/money";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, CircleDashed, Loader2, Pause, Play, Search, Square, Target } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useI18n } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { useAppBase } from "@/components/dashboard/cockpit";
import { useBusinessFacts } from "@/hooks/api/useBusinessMemory";
import { useActionPolicies } from "@/hooks/api/useActionPolicies";
import { type GrowthMission, useConnections, useCreateMission, useGrowthMissions, useMissionScorecard, useRunMissionResearch, useSetMissionStatus } from "@/hooks/api/useGrowthPlan";
import { checkMissionDraft, nextStep, rankInitiatives, type GoalType, type RankedInitiative } from "@/lib/growthPlan";
import { INTERVIEW_TOPICS } from "@/lib/businessInterview";

export default function GrowthPlanPage() {
  const { t, locale } = useI18n();
  const base = useAppBase();
  const { roles } = useAuth();
  const isAdmin = roles.some((r) => ["owner", "company_admin", "system_admin"].includes(r.role));
  const { data: facts = [], isLoading: factsLoading } = useBusinessFacts();
  const { data: policies = [] } = useActionPolicies();
  const { data: connections, isLoading: connLoading } = useConnections();
  const { data: missions = [] } = useGrowthMissions();
  const createMission = useCreateMission();
  const setStatus = useSetMissionStatus();
  const [chosen, setChosen] = useState<RankedInitiative | null>(null);
  const [target, setTarget] = useState("");
  const [days, setDays] = useState("");
  const [budget, setBudget] = useState("0");

  const input = useMemo(() => ({
    confirmedFactKeys: facts.filter((f) => f.approval_status === "confirmed").map((f) => f.memory_key),
    pendingFactCount: facts.filter((f) => f.approval_status === "pending" || f.pending_value != null).length,
    connections: connections ?? {},
    grantedActions: policies.filter((p) => p.status === "active").map((p) => p.action_name),
    activeMissionGoalTypes: missions.filter((m) => m.status === "active").map((m) => m.goal_type as GoalType),
  }), [facts, connections, policies, missions]);
  const ranked = useMemo(() => rankInitiatives(input), [input]);
  const step = useMemo(() => nextStep(input, ranked), [input, ranked]);
  const top3 = ranked.slice(0, 3);
  const dateTag = locale === "da" ? "da-DK" : locale === "de" ? "de-DE" : "en-GB";
  const fmt = (v: string) => new Intl.DateTimeFormat(dateTag, { dateStyle: "medium", timeStyle: "short" }).format(new Date(v));
  const factLabel = (key: string) => {
    const topic = INTERVIEW_TOPICS.find((x) => x.key === key);
    return topic ? t(`businessMemory.topics.${topic.id}.label`) : key;
  };

  const choose = (i: RankedInitiative) => {
    setChosen(i);
    setTarget(String(i.defaultTarget));
    setDays(String(i.defaultDays));
    setBudget("0");
  };

  const start = async () => {
    if (!chosen) return;
    const draft = { goalType: chosen.goalType, target: Number(target), deadline: new Date(Date.now() + Number(days) * 86_400_000), budget: Number(budget) };
    const issues = checkMissionDraft(draft);
    if (issues.length) { toast.error(issues.map((i) => t(`growthPlan.issues.${i}`)).join(" ")); return; }
    try {
      const m = await createMission.mutateAsync({ ...draft, title: t(`growthPlan.initiatives.${chosen.id}.title`), strategy: chosen.id });
      toast.success(m?.status === "active" ? t("growthPlan.missionStarted") : t("growthPlan.missionDrafted"));
      setChosen(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("growthPlan.errors.generic"));
    }
  };

  const changeStatus = async (id: string, status: "active" | "paused" | "stopped") => {
    try { await setStatus.mutateAsync({ id, status }); }
    catch (error) { toast.error(error instanceof Error ? error.message : t("growthPlan.errors.generic")); }
  };

  if (factsLoading || connLoading) {
    return <div className="flex items-center gap-3 p-6 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("common.loading")}</div>;
  }

  const stepLink = (() => {
    switch (step.kind) {
      case "confirm_facts": case "answer_interview": return `${base}/workspace/memory`;
      case "connect": return `${base}/workspace/connected-apps`;
      case "grant_permission": return `${base}/workspace/permissions`;
      default: return null;
    }
  })();
  const stepText = step.kind === "confirm_facts" ? t("growthPlan.next.confirm_facts").replace("{count}", String(step.count))
    : step.kind === "connect" ? `${t("growthPlan.next.connect")} ${t(`growthPlan.connections.${step.connection}`)}`
    : step.kind === "grant_permission" ? `${t("growthPlan.next.grant_permission")}`
    : step.kind === "start_mission" ? `${t("growthPlan.next.start_mission")} ${t(`growthPlan.initiatives.${step.initiative}.title`)}`
    : t("growthPlan.next.answer_interview");

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold text-foreground">{t("growthPlan.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("growthPlan.intro")}</p>
      </div>

      <Card className="border-primary/40">
        <CardHeader>
          <CardDescription>{t("growthPlan.nextTitle")}</CardDescription>
          <CardTitle className="text-lg">{stepText}</CardTitle>
        </CardHeader>
        {stepLink && (
          <CardContent>
            <Button asChild><Link to={stepLink}>{t("growthPlan.go")}<ArrowRight className="h-4 w-4" /></Link></Button>
          </CardContent>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader><CardDescription>{t("growthPlan.verifiedFacts")}</CardDescription>
            <CardTitle>{input.confirmedFactKeys.length}</CardTitle></CardHeader>
          <CardContent className="text-xs text-muted-foreground">{t("growthPlan.pendingFacts")}: {input.pendingFactCount}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardDescription>{t("growthPlan.permissions")}</CardDescription>
            <CardTitle>{input.grantedActions.length}</CardTitle></CardHeader>
          <CardContent className="text-xs text-muted-foreground">{t("growthPlan.permissionsHint")}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardDescription>{t("growthPlan.connectionsTitle")}</CardDescription></CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {(Object.keys(connections ?? {}) as Array<keyof NonNullable<typeof connections>>).map((c) => (
              <Badge key={c} variant={connections?.[c] ? "default" : "outline"}>
                {connections?.[c] ? <CheckCircle2 className="mr-1 h-3 w-3" /> : <CircleDashed className="mr-1 h-3 w-3" />}
                {t(`growthPlan.connections.${c}`)}
              </Badge>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-foreground">{t("growthPlan.initiativesTitle")}</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {top3.map((i) => (
            <Card key={i.id} className={chosen?.id === i.id ? "border-primary" : undefined}>
              <CardHeader>
                <CardTitle className="text-base">{t(`growthPlan.initiatives.${i.id}.title`)}</CardTitle>
                <CardDescription>{t(`growthPlan.initiatives.${i.id}.why`)}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <Badge variant={i.ready ? "default" : "secondary"}>{i.ready ? t("growthPlan.ready") : t("growthPlan.notReady")}</Badge>
                {i.missingFacts.length > 0 && <p className="text-muted-foreground">{t("growthPlan.missingFacts")}: {i.missingFacts.map(factLabel).join(", ")}</p>}
                {i.missingConnections.length > 0 && <p className="text-muted-foreground">{t("growthPlan.missingConnections")}: {i.missingConnections.map((c) => t(`growthPlan.connections.${c}`)).join(", ")}</p>}
                {i.missingPermissions.length > 0 && <p className="text-muted-foreground">{t("growthPlan.missingPermissions")}: {i.missingPermissions.length}</p>}
                <Button size="sm" variant={i.ready ? "default" : "outline"} disabled={!i.ready} onClick={() => choose(i)}>
                  <Target className="h-4 w-4" />{t("growthPlan.choose")}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {chosen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t(`growthPlan.initiatives.${chosen.id}.title`)}</CardTitle>
            <CardDescription>{isAdmin ? t("growthPlan.startHint") : t("growthPlan.draftHint")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); void start(); }}>
              <div className="space-y-1">
                <Label htmlFor="mission-target">{t(`growthPlan.goalUnit.${chosen.goalType}`)}</Label>
                <Input id="mission-target" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mission-days">{t("growthPlan.days")}</Label>
                <Input id="mission-days" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mission-budget">{t("growthPlan.budget")}</Label>
                <Input id="mission-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
              </div>
              <div className="flex items-end gap-2">
                <Button type="submit" disabled={createMission.isPending}>
                  {createMission.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isAdmin ? t("growthPlan.start") : t("growthPlan.propose")}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setChosen(null)}>{t("common.cancel")}</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("growthPlan.missionsTitle")}</CardTitle>
          <CardDescription>{t("growthPlan.missionsIntro")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {missions.length === 0 && <p className="text-sm text-muted-foreground">{t("growthPlan.noMissions")}</p>}
          {missions.map((m) => (
            <div key={m.id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{m.title}</span>
                <Badge variant="outline">{t(`growthPlan.status.${m.status}`)}</Badge>
                <span className="text-xs text-muted-foreground">{t("growthPlan.deadline")}: {fmt(m.deadline)}</span>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <Progress value={Math.min(100, (Number(m.progress_value) / Number(m.target_value)) * 100)} className="h-2" />
                <span className="whitespace-nowrap text-xs text-muted-foreground">{Number(m.progress_value)} / {Number(m.target_value)}</span>
              </div>
              {Number(m.budget_amount) > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">{t("growthPlan.spent")}: {Number(m.spent_amount)} / {Number(m.budget_amount)} {m.budget_currency}</p>
              )}
              <MissionResults mission={m} canRun={isAdmin} />
              {isAdmin && ["draft", "active", "paused"].includes(m.status) && (
                <div className="mt-2 flex gap-2">
                  {m.status !== "active" && <Button size="sm" variant="outline" onClick={() => changeStatus(m.id, "active")}><Play className="h-4 w-4" />{t("growthPlan.resume")}</Button>}
                  {m.status === "active" && <Button size="sm" variant="outline" onClick={() => changeStatus(m.id, "paused")}><Pause className="h-4 w-4" />{t("growthPlan.pause")}</Button>}
                  <Button size="sm" variant="ghost" onClick={() => changeStatus(m.id, "stopped")}><Square className="h-4 w-4" />{t("growthPlan.stop")}</Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function MissionResults({ mission, canRun }: { mission: GrowthMission; canRun: boolean }) {
  const { t } = useI18n();
  const { data: card } = useMissionScorecard(mission.id);
  const run = useRunMissionResearch();
  const research = async () => {
    try {
      const r = await run.mutateAsync(mission.id);
      if (r?.kind === "needs_facts") toast.error(t("growthPlan.research.needsFacts"));
      else if (r?.kind === "blocked") toast.error(`${t("growthPlan.research.blocked")} (${r.reason})`);
      else toast.success(t("growthPlan.research.done"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("growthPlan.errors.generic"));
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
      {card && (
        <>
          <span>{t("growthPlan.card.leads")}: {card.leads_created}</span>
          <span>{t("growthPlan.card.quotes")}: {card.quotes_sent} / {card.quotes_accepted}</span>
          <span>{t("growthPlan.card.paid")}: {card.paid_deals} ({withOtherCurrencies(`${Number(card.paid_revenue)} ${card.currency}`, Number(card.paid_revenue), card.paid_revenue_other)})</span>
          <span>{t("growthPlan.card.net")}: {Number(card.revenue_after_mission_spend)} {card.currency}</span>
        </>
      )}
      {canRun && mission.status === "active" && mission.goal_type === "qualified_leads" && (
        <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => void research()}>
          {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}{t("growthPlan.research.run")}
        </Button>
      )}
    </div>
  );
}
