import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useI18n } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { embedSnippet } from "@/lib/inboundEmbed";

export default function InboundFormsPage() {
  const { t, locale } = useI18n();
  const { profile, roles } = useAuth();
  const qc = useQueryClient();
  const isAdmin = roles.some((r) => ["owner", "company_admin", "system_admin"].includes(r.role));
  const [name, setName] = useState("");
  const [origin, setOrigin] = useState("");
  const [consent, setConsent] = useState(t("inboundForms.defaultConsent"));
  const functionsUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;
  const dateTag = locale === "da" ? "da-DK" : locale === "de" ? "de-DE" : "en-GB";

  const forms = useQuery({
    queryKey: ["inbound-forms", profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async () => {
      const { data, error } = await supabase.from("inbound_forms").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const submissions = useQuery({
    queryKey: ["inbound-submissions", profile?.company_id],
    enabled: !!profile?.company_id,
    queryFn: async () => {
      const { data, error } = await supabase.from("inbound_submissions")
        .select("id,status,reason,received_at,first_action_at,first_action,fields,customer_id")
        .order("received_at", { ascending: false }).limit(30);
      if (error) throw error;
      return data;
    },
  });
  const create = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("create_inbound_form", {
        _name: name.trim(), _allowed_origins: origin.split(",").map((o) => o.trim()).filter(Boolean),
        _consent_version: new Date().toISOString().slice(0, 10), _consent_text: consent.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inbound-forms"] }); setName(""); setOrigin(""); toast.success(t("inboundForms.created")); },
    onError: (e) => toast.error(e instanceof Error ? e.message : t("inboundForms.error")),
  });
  const toggle = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase.rpc("set_inbound_form_active", { _form_id: id, _active: active });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["inbound-forms"] }),
    onError: (e) => toast.error(e instanceof Error ? e.message : t("inboundForms.error")),
  });

  const latency = (s: { received_at: string; first_action_at: string | null }) =>
    s.first_action_at ? `${Math.max(0, new Date(s.first_action_at).getTime() - new Date(s.received_at).getTime())} ms` : "–";

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold text-foreground">{t("inboundForms.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("inboundForms.intro")}</p>
      </div>

      {isAdmin && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("inboundForms.newTitle")}</CardTitle></CardHeader>
          <CardContent>
            <form className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
              <div className="space-y-1">
                <Label htmlFor="form-name">{t("inboundForms.name")}</Label>
                <Input id="form-name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="form-origin">{t("inboundForms.origin")}</Label>
                <Input id="form-origin" required placeholder="https://www.firma.dk" value={origin} onChange={(e) => setOrigin(e.target.value)} />
              </div>
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor="form-consent">{t("inboundForms.consent")}</Label>
                <Textarea id="form-consent" rows={2} minLength={10} maxLength={2000} value={consent} onChange={(e) => setConsent(e.target.value)} />
              </div>
              <div><Button type="submit" disabled={create.isPending}>{create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{t("inboundForms.create")}</Button></div>
            </form>
          </CardContent>
        </Card>
      )}

      {(forms.data ?? []).map((f) => (
        <Card key={f.id}>
          <CardHeader className="flex flex-row flex-wrap items-center gap-3">
            <CardTitle className="flex-1 text-base">{f.name}</CardTitle>
            <Badge variant="outline">{f.allowed_origins.join(", ")}</Badge>
            <Switch checked={f.active} disabled={!isAdmin || toggle.isPending} aria-label={t("inboundForms.active")}
              onCheckedChange={(active) => toggle.mutate({ id: f.id, active })} />
          </CardHeader>
          <CardContent className="space-y-2">
            <CardDescription>{t("inboundForms.snippetHint")}</CardDescription>
            <Textarea readOnly rows={6} className="font-mono text-xs" value={embedSnippet(functionsUrl, f.public_key)} />
            <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(embedSnippet(functionsUrl, f.public_key)); toast.success(t("inboundForms.copied")); }}>
              <Copy className="h-4 w-4" />{t("inboundForms.copy")}
            </Button>
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("inboundForms.submissionsTitle")}</CardTitle>
          <CardDescription>{t("inboundForms.submissionsIntro")}</CardDescription>
        </CardHeader>
        <CardContent>
          {(submissions.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("inboundForms.none")}</p> : (
            <ul className="space-y-2 text-sm">
              {(submissions.data ?? []).map((s) => {
                const fields = (s.fields ?? {}) as { name?: string; email?: string };
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-3">
                    <Badge variant={s.status === "accepted" ? "default" : "outline"}>{t(`inboundForms.status.${s.status}`)}</Badge>
                    <span className="text-foreground">{fields.name ?? "–"}</span>
                    <span className="text-muted-foreground">{fields.email ?? ""}</span>
                    <span className="text-muted-foreground">{new Intl.DateTimeFormat(dateTag, { dateStyle: "short", timeStyle: "medium" }).format(new Date(s.received_at))}</span>
                    {s.status === "accepted" && <span className="text-muted-foreground">{t("inboundForms.firstAction")}: {s.first_action ? t(`inboundForms.actions.${s.first_action}`) : "–"} ({latency(s)})</span>}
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
