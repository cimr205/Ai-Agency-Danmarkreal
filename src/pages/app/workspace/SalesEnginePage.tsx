import { useState } from "react";
import { CalendarCheck, CheckCircle2, CreditCard, ExternalLink, Loader2, PauseCircle, PlayCircle, RotateCcw, ShieldQuestion, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  type ConsentHow, type ControlRoomRequest, type SalesJourney, useQualifyLeads, useRecordConsent, useAutopilotSettings, useBookingSettings, useCancelMeeting, useCompleteMeeting,
  useControlRoomRequests, useDecideRequest, useJourneySteps, useMeetings, useRollbackStrategy, useSalesJourneys, useSaveBookingSettings,
  useConnectStripe, useDisconnectStripe, useMerchantAccount, useSetAutopilot, useStrategies,
} from "@/hooks/api/useSalesEngine";
import { useGrowthMissions } from "@/hooks/api/useGrowthPlan";

function useFmt() {
  const { locale } = useI18n();
  const tag = locale === "da" ? "da-DK" : locale === "de" ? "de-DE" : "en-GB";
  return {
    date: (iso: string) => new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)),
    money: (n: number, c = "DKK") => new Intl.NumberFormat(tag, { style: "currency", currency: c, maximumFractionDigits: 0 }).format(n),
  };
}

function useFail() {
  const { t } = useI18n();
  return (error: unknown) => toast.error(error instanceof Error ? error.message : t("salesEngine.errors.generic"));
}

function Loading() {
  const { t } = useI18n();
  return <div className="flex items-center gap-3 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("common.loading")}</div>;
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{text}</p>;
}

