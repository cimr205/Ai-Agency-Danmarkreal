import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useMetaCapiStatus, useSaveMetaCapi, useTestMetaCapi } from "@/hooks/api/useMetaCapi";
import { useI18n } from "@/lib/i18n";

const KNOWN_ERRORS = ["INVALID_DATASET", "TOKEN_REQUIRED", "CONSENT_REQUIRED", "TEST_CODE_REQUIRED"];

/** Send qualified, won and paid leads back to Meta. Off until switched on here. */
export function MetaConversions() {
  const { t, locale } = useI18n();
  const status = useMetaCapiStatus();
  const save = useSaveMetaCapi();
  const test = useTestMetaCapi();
  const [datasetId, setDatasetId] = useState("");
  const [token, setToken] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [consent, setConsent] = useState(false);
  const [testCode, setTestCode] = useState("");

  useEffect(() => {
    if (!status.data) return;
    setDatasetId(status.data.datasetId);
    setEnabled(status.data.enabled);
    setConsent(status.data.enabled);
  }, [status.data]);

  const say = (error: unknown) => {
    const code = error instanceof Error ? error.message : "";
    return KNOWN_ERRORS.includes(code) ? t(`metaCapi.errors.${code}`) : t("metaCapi.errors.generic");
  };

  if (status.isLoading) return null;
  // Only an owner or admin gets a status back.
  if (status.error) return <p className="text-sm text-muted-foreground">{t("metaCapi.unavailable")}</p>;
  const data = status.data!;

  return (
    <section className="space-y-4 border-t border-border pt-6">
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-foreground">{t("metaCapi.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("metaCapi.explain")}</p>
        <p className="text-sm text-muted-foreground">{t("metaCapi.whatIsSent")}</p>
      </div>

      {data.pausedReason && (
        <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
          {t("metaCapi.paused")} {data.pausedReason}
        </p>
      )}

      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ datasetId, token, enabled, consent }, { onSuccess: () => setToken("") });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="capi-dataset">{t("metaCapi.datasetId")}</Label>
          <Input id="capi-dataset" inputMode="numeric" value={datasetId} onChange={(e) => setDatasetId(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="capi-token">{t("metaCapi.token")}</Label>
          <Input
            id="capi-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)}
            placeholder={data.configured ? t("metaCapi.tokenSaved") : ""}
          />
          <p className="text-xs text-muted-foreground">{t("metaCapi.tokenHelp")}</p>
        </div>
        <div className="flex items-start gap-3">
          <Checkbox id="capi-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} />
          <Label htmlFor="capi-consent" className="text-sm font-normal leading-snug">{t("metaCapi.consent")}</Label>
        </div>
        <div className="flex items-center gap-3">
          <Switch id="capi-enabled" checked={enabled} onCheckedChange={setEnabled} />
          <Label htmlFor="capi-enabled">{t("metaCapi.enabled")}</Label>
        </div>
        {save.error && <p role="alert" className="text-sm text-destructive">{say(save.error)}</p>}
        {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">{t("metaCapi.saved")}</p>}
        <Button type="submit" disabled={save.isPending || (enabled && !consent)}>{t("metaCapi.save")}</Button>
      </form>

      {data.configured && (
        <div className="space-y-3">
          <p className="text-sm tabular-nums text-muted-foreground">
            {t("metaCapi.sent")}: {data.sent} · {t("metaCapi.waiting")}: {data.pending} · {t("metaCapi.failed")}: {data.failed}
            {data.lastSentAt && ` · ${t("metaCapi.lastSent")}: ${new Date(data.lastSentAt).toLocaleString(locale)}`}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="capi-test">{t("metaCapi.testCode")}</Label>
              <Input id="capi-test" value={testCode} onChange={(e) => setTestCode(e.target.value)} placeholder="TEST12345" />
            </div>
            <Button type="button" variant="outline" disabled={test.isPending || !testCode} onClick={() => test.mutate(testCode)}>
              {t("metaCapi.test")}
            </Button>
          </div>
          {test.data && (
            <p role="status" className="text-sm text-muted-foreground">
              {test.data.ok ? t("metaCapi.testOk") : `${t("metaCapi.testFailed")} ${test.data.message ?? ""}`}
            </p>
          )}
          {test.error && <p role="alert" className="text-sm text-destructive">{say(test.error)}</p>}
        </div>
      )}
    </section>
  );
}
