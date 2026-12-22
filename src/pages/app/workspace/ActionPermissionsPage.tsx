import { useMemo, useState } from "react";
import { Loader2, ShieldCheck, ShieldOff, History } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useI18n } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  useActionCatalog, useActionPolicies, useActionPolicyRevisions, useGrantActionPolicy, useRevokeActionPolicy,
  type ActionCatalogEntry, type ActionPolicy,
} from "@/hooks/api/useActionPolicies";

interface Draft {
  purpose: string;
  maxPerDay: string;
  maxAmount: string;
  currency: string;
  resources: string;
  validUntil: string;
}

const emptyDraft = (purpose: string): Draft => ({ purpose, maxPerDay: "", maxAmount: "", currency: "DKK", resources: "", validUntil: "" });

function positiveNumber(value: string): number | null {
  if (!value.trim()) return null;
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

export default function ActionPermissionsPage() {
  const { t, locale } = useI18n();
  const { roles } = useAuth();
  const canManage = roles.some((r) => ["owner", "company_admin", "system_admin"].includes(r.role));
  const { data: catalog = [], isLoading: catalogLoading } = useActionCatalog();
  const { data: policies = [], isLoading: policiesLoading } = useActionPolicies();
  const { data: revisions = [] } = useActionPolicyRevisions();
  const grant = useGrantActionPolicy();
  const revoke = useRevokeActionPolicy();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft(""));

  const active = useMemo(() => {
    const map = new Map<string, ActionPolicy>();
    for (const p of policies) if (p.status === "active") map.set(p.action_name, p);
    return map;
  }, [policies]);

  const grouped = useMemo(() => {
    const map = new Map<string, ActionCatalogEntry[]>();
    for (const entry of catalog) map.set(entry.category, [...(map.get(entry.category) ?? []), entry]);
    return [...map.entries()];
  }, [catalog]);

  const dateTag = locale === "da" ? "da-DK" : locale === "de" ? "de-DE" : "en-GB";
  const fmt = (value: string) => new Intl.DateTimeFormat(dateTag, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  const actionLabel = (entry: Pick<ActionCatalogEntry, "description_key">) => t(`aiPermissions.actions.${entry.description_key}`);

  const startEdit = (entry: ActionCatalogEntry) => {
    const current = active.get(entry.action_name);
    setEditing(entry.action_name);
    setDraft(current ? {
      purpose: current.purpose,
      maxPerDay: current.max_per_day?.toString() ?? "",
      maxAmount: current.max_amount?.toString() ?? "",
      currency: current.currency ?? "DKK",
      resources: current.allowed_resources.join(", "),
      validUntil: current.valid_until ? current.valid_until.slice(0, 10) : "",
    } : emptyDraft(actionLabel(entry)));
  };

  const submit = async (entry: ActionCatalogEntry) => {
    const maxPerDay = positiveNumber(draft.maxPerDay);
    const maxAmount = positiveNumber(draft.maxAmount);
    if (Number.isNaN(maxPerDay) || Number.isNaN(maxAmount) || (maxPerDay !== null && (!Number.isInteger(maxPerDay) || maxPerDay < 1))) {
      toast.error(t("aiPermissions.errors.invalidNumber"));
      return;
    }
    if (entry.requires_frequency_cap && maxPerDay === null) {
      toast.error(t("aiPermissions.errors.needsDailyCap"));
      return;
    }
    if (entry.amount_field && maxAmount === null) {
      toast.error(t("aiPermissions.errors.needsAmount"));
      return;
    }
    try {
      await grant.mutateAsync({
        actionName: entry.action_name,
        purpose: draft.purpose.trim(),
        allowedResources: draft.resources.split(",").map((r) => r.trim()).filter(Boolean),
        maxPerDay,
        maxAmount,
        currency: entry.amount_field ? draft.currency.trim().toUpperCase() : null,
        validUntil: draft.validUntil ? new Date(`${draft.validUntil}T23:59:59`).toISOString() : null,
      });
      toast.success(t("aiPermissions.granted"));
      setEditing(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("aiPermissions.errors.generic"));
    }
  };

  const onToggle = async (entry: ActionCatalogEntry, on: boolean) => {
    const current = active.get(entry.action_name);
    if (on) { startEdit(entry); return; }
    if (!current) { setEditing(null); return; }
    try {
      await revoke.mutateAsync({ policyId: current.id });
      toast.success(t("aiPermissions.revoked"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("aiPermissions.errors.generic"));
    }
  };

  if (catalogLoading || policiesLoading) {
    return <div className="flex items-center gap-3 p-6 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("common.loading")}</div>;
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold text-foreground">{t("aiPermissions.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("aiPermissions.intro")}</p>
        {!canManage && <p className="text-sm text-muted-foreground">{t("aiPermissions.readOnly")}</p>}
      </div>

      {grouped.map(([category, entries]) => (
        <Card key={category}>
          <CardHeader>
            <CardTitle className="text-base">{t(`aiPermissions.categories.${category}`)}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {entries.map((entry) => {
              const policy = active.get(entry.action_name);
              const prohibited = entry.autonomy === "prohibited";
              const isEditing = editing === entry.action_name;
              return (
                <div key={entry.action_name} className="rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <Switch
                      checked={!!policy || isEditing}
                      disabled={!canManage || prohibited || grant.isPending || revoke.isPending}
                      onCheckedChange={(on) => onToggle(entry, on)}
                      aria-label={actionLabel(entry)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-foreground">{actionLabel(entry)}</div>
                      <div className="text-xs text-muted-foreground">
                        {prohibited ? t("aiPermissions.alwaysApproval")
                          : policy ? t("aiPermissions.autoOn") : t("aiPermissions.autoOff")}
                      </div>
                    </div>
                    <Badge variant="outline">{t(`aiPermissions.risk.${entry.risk}`)}</Badge>
                    {entry.sensitive_scope && <Badge variant="secondary">{t(`aiPermissions.scope.${entry.sensitive_scope}`)}</Badge>}
                    {policy && canManage && !isEditing && (
                      <Button size="sm" variant="ghost" onClick={() => startEdit(entry)}>{t("aiPermissions.edit")}</Button>
                    )}
                  </div>

                  {policy && !isEditing && (
                    <ul className="mt-2 space-y-1 pl-12 text-xs text-muted-foreground">
                      <li>{t("aiPermissions.fields.purpose")}: {policy.purpose}</li>
                      {policy.max_per_day !== null && <li>{t("aiPermissions.fields.maxPerDay")}: {policy.max_per_day}</li>}
                      {policy.max_amount !== null && <li>{t("aiPermissions.fields.maxAmount")}: {policy.max_amount} {policy.currency}</li>}
                      {policy.allowed_resources.length > 0 && <li>{t("aiPermissions.fields.resources")}: {policy.allowed_resources.join(", ")}</li>}
                      <li>{t("aiPermissions.fields.validUntil")}: {policy.valid_until ? fmt(policy.valid_until) : t("aiPermissions.untilRevoked")}</li>
                      <li>{t("aiPermissions.version")} {policy.version} · {fmt(policy.updated_at)}</li>
                    </ul>
                  )}

                  {isEditing && (
                    <form
                      className="mt-3 grid gap-3 pl-12 md:grid-cols-2"
                      onSubmit={(e) => { e.preventDefault(); void submit(entry); }}
                    >
                      <div className="space-y-1 md:col-span-2">
                        <Label htmlFor={`purpose-${entry.action_name}`}>{t("aiPermissions.fields.purpose")}</Label>
                        <Input id={`purpose-${entry.action_name}`} value={draft.purpose} minLength={3} maxLength={500} required
                          onChange={(e) => setDraft({ ...draft, purpose: e.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`cap-${entry.action_name}`}>
                          {t("aiPermissions.fields.maxPerDay")}{entry.requires_frequency_cap ? " *" : ""}
                        </Label>
                        <Input id={`cap-${entry.action_name}`} inputMode="numeric" value={draft.maxPerDay}
                          onChange={(e) => setDraft({ ...draft, maxPerDay: e.target.value })} />
                      </div>
                      {entry.amount_field && (
                        <div className="flex gap-2">
                          <div className="flex-1 space-y-1">
                            <Label htmlFor={`amount-${entry.action_name}`}>{t("aiPermissions.fields.maxAmount")} *</Label>
                            <Input id={`amount-${entry.action_name}`} inputMode="decimal" value={draft.maxAmount}
                              onChange={(e) => setDraft({ ...draft, maxAmount: e.target.value })} />
                          </div>
                          <div className="w-24 space-y-1">
                            <Label htmlFor={`cur-${entry.action_name}`}>{t("aiPermissions.fields.currency")}</Label>
                            <Input id={`cur-${entry.action_name}`} maxLength={3} value={draft.currency}
                              onChange={(e) => setDraft({ ...draft, currency: e.target.value })} />
                          </div>
                        </div>
                      )}
                      {entry.resource_field && (
                        <div className="space-y-1 md:col-span-2">
                          <Label htmlFor={`res-${entry.action_name}`}>{t("aiPermissions.fields.resources")}</Label>
                          <Input id={`res-${entry.action_name}`} value={draft.resources} placeholder={t("aiPermissions.resourcesHint")}
                            onChange={(e) => setDraft({ ...draft, resources: e.target.value })} />
                        </div>
                      )}
                      <div className="space-y-1">
                        <Label htmlFor={`until-${entry.action_name}`}>{t("aiPermissions.fields.validUntil")}</Label>
                        <Input id={`until-${entry.action_name}`} type="date" value={draft.validUntil}
                          onChange={(e) => setDraft({ ...draft, validUntil: e.target.value })} />
                      </div>
                      <div className="flex items-end gap-3">
                        <Button type="submit" disabled={grant.isPending}>
                          {grant.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                          {t("aiPermissions.save")}
                        </Button>
                        <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t("common.cancel")}</Button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4" />{t("aiPermissions.historyTitle")}</CardTitle>
          <CardDescription>{t("aiPermissions.historyIntro")}</CardDescription>
        </CardHeader>
        <CardContent>
          {revisions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("aiPermissions.historyEmpty")}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {revisions.map((r) => {
                const snap = (r.snapshot ?? {}) as { action_name?: string };
                const entry = catalog.find((c) => c.action_name === snap.action_name);
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-3">
                    {r.change === "revoked" ? <ShieldOff className="h-4 w-4 text-muted-foreground" /> : <ShieldCheck className="h-4 w-4 text-primary" />}
                    <span className="text-foreground">{entry ? actionLabel(entry) : snap.action_name}</span>
                    <span className="text-muted-foreground">{t(`aiPermissions.change.${r.change}`)} · {t("aiPermissions.version")} {r.version}</span>
                    <span className="text-muted-foreground">{fmt(r.created_at)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