function RequestCard({ r }: { r: ControlRoomRequest }) {
  const { t } = useI18n();
  const fmt = useFmt();
  const fail = useFail();
  const decide = useDecideRequest();
  const complete = useCompleteMeeting();
  const [mode, setMode] = useState<"none" | "rule" | "correct">("none");
  const [perDay, setPerDay] = useState("20");
  const [maxAmount, setMaxAmount] = useState(r.amount ? String(r.amount) : "");
  const [value, setValue] = useState("");
  const busy = decide.isPending || complete.isPending;
  const meetingId = (r.data_basis as { meeting_id?: string } | null)?.meeting_id;

  const run = async (p: Promise<unknown>, ok: string) => {
    try { await p; toast.success(t(ok)); setMode("none"); } catch (e) { fail(e); }
  };

  return (
    <Card data-testid={`request-${r.id}`}>
      <CardHeader className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{t(`salesEngine.kind.${r.kind}`)}</Badge>
          {r.action_name && <Badge variant="secondary">{r.action_name}</Badge>}
          <span className="text-xs text-muted-foreground">{fmt.date(r.created_at)}</span>
        </div>
        <CardTitle className="text-base">{r.title}</CardTitle>
        <CardDescription>{r.why}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <dl className="grid gap-2 sm:grid-cols-2">
          {r.recipient && <div><dt className="text-muted-foreground">{t("salesEngine.request.recipient")}</dt><dd className="text-foreground">{r.recipient}</dd></div>}
          {r.amount != null && <div><dt className="text-muted-foreground">{t("salesEngine.request.amount")}</dt><dd className="text-foreground">{fmt.money(Number(r.amount), r.currency ?? "DKK")}</dd></div>}
          {r.consequence_accept && <div><dt className="text-muted-foreground">{t("salesEngine.request.ifYes")}</dt><dd className="text-foreground">{r.consequence_accept}</dd></div>}
          {r.consequence_reject && <div><dt className="text-muted-foreground">{t("salesEngine.request.ifNo")}</dt><dd className="text-foreground">{r.consequence_reject}</dd></div>}
          {r.uncertainty && <div><dt className="text-muted-foreground">{t("salesEngine.request.uncertainty")}</dt><dd className="text-foreground">{r.uncertainty}</dd></div>}
        </dl>
        {r.data_basis && Object.keys(r.data_basis as object).length > 0 && (
          <details className="rounded-md bg-muted/50 p-2">
            <summary className="cursor-pointer text-xs text-muted-foreground">{t("salesEngine.request.basis")}</summary>
            <pre className="mt-2 whitespace-pre-wrap break-all text-xs text-foreground">{JSON.stringify(r.data_basis, null, 2)}</pre>
          </details>
        )}

        <div className="flex flex-wrap gap-2">
          {meetingId ? (
            <>
              <Button size="sm" disabled={busy} onClick={() => run(complete.mutateAsync({ meetingId, outcome: "held" }), "salesEngine.toast.meetingHeld")}>
                <CheckCircle2 className="mr-1 h-4 w-4" />{t("salesEngine.meetings.held")}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run(complete.mutateAsync({ meetingId, outcome: "no_show" }), "salesEngine.toast.meetingNoShow")}>
                {t("salesEngine.meetings.noShow")}
              </Button>
            </>
          ) : (
            <>
              {r.autopilot_action_id && (
                <Button size="sm" disabled={busy} onClick={() => run(decide.mutateAsync({ requestId: r.id, decision: "approved_once" }), "salesEngine.toast.approved")}>
                  <CheckCircle2 className="mr-1 h-4 w-4" />{t("salesEngine.request.approveOnce")}
                </Button>
              )}
              {r.action_name && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setMode(mode === "rule" ? "none" : "rule")}>{t("salesEngine.request.alwaysAllow")}</Button>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setMode(mode === "correct" ? "none" : "correct")}>{t("salesEngine.request.correct")}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(decide.mutateAsync({ requestId: r.id, decision: "rejected" }), "salesEngine.toast.rejected")}>
                <XCircle className="mr-1 h-4 w-4" />{t("salesEngine.request.reject")}
              </Button>
            </>
          )}
        </div>

        {mode === "rule" && (
          <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-3">
            <div className="space-y-1"><Label htmlFor={`pd-${r.id}`}>{t("salesEngine.rule.perDay")}</Label>
              <Input id={`pd-${r.id}`} type="number" min={1} value={perDay} onChange={(e) => setPerDay(e.target.value)} /></div>
            {r.amount != null && (
              <div className="space-y-1"><Label htmlFor={`ma-${r.id}`}>{t("salesEngine.rule.maxAmount")}</Label>
                <Input id={`ma-${r.id}`} type="number" min={0} value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} /></div>
            )}
            <div className="flex items-end">
              <Button size="sm" disabled={busy || !(Number(perDay) > 0)} onClick={() => run(decide.mutateAsync({ requestId: r.id, decision: "rule_granted",
                rule: { max_per_day: Number(perDay), max_amount: maxAmount ? Number(maxAmount) : null, currency: maxAmount ? (r.currency ?? "DKK") : null } }), "salesEngine.toast.ruleGranted")}>
                {t("salesEngine.rule.save")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground sm:col-span-3">{t("salesEngine.rule.hint")}</p>
          </div>
        )}
        {mode === "correct" && (
          <div className="space-y-2 rounded-md border border-border p-3">
            <Label htmlFor={`c-${r.id}`}>{t("salesEngine.correct.label")}</Label>
            <Textarea id={`c-${r.id}`} value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("salesEngine.correct.placeholder")} />
            <p className="text-xs text-muted-foreground">{t("salesEngine.correct.hint")}</p>
            <Button size="sm" disabled={busy || value.trim().length < 2} onClick={() => run(decide.mutateAsync({ requestId: r.id, decision: "corrected",
              correction: { key: r.fact_key ?? `control_room.${r.action_name?.replace(/[^a-z0-9.]/g, "_") ?? "answer"}`, value: value.trim() } }), "salesEngine.toast.corrected")}>
              {t("salesEngine.correct.save")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function RequestsTab() {
  const { t } = useI18n();
  const fmt = useFmt();
  const open = useControlRoomRequests("open");
  const decided = useControlRoomRequests("decided");
  if (open.isLoading) return <Loading />;
  return (
    <div className="space-y-6">
      {open.data?.length ? open.data.map((r) => <RequestCard key={r.id} r={r} />) : <Empty text={t("salesEngine.requests.empty")} />}
      {!!decided.data?.length && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">{t("salesEngine.requests.history")}</h3>
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {decided.data.slice(0, 20).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span className="text-foreground">{r.title}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{t(`salesEngine.status.${r.status}`)}</Badge>{r.decided_at && fmt.date(r.decided_at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const CONSENT_HOW: ConsentHow[] = ["in_person", "phone", "written", "form"];
const localDay = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

function ConsentDialog({ j, onClose }: { j: SalesJourney; onClose: () => void }) {
  const { t } = useI18n();
  const fail = useFail();
  const record = useRecordConsent();
  const [how, setHow] = useState<ConsentHow | "">("");
  const [day, setDay] = useState(localDay);
  const [statement, setStatement] = useState("");
  const ready = !!how && !!day && day <= localDay() && statement.trim().length >= 10;
  const save = async () => {
    if (!how || !ready) return;
    try {
      // Local start of the day; today's consent is stamped now, never in the future.
      const obtainedAt = (day === localDay() ? new Date() : new Date(`${day}T00:00:00`)).toISOString();
      await record.mutateAsync({ customerId: j.customer_id, how, obtainedAt, statement: statement.trim() });
      toast.success(t("salesEngine.consent.saved"));
      onClose();
    } catch (e) { fail(e); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("salesEngine.consent.title")}</DialogTitle>
          <DialogDescription>{j.customers?.name} · {j.customers?.email}</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("salesEngine.consent.hint")}</p>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="consent-how">{t("salesEngine.consent.how")}</Label>
            <Select value={how} onValueChange={(v) => setHow(v as ConsentHow)}>
              <SelectTrigger id="consent-how"><SelectValue placeholder={t("salesEngine.consent.choose")} /></SelectTrigger>
              <SelectContent>{CONSENT_HOW.map((h) => <SelectItem key={h} value={h}>{t(`salesEngine.consent.how_${h}`)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="consent-day">{t("salesEngine.consent.date")}</Label>
            <Input id="consent-day" type="date" max={localDay()} value={day} onChange={(e) => setDay(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="consent-text">{t("salesEngine.consent.statement")}</Label>
            <Textarea id="consent-text" maxLength={1000} placeholder={t("salesEngine.consent.placeholder")} value={statement} onChange={(e) => setStatement(e.target.value)} />
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!ready || record.isPending} onClick={save}>{t("salesEngine.consent.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const needsApproval = (j: SalesJourney) => j.customers?.record_type === "lead" && ["discovered", "researched"].includes(j.stage);

function JourneyRow({ j, onQualify, qualifying }: { j: SalesJourney; onQualify: (ids: string[]) => void; qualifying: boolean }) {
  const { t } = useI18n();
  const fmt = useFmt();
  const [consent, setConsent] = useState(false);
  const [openRow, setOpen] = useState(false);
  const steps = useJourneySteps(openRow ? j.id : null);
  return (
    <li className="p-3">
      <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpen(!openRow)} aria-expanded={openRow}>
        <span className="font-medium text-foreground">{j.customers?.name ?? t("salesEngine.journeys.unknown")}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs">
          <Badge>{t(`salesEngine.stage.${j.stage}`)}</Badge>
          {j.blocked_reason ? <Badge variant="destructive">{t(`salesEngine.blocked.${j.blocked_reason.split(":")[0]}`)}</Badge>
            : j.next_action && <span className="text-muted-foreground">{t(`salesEngine.action.${j.next_action}`)} · {fmt.date(j.next_action_at)}</span>}
        </span>
      </button>
      {needsApproval(j) && (
        <Button className="mt-2" size="sm" variant="outline" disabled={qualifying} onClick={() => onQualify([j.customer_id])}>{t("salesEngine.qualify.one")}</Button>
      )}
      {j.stage === "qualified" && (j.customers?.email
        ? <Button className="mt-2" size="sm" variant="outline" onClick={() => setConsent(true)}>{t("salesEngine.consent.open")}</Button>
        : <p className="mt-2 text-xs text-muted-foreground">{t("salesEngine.consent.needsEmail")}</p>)}
      {consent && <ConsentDialog j={j} onClose={() => setConsent(false)} />}
      {openRow && (
        <ol className="mt-3 space-y-1 border-l border-border pl-4 text-xs">
          {steps.isLoading ? <Loading /> : steps.data?.map((s) => (
            <li key={s.id} className="text-muted-foreground">
              <span className="text-foreground">{t(`salesEngine.stage.${s.to_stage}`)}</span> · {s.action} · {t(`salesEngine.actor.${s.actor}`)} · {fmt.date(s.created_at)}
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

function JourneysTab() {
  const { t } = useI18n();
  const { data = [], isLoading } = useSalesJourneys();
  const [filter, setFilter] = useState<"all" | "blocked" | "active" | "won">("all");
  const [missionId, setMissionId] = useState("none");
  const fail = useFail();
  const qualify = useQualifyLeads();
  const { data: allMissions = [] } = useGrowthMissions();
  if (isLoading) return <Loading />;
  const missions = allMissions.filter((m) => m.status === "active");
  const waiting = data.filter(needsApproval);
  const approve = async (customerIds: string[]) => {
    try {
      const mission = missions.find((m) => m.id === missionId);
      const r = await qualify.mutateAsync({ customerIds, missionId: mission?.id });
      toast.success(t("salesEngine.qualify.done").replace("{count}", String(r.qualified)));
    } catch (e) { fail(e); }
  };
  const shown = data.filter((j) => filter === "all" || (filter === "blocked" ? !!j.blocked_reason
    : filter === "won" ? j.stage === "paid" : !j.blocked_reason && !!j.next_action));
  return (
    <div className="space-y-3">
      {waiting.length > 0 && (
        <section data-testid="qualify-leads" aria-labelledby="qualify-title" className="space-y-3 rounded-md border border-border p-4 text-sm">
          <div>
            <h3 id="qualify-title" className="font-medium text-foreground">{t("salesEngine.qualify.title").replace("{count}", String(waiting.length))}</h3>
            <p className="text-muted-foreground">{t("salesEngine.qualify.hint")}</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            {missions.length > 0 && (
              <div className="min-w-0 space-y-1">
                <Label htmlFor="qualify-mission">{t("salesEngine.qualify.mission")}</Label>
                <Select value={missionId} onValueChange={setMissionId}>
                  <SelectTrigger id="qualify-mission" className="w-60 max-w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("salesEngine.qualify.noMission")}</SelectItem>
                    {missions.map((m) => <SelectItem key={m.id} value={m.id}>{m.title}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Button size="sm" disabled={qualify.isPending} onClick={() => approve(waiting.map((j) => j.customer_id))}>
              {t("salesEngine.qualify.all").replace("{count}", String(waiting.length))}
            </Button>
          </div>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        {(["all", "active", "blocked", "won"] as const).map((f) => (
          <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
            {t(`salesEngine.journeys.filter.${f}`)} ({data.filter((j) => f === "all" || (f === "blocked" ? !!j.blocked_reason : f === "won" ? j.stage === "paid" : !j.blocked_reason && !!j.next_action)).length})
          </Button>
        ))}
      </div>
      {shown.length ? <ul className="divide-y divide-border rounded-md border border-border text-sm">{shown.map((j) => <JourneyRow key={j.id} j={j} onQualify={approve} qualifying={qualify.isPending} />)}</ul>
        : <Empty text={t("salesEngine.journeys.empty")} />}
    </div>
  );
}

function MeetingsTab() {
  const { t } = useI18n();
  const fmt = useFmt();
  const fail = useFail();
  const { data = [], isLoading } = useMeetings();
  const complete = useCompleteMeeting();
  const cancel = useCancelMeeting();
  if (isLoading) return <Loading />;
  if (!data.length) return <Empty text={t("salesEngine.meetings.empty")} />;
  const run = async (p: Promise<unknown>, ok: string) => { try { await p; toast.success(t(ok)); } catch (e) { fail(e); } };
  return (
    <ul className="divide-y divide-border rounded-md border border-border text-sm">
      {data.map((m) => (
        <li key={m.id} data-testid={`meeting-${m.id}`} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div>
            <div className="font-medium text-foreground">{fmt.date(m.starts_at)} · {m.customers?.name ?? m.attendee_name}</div>
            <div className="text-xs text-muted-foreground">{m.purpose}{m.location ? ` · ${m.location}` : ""} · {t(`salesEngine.meetings.status.${m.status}`)}</div>
          </div>
          {m.status === "booked" && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={complete.isPending} onClick={() => run(complete.mutateAsync({ meetingId: m.id, outcome: "held" }), "salesEngine.toast.meetingHeld")}>{t("salesEngine.meetings.held")}</Button>
              <Button size="sm" variant="outline" disabled={complete.isPending} onClick={() => run(complete.mutateAsync({ meetingId: m.id, outcome: "no_show" }), "salesEngine.toast.meetingNoShow")}>{t("salesEngine.meetings.noShow")}</Button>
              <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => run(cancel.mutateAsync({ meetingId: m.id, reason: t("salesEngine.meetings.cancelReason") }), "salesEngine.toast.meetingCancelled")}>{t("salesEngine.meetings.cancel")}</Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function SettingsTab() {
  const { t } = useI18n();
  const fail = useFail();
  const auto = useAutopilotSettings();
  const booking = useBookingSettings();
  const setAuto = useSetAutopilot();
  const saveBooking = useSaveBookingSettings();
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [maxFollow, setMaxFollow] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [buffer, setBuffer] = useState<string | null>(null);
  if (auto.isLoading || booking.isLoading) return <Loading />;
  const paused = auto.data?.paused ?? false;
  const fu = followUp ?? String(auto.data?.follow_up_days ?? 3);
  const mf = maxFollow ?? String(auto.data?.max_follow_ups ?? 2);
  const sl = slot ?? String(booking.data?.slot_minutes ?? 60);
  const no = notice ?? String(booking.data?.min_notice_hours ?? 24);
  const bu = buffer ?? String(booking.data?.buffer_minutes ?? 15);
  const run = async (p: Promise<unknown>) => { try { await p; toast.success(t("salesEngine.toast.saved")); } catch (e) { fail(e); } };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-base">{t("salesEngine.settings.autopilot")}</CardTitle><CardDescription>{t("salesEngine.settings.autopilotHint")}</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="se-paused" className="flex items-center gap-2">
              {paused ? <PauseCircle className="h-4 w-4" /> : <PlayCircle className="h-4 w-4" />}{t(paused ? "salesEngine.settings.paused" : "salesEngine.settings.running")}
            </Label>
            <Switch id="se-paused" checked={!paused} disabled={setAuto.isPending} onCheckedChange={(on) => run(setAuto.mutateAsync({ paused: !on }))} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="se-fu">{t("salesEngine.settings.followUpDays")}</Label><Input id="se-fu" type="number" min={1} max={30} value={fu} onChange={(e) => setFollowUp(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="se-mf">{t("salesEngine.settings.maxFollowUps")}</Label><Input id="se-mf" type="number" min={0} max={5} value={mf} onChange={(e) => setMaxFollow(e.target.value)} /></div>
          </div>
          <Button size="sm" disabled={setAuto.isPending} onClick={() => run(setAuto.mutateAsync({ paused, followUpDays: Number(fu), maxFollowUps: Number(mf) }))}>{t("salesEngine.settings.save")}</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><CalendarCheck className="h-4 w-4" />{t("salesEngine.settings.booking")}</CardTitle><CardDescription>{t("salesEngine.settings.bookingHint")}</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1"><Label htmlFor="se-sl">{t("salesEngine.settings.slotMinutes")}</Label><Input id="se-sl" type="number" min={15} max={480} value={sl} onChange={(e) => setSlot(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="se-no">{t("salesEngine.settings.noticeHours")}</Label><Input id="se-no" type="number" min={0} max={336} value={no} onChange={(e) => setNotice(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="se-bu">{t("salesEngine.settings.bufferMinutes")}</Label><Input id="se-bu" type="number" min={0} max={240} value={bu} onChange={(e) => setBuffer(e.target.value)} /></div>
          </div>
          <Button size="sm" disabled={saveBooking.isPending} onClick={() => run(saveBooking.mutateAsync({ slot_minutes: Number(sl), min_notice_hours: Number(no), buffer_minutes: Number(bu) }))}>{t("salesEngine.settings.save")}</Button>
        </CardContent>
      </Card>
      <PaymentsCard />
    </div>
  );
}

function PaymentsCard() {
  const { t } = useI18n();
  const fail = useFail();
  const merchant = useMerchantAccount();
  const connect = useConnectStripe();
  const disconnect = useDisconnectStripe();
  const status = merchant.data?.status ?? "none";
  const start = async () => {
    try { window.location.assign(await connect.mutateAsync()); } catch (e) {
      if ((e as { code?: string })?.code === "stripe_not_configured") toast.error(t("salesEngine.settings.notConfigured"));
      else fail(e);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><CreditCard className="h-4 w-4" />{t("salesEngine.settings.payments")}</CardTitle>
        <CardDescription>{t("salesEngine.settings.paymentsHint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {merchant.isLoading ? <Loading /> : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 text-sm">
              <div className="text-muted-foreground">{t("salesEngine.settings.stripeStatus")}</div>
              <Badge variant={status === "active" ? "default" : "secondary"} data-testid="merchant-status">{t(`salesEngine.settings.status_${status}`)}</Badge>
            </div>
            <div className="flex flex-wrap gap-3">
              {status !== "active" && (
                <Button size="sm" onClick={start} disabled={connect.isPending}>
                  {connect.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                  {t(status === "none" || status === "disconnected" ? "salesEngine.settings.connect" : "salesEngine.settings.continue")}
                </Button>
              )}
              {(status === "active" || status === "pending" || status === "restricted") && (
                <AlertDialog>
                  <AlertDialogTrigger asChild><Button size="sm" variant="outline" disabled={disconnect.isPending}>{t("salesEngine.settings.disconnect")}</Button></AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t("salesEngine.settings.disconnect")}</AlertDialogTitle>
                      <AlertDialogDescription>{t("salesEngine.settings.disconnectConfirm")}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                      <AlertDialogAction onClick={async () => { try { await disconnect.mutateAsync(); toast.success(t("salesEngine.toast.saved")); } catch (e) { fail(e); } }}>
                        {t("salesEngine.settings.disconnect")}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function StrategyTab() {
  const { t } = useI18n();
  const fmt = useFmt();
  const fail = useFail();
  const { data, isLoading } = useStrategies();
  const rollback = useRollbackStrategy();
  if (isLoading) return <Loading />;
  const strategies = data?.strategies ?? [];
  const active = strategies.find((s) => s.status === "active");
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle className="text-base">{t("salesEngine.strategy.active")}</CardTitle><CardDescription>{t("salesEngine.strategy.hint")}</CardDescription></CardHeader>
        <CardContent className="space-y-3 text-sm">
          {active ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Badge>v{active.version}</Badge>
                {Object.entries(active.params as Record<string, unknown>).map(([k, v]) => <Badge key={k} variant="outline">{t(`salesEngine.strategy.param.${k}`)}: {String(v)}</Badge>)}
              </div>
              {active.version > 1 && (
                <Button size="sm" variant="outline" disabled={rollback.isPending} onClick={async () => {
                  try { await rollback.mutateAsync(); toast.success(t("salesEngine.toast.rolledBack")); } catch (e) { fail(e); }
                }}><RotateCcw className="mr-1 h-4 w-4" />{t("salesEngine.strategy.rollback")}</Button>
              )}
            </>
          ) : <Empty text={t("salesEngine.strategy.none")} />}
        </CardContent>
      </Card>
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-foreground">{t("salesEngine.strategy.experiments")}</h3>
        {data?.experiments.length ? (
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {data.experiments.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span className="text-foreground">{t(`salesEngine.strategy.metric.${e.metric}`)} · v{e.control_version} → v{e.candidate_version}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{t(`salesEngine.strategy.status.${e.status}`)}</Badge>{fmt.date(e.created_at)}
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty text={t("salesEngine.strategy.noExperiments")} />}
      </div>
    </div>
  );
}

export default function SalesEnginePage() {
  const { t } = useI18n();
  const open = useControlRoomRequests("open");
  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="space-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-foreground"><ShieldQuestion className="h-6 w-6" />{t("salesEngine.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("salesEngine.intro")}</p>
      </div>
      <Tabs defaultValue="requests">
        <TabsList className="flex-wrap">
          <TabsTrigger value="requests">{t("salesEngine.tabs.requests")}{open.data?.length ? ` (${open.data.length})` : ""}</TabsTrigger>
          <TabsTrigger value="journeys">{t("salesEngine.tabs.journeys")}</TabsTrigger>
          <TabsTrigger value="meetings">{t("salesEngine.tabs.meetings")}</TabsTrigger>
          <TabsTrigger value="strategy">{t("salesEngine.tabs.strategy")}</TabsTrigger>
          <TabsTrigger value="settings">{t("salesEngine.tabs.settings")}</TabsTrigger>
        </TabsList>
        <TabsContent value="requests" className="pt-4"><RequestsTab /></TabsContent>
        <TabsContent value="journeys" className="pt-4"><JourneysTab /></TabsContent>
        <TabsContent value="meetings" className="pt-4"><MeetingsTab /></TabsContent>
        <TabsContent value="strategy" className="pt-4"><StrategyTab /></TabsContent>
        <TabsContent value="settings" className="pt-4"><SettingsTab /></TabsContent>
      </Tabs>
    </div>
  );
}
