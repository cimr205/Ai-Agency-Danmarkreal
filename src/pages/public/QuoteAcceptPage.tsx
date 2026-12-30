import { useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Loader2 } from "lucide-react";
import { invokeFunction } from "@/lib/functions";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface QuoteView {
  state: "open" | "accepted" | "expired" | "changed" | "replaced" | "unavailable" | "not_found";
  company?: string;
  title?: string;
  lines?: Array<{ description?: string; quantity?: number; unit_price?: number; total?: number }>;
  subtotal?: number;
  vat_amount?: number;
  vat_rate?: number | null;
  vat_note?: string | null;
  total?: number;
  currency?: string;
  valid_until?: string | null;
}

export default function QuoteAcceptPage() {
  const { token = "" } = useParams();
  const { t, locale } = useI18n();
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);

  const view = useQuery({
    queryKey: ["quote-accept", token],
    queryFn: async () => {
      try {
        return await invokeFunction<QuoteView>("quote-accept", { body: { token, action: "view" } });
      } catch {
        return { state: "not_found" } as QuoteView;
      }
    },
    retry: false,
  });
  const money = (v?: number) => new Intl.NumberFormat(locale === "de" ? "de-DE" : locale === "en" ? "en-GB" : "da-DK", { style: "currency", currency: view.data?.currency ?? "DKK" }).format(Number(v ?? 0));
  const accept = useMutation({
    mutationFn: async () => {
      return invokeFunction<{ status: string }>("quote-accept", { body: { token, action: "accept", name } });
    },
    onSuccess: () => view.refetch(),
  });

  const q = view.data;
  const state = accept.data?.status === "accepted" ? "accepted" : q?.state;

  return (
    <div className="flex min-h-screen items-start justify-center bg-background p-4 md:p-10">
      <Card className="w-full max-w-2xl">
        {view.isLoading ? (
          <CardContent className="flex items-center gap-3 p-6 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("common.loading")}</CardContent>
        ) : (
          <>
            <CardHeader>
              <CardDescription>{q?.company}</CardDescription>
              <CardTitle>{q?.title ?? t("quoteAccept.title")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {state !== "open" && state !== "accepted" && <p className="text-sm text-muted-foreground">{t(`quoteAccept.state.${state ?? "not_found"}`)}</p>}
              {q?.lines && (
                <table className="w-full text-sm">
                  <tbody>
                    {q.lines.map((l, i) => (
                      <tr key={i} className="border-b border-border">
                        <td className="py-2 text-foreground">{l.description}</td>
                        <td className="py-2 text-right text-muted-foreground">{l.quantity}</td>
                        <td className="py-2 text-right text-foreground">{money(l.total ?? Number(l.quantity ?? 0) * Number(l.unit_price ?? 0))}</td>
                      </tr>
                    ))}
                    <tr><td className="pt-2 text-muted-foreground">{t("quoteAccept.vat")}{q.vat_rate != null && ` (${Number(q.vat_rate)}%)`}</td><td /><td className="pt-2 text-right text-muted-foreground">{money(q.vat_amount)}</td></tr>
                    <tr><td className="font-semibold text-foreground">{t("quoteAccept.total")}</td><td /><td className="text-right font-semibold text-foreground">{money(q.total)}</td></tr>
                  </tbody>
                </table>
              )}
              {q?.vat_note && <p className="text-xs text-muted-foreground">{q.vat_note}</p>}
              {q?.valid_until && <p className="text-xs text-muted-foreground">{t("quoteAccept.validUntil")}: {q.valid_until}</p>}
              {state === "accepted" && (
                <p className="flex items-center gap-2 text-sm text-foreground"><CheckCircle2 className="h-4 w-4 text-primary" />{t("quoteAccept.accepted")}</p>
              )}
              {state === "open" && (
                <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); accept.mutate(); }}>
                  <div className="space-y-1">
                    <Label htmlFor="accept-name">{t("quoteAccept.name")}</Label>
                    <Input id="accept-name" required minLength={2} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
                  </div>
                  <label className="flex items-start gap-2 text-sm text-foreground">
                    <Checkbox checked={agree} onCheckedChange={(v) => setAgree(v === true)} />
                    <span>{t("quoteAccept.confirm")}</span>
                  </label>
                  {accept.data && accept.data.status !== "accepted" && <p className="text-sm text-destructive">{t(`quoteAccept.state.${accept.data.status}`)}</p>}
                  <Button type="submit" disabled={!agree || name.trim().length < 2 || accept.isPending}>
                    {accept.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{t("quoteAccept.accept")}
                  </Button>
                </form>
              )}
            </CardContent>
          </>
        )}
      </Card>
    </div>
  );
}
