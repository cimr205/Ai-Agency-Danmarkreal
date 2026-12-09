import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Bot, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useAIStatus } from "@/hooks/api/useAIConnection";
import { t3, tx } from '@/lib/inlineI18n';

// AI runs on one shared endpoint, currently an external provider. There is nothing to connect
// per company anymore; this page just reports whether the model is
// reachable right now, since every AI feature in the app (workflows,
// AI-email, deal coach, Operating Manager, m.fl.) depends on it.
export default function AIConnectionPage() {
  const { data: status, isLoading } = useAIStatus();

  return (
    <div className="max-w-2xl mx-auto space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Bot className="h-5 w-5" /> AI-model
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t3("AI-funktionerne (workflows, AI-email, deal coach, Operating Manager m.fl.) bruger en fælles model hos en ekstern AI-udbyder. Det, du skriver, og de data funktionen bruger (f.eks. opgaver, deals og leads), behandles derfor uden for platformen. Du skal ikke sætte noget op.", "The AI features (workflows, AI email, deal coach, Operating Manager and more) use a shared model from an external AI provider, so what you write and the data the feature uses (such as tasks, deals and leads) are processed outside the platform. There is nothing to set up.", "Die KI-Funktionen (Workflows, KI-E-Mail, Deal Coach, Operating Manager u. a.) nutzen ein gemeinsames Modell eines externen KI-Anbieters. Deine Eingaben und die von der Funktion genutzten Daten (z. B. Aufgaben, Deals und Leads) werden daher außerhalb der Plattform verarbeitet. Du musst nichts einrichten.")}
        </p>
      </div>

      <Card className={status?.online ? "border-emerald-500/30 bg-emerald-500/5" : "border-destructive/30 bg-destructive/5"}>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CardTitle className="text-base">{t3("AI-udbyder", "AI provider", "KI-Anbieter")}</CardTitle>
            {isLoading ? (
              <Badge variant="outline" className="gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Tjekker…</Badge>
            ) : status?.online ? (
              <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-500"><CheckCircle2 className="h-3 w-3" /> {t3("Forbindelse OK", "Reachable", "Erreichbar")}</Badge>
            ) : (
              <Badge variant="outline" className="gap-1 border-destructive/40 text-destructive"><XCircle className="h-3 w-3" /> {tx("Ikke tilgængelig", "Unavailable")}</Badge>
            )}
          </div>
          <CardDescription>
            {isLoading ? t3("Henter status…", "Loading status…", "Status wird geladen…") : status?.online ? `Model: ${status.detail}` : status?.detail}
          </CardDescription>
        </CardHeader>
        {!isLoading && !status?.online && (
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {tx("AI-modellen svarer ikke. AI-funktionerne virker først, når den er oppe igen. I skal ikke gøre noget.", "The AI model isn't responding. AI features won't work until it's back — no action needed from you, it's an operations task.")}
            </p>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
