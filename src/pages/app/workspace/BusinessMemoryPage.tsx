import { useMemo, useState } from "react";
import { Check, Download, Globe, Loader2, Pencil, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useI18n } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import {
  INTERVIEW_TOPICS, factText, interviewProgress, nextQuestions, type InterviewTopic,
} from "@/lib/businessInterview";
import {
  useBusinessFacts, useConfirmFacts, useCorrectFact, useForgetFact, useImportAnalysisFacts,
  useLatestBusinessAnalysis, useProposeFact, useRejectFact, type BusinessFact,
} from "@/hooks/api/useBusinessMemory";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export default function BusinessMemoryPage() {
  const { t } = useI18n();
  const { roles } = useAuth();
  const canConfirm = roles.some((r) => ["owner", "company_admin", "system_admin"].includes(r.role));
  const { data: facts = [], isLoading } = useBusinessFacts();
  const { data: analysis } = useLatestBusinessAnalysis();
  const propose = useProposeFact();
  const confirm = useConfirmFacts();
  const correct = useCorrectFact();
  const reject = useRejectFact();
  const forget = useForgetFact();
  const importFacts = useImportAnalysisFacts();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  const questions = useMemo(() => nextQuestions(facts), [facts]);
  const progress = useMemo(() => interviewProgress(facts), [facts]);
  const pending = facts.filter((f) => f.approval_status === "pending" || f.pending_value != null);
  const confirmed = facts.filter((f) => f.approval_status === "confirmed");
  const topicLabel = (key: string) => {
    const topic = INTERVIEW_TOPICS.find((x) => x.key === key);
    return topic ? t(`businessMemory.topics.${topic.id}.label`) : key;
  };

  const answer = async (topic: InterviewTopic) => {
    const text = (answers[topic.key] ?? "").trim();
    if (text.length < 2) return;
    try {
      await propose.mutateAsync({ key: topic.key, value: { text }, memoryClass: topic.memoryClass });
      setAnswers((a) => ({ ...a, [topic.key]: "" }));
    } catch (error) {
      toast.error(errorText(error, t("businessMemory.errors.generic")));
    }
  };

  const run = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await fn();
      toast.success(success);
    } catch (error) {
      toast.error(errorText(error, t("businessMemory.errors.generic")));
    }
  };

  const exportFacts = () => {
    const blob = new Blob([JSON.stringify(facts, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "business-memory.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return <div className="flex items-center gap-3 p-6 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("common.loading")}</div>;
  }

  const sourceBadge = (f: BusinessFact, pendingChange = false) => (
    <Badge variant="outline">{t(`businessMemory.source.${(pendingChange ? f.pending_source_type : f.source_type) ?? "system"}`)}</Badge>
  );

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold text-foreground">{t("businessMemory.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("businessMemory.intro")}</p>
        <div className="flex max-w-xl items-center gap-3">
          <Progress value={(progress.confirmed / progress.total) * 100} className="h-2" />
          <span className="whitespace-nowrap text-xs text-muted-foreground">
            {progress.confirmed}/{progress.total} {t("businessMemory.confirmedShort")}
          </span>
        </div>
      </div>

      {analysis && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 pt-6">
            <Globe className="h-4 w-4 text-muted-foreground" />
            <span className="flex-1 text-sm text-foreground">{t("businessMemory.importHint")} {analysis.website}</span>
            <Button variant="outline" size="sm" disabled={importFacts.isPending}
              onClick={() => run(() => importFacts.mutateAsync(analysis.id), t("businessMemory.imported"))}>
              {importFacts.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("businessMemory.import")}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("businessMemory.interviewTitle")}</CardTitle>
          <CardDescription>{t("businessMemory.interviewIntro")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {questions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("businessMemory.interviewDone")}</p>
          ) : questions.map((topic) => (
            <form key={topic.key} className="space-y-2" onSubmit={(e) => { e.preventDefault(); void answer(topic); }}>
              <label htmlFor={`q-${topic.key}`} className="text-sm font-medium text-foreground">
                {t(`businessMemory.topics.${topic.id}.question`)}
              </label>
              <Textarea id={`q-${topic.key}`} rows={2} maxLength={4000} value={answers[topic.key] ?? ""}
                placeholder={t(`businessMemory.topics.${topic.id}.hint`)}
                onChange={(e) => setAnswers((a) => ({ ...a, [topic.key]: e.target.value }))} />
              <Button type="submit" size="sm" disabled={propose.isPending || (answers[topic.key] ?? "").trim().length < 2}>
                {t("businessMemory.saveAnswer")}
              </Button>
            </form>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">{t("businessMemory.summaryTitle")}</CardTitle>
            <CardDescription>{t("businessMemory.summaryIntro")}</CardDescription>
          </div>
          {canConfirm && pending.length > 0 && (
            <Button size="sm" disabled={confirm.isPending}
              onClick={() => run(() => confirm.mutateAsync(pending.map((f) => f.id)), t("businessMemory.confirmed"))}>
              <Check className="h-4 w-4" />{t("businessMemory.confirmAll")}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {pending.length === 0 && <p className="text-sm text-muted-foreground">{t("businessMemory.nothingPending")}</p>}
          {pending.map((f) => (
            <div key={f.id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{topicLabel(f.memory_key)}</span>
                {sourceBadge(f, f.pending_value != null)}
                {f.pending_value != null && <Badge variant="secondary">{t("businessMemory.conflict")}</Badge>}
              </div>
              {f.pending_value != null ? (
                <div className="mt-2 grid gap-1 text-sm">
                  <span className="text-muted-foreground">{t("businessMemory.current")}: {factText(f.value)}</span>
                  <span className="text-foreground">{t("businessMemory.proposed")}: {factText(f.pending_value)}</span>
                </div>
              ) : (
                <p className="mt-2 text-sm text-foreground">{factText(f.value)}</p>
              )}
              {f.source_ref && <p className="mt-1 break-all text-xs text-muted-foreground">{f.source_ref}</p>}
              {canConfirm && (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => run(() => confirm.mutateAsync([f.id]), t("businessMemory.confirmed"))}>
                    <Check className="h-4 w-4" />{t("businessMemory.confirm")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => run(() => reject.mutateAsync(f.id), t("businessMemory.rejected"))}>
                    <X className="h-4 w-4" />{t("businessMemory.reject")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">{t("businessMemory.confirmedTitle")}</CardTitle>
            <CardDescription>{t("businessMemory.confirmedIntro")}</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={exportFacts}><Download className="h-4 w-4" />{t("businessMemory.export")}</Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {confirmed.length === 0 && <p className="text-sm text-muted-foreground">{t("businessMemory.nothingConfirmed")}</p>}
          {confirmed.map((f) => (
            <div key={f.id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{topicLabel(f.memory_key)}</span>
                <Badge variant="outline">{t(`businessMemory.class.${f.memory_class}`)}</Badge>
                {sourceBadge(f)}
                <span className="text-xs text-muted-foreground">v{f.version}</span>
              </div>
              {editing === f.id ? (
                <form className="mt-2 space-y-2" onSubmit={(e) => {
                  e.preventDefault();
                  if (editText.trim().length < 1) return;
                  void run(() => correct.mutateAsync({ id: f.id, value: { text: editText.trim() } }), t("businessMemory.corrected"))
                    .then(() => setEditing(null));
                }}>
                  <Textarea rows={2} value={editText} maxLength={4000} onChange={(e) => setEditText(e.target.value)} />
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={correct.isPending}>{t("businessMemory.saveCorrection")}</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
                  </div>
                </form>
              ) : (
                <p className="mt-2 text-sm text-foreground">{factText(f.value)}</p>
              )}
              {canConfirm && editing !== f.id && (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => { setEditing(f.id); setEditText(factText(f.value)); }}>
                    <Pencil className="h-4 w-4" />{t("businessMemory.correct")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => run(() => forget.mutateAsync(f.id), t("businessMemory.forgotten"))}>
                    <Trash2 className="h-4 w-4" />{t("businessMemory.forget")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
