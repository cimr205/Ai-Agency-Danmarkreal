import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { type MetaFollowupSettings, useMetaFollowup, useSaveMetaFollowup } from "@/hooks/api/useMetaFollowup";
import { useI18n } from "@/lib/i18n";
import { duration, reasonKey, winRate } from "./metaFollowupText";

const ERRORS = ["EMAIL_INCOMPLETE", "SMS_INCOMPLETE", "NOTHING_TO_DO", "CONFIRM_SERVICE_ONLY"];

/** Reply to a new lead by email and SMS, and hand it to a salesperson. Off until switched on here. */
export function MetaFollowup() {
  const { t, locale } = useI18n();
  const query = useMetaFollowup();
  const save = useSaveMetaFollowup();
  const [form, setForm] = useState<MetaFollowupSettings | null>(null);

  useEffect(() => {
    if (!query.data || form) return;
    setForm(query.data.settings ?? {
      enabled: false, email_enabled: true, sms_enabled: false,
      email_subject: t("metaFollowup.defaultSubject"), email_body: t("metaFollowup.defaultEmail"),
      sms_body: t("metaFollowup.defaultSms"), booking_url: "", salesperson_id: null, service_only: false,
    });
  }, [query.data, form, t]);

  // Only an owner or admin gets the settings back; others see nothing.
  if (!query.data || !form) return null;
  const { people, stats, problems, has_sms_number } = query.data;
  const set = (patch: Partial<MetaFollowupSettings>) => { save.reset(); setForm({ ...form, ...patch }); };
  const toggle = (id: string, key: "enabled" | "email_enabled" | "sms_enabled", label: string) => (
    <div className="flex items-center gap-3">
      <Switch id={id} checked={form[key]} onCheckedChange={(v) => set({ [key]: v })} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
  const message = save.error ? (save.error as { message?: string }).message ?? "" : "";
  const errorKey = ERRORS.find((code) => message.includes(code)) ?? (message.includes("booking_url") ? "booking" : "generic");
  const units = { seconds: t("metaFollowup.seconds"), minutes: t("metaFollowup.minutes") };
  const tooFew = t("metaFollowup.tooFew");

  return (
    <section className="space-y-4 border-t border-border pt-6">
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-foreground">{t("metaFollowup.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("metaFollowup.explain")}</p>
      </div>

      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); save.mutate(form); }}>
        <div className="space-y-1.5">
          <Label htmlFor="followup-seller">{t("metaFollowup.salesperson")}</Label>
          <Select value={form.salesperson_id ?? ""} onValueChange={(v) => set({ salesperson_id: v })}>
            <SelectTrigger id="followup-seller"><SelectValue placeholder={t("metaFollowup.choose")} /></SelectTrigger>
            <SelectContent>
              {people.map((p) => (
                <SelectItem key={p.user_id} value={p.user_id}>
                  {p.name}{p.gmail ? "" : ` (${t("metaFollowup.noGmail")})`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="followup-booking">{t("metaFollowup.booking")}</Label>
          <Input id="followup-booking" type="url" value={form.booking_url} onChange={(e) => set({ booking_url: e.target.value })} />
          <p className="text-xs text-muted-foreground">{t("metaFollowup.placeholders")}</p>
        </div>

        {toggle("followup-email", "email_enabled", t("metaFollowup.email"))}
        {form.email_enabled && (
          <div className="space-y-2">
            <Input aria-label={t("metaFollowup.subject")} maxLength={200} value={form.email_subject} onChange={(e) => set({ email_subject: e.target.value })} />
            <Textarea aria-label={t("metaFollowup.emailBody")} rows={6} maxLength={4000} value={form.email_body} onChange={(e) => set({ email_body: e.target.value })} />
          </div>
        )}

        {toggle("followup-sms", "sms_enabled", t("metaFollowup.sms"))}
        {form.sms_enabled && (
          <div className="space-y-2">
            {!has_sms_number && <p className="text-sm text-destructive">{t("metaFollowup.noNumber")}</p>}
            <Textarea aria-label={t("metaFollowup.smsBody")} rows={3} maxLength={320} value={form.sms_body} onChange={(e) => set({ sms_body: e.target.value })} />
          </div>
        )}

        <div className="flex items-start gap-3">
          <Checkbox id="followup-service" checked={form.service_only} onCheckedChange={(v) => set({ service_only: v === true })} />
          <Label htmlFor="followup-service" className="text-sm font-normal leading-snug">{t("metaFollowup.serviceOnly")}</Label>
        </div>
        {toggle("followup-enabled", "enabled", t("metaFollowup.enabled"))}
        {save.error && <p role="alert" className="text-sm text-destructive">{t(`metaFollowup.errors.${errorKey}`)}</p>}
        {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">{t("metaFollowup.saved")}</p>}
        <Button type="submit" disabled={save.isPending}>{t("metaFollowup.save")}</Button>
      </form>

      <div className="space-y-2 text-sm">
        <h4 className="font-medium text-foreground">{t("metaFollowup.results")}</h4>
        {stats.leads === 0 ? (
          <p className="text-muted-foreground">{t("metaFollowup.none")}</p>
        ) : (
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
            {[
              ["leads", String(stats.leads)],
              ["withinMinute", `${stats.within_minute}/${stats.leads}`],
              ["median", duration(stats.median_seconds, units)],
              ["p90", duration(stats.p90_seconds, units)],
              ["wonFast", winRate(stats.fast_won, stats.within_minute) ?? tooFew],
              ["wonSlow", winRate(stats.slow_won, stats.slow) ?? tooFew],
            ].map(([key, value]) => (
              <div key={key} className="contents">
                <dt className="text-muted-foreground">{t(`metaFollowup.${key}`)}</dt>
                <dd className="text-right text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {problems.length > 0 && (
          <div>
            <p className="font-medium text-foreground">{t("metaFollowup.problems")}</p>
            <ul className="text-muted-foreground">
              {problems.map((p, i) => (
                <li key={i}>
                  {new Date(p.created_at).toLocaleString(locale)} · {p.name} · {t(`metaFollowup.channel.${p.channel}`)}: {t(`metaFollowup.reasons.${reasonKey(p.status, p.reason)}`)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
