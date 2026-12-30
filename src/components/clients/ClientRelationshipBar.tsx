import { withOtherCurrencies, type Money } from '@/lib/money';
import { relationshipTemperature } from "@/lib/clientIntelligence";
import { useCurrency } from "@/contexts/CurrencyContext";
import { formatDistanceToNow } from "date-fns";
import type { Tables } from "@/integrations/supabase/types";
import { da, de as deLocale } from "date-fns/locale";
import { t3, tx } from '@/lib/inlineI18n';
import { getLocaleFromPath } from '@/lib/i18n';

interface Props {
  customer: Tables<"customers">;
  summary: string;
  /** null when no contact has been logged. */
  daysSinceTouch: number | null;
  pipelineValue: number;
  invoicedThisYear: number;
  invoicedThisYearOther?: Money[];
  lastTouch?: string;
}

const TEMP_COLOR = {
  hot: "bg-orange-400",
  warm: "bg-amber-300",
  cool: "bg-sky-300/80",
  cold: "bg-muted-foreground/40",
};

/**
 * A flowing narrative panel — no boxes, no AI badges.
 * The relationship reads like a sentence, with quiet inline metrics below.
 */
export function ClientRelationshipBar({
  customer, summary, daysSinceTouch, pipelineValue, invoicedThisYear, invoicedThisYearOther, lastTouch,
}: Props) {
  const { format } = useCurrency();
  const temp = daysSinceTouch === null ? null : relationshipTemperature(daysSinceTouch);

  return (
    <div className="border-l-2 border-border/60 pl-6 py-2 space-y-5 max-w-3xl">
      <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-muted-foreground/60">
        <span className={`h-1.5 w-1.5 rounded-full ${TEMP_COLOR[temp?.tone ?? "cold"]}`} />
        <span>{temp ? `${temp.label} ${tx("relation", "relationship")}` : t3("Ingen kontakt registreret", "No contact logged", "Kein Kontakt erfasst")}</span>
      </div>

      <p className="text-[16px] sm:text-[17px] text-foreground/90 leading-relaxed font-light">
        {summary}
      </p>

      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 text-[12.5px] text-muted-foreground/80">
        <span>
          {tx("Sidste kontakt", "Last contact")}{" "}
          <span className="text-foreground/85 tabular-nums">
            {lastTouch ? formatDistanceToNow(new Date(lastTouch), { locale: getLocaleFromPath() === "da" ? da : getLocaleFromPath() === "de" ? deLocale : undefined, addSuffix: true }) : "—"}
          </span>
        </span>
        <span className="text-muted-foreground/30">·</span>
        <span>
          Pipeline <span className="text-foreground/85 tabular-nums">{format(pipelineValue)}</span>
        </span>
        <span className="text-muted-foreground/30">·</span>
        <span>
          {tx("Omsat i år", "Revenue this year")} <span className="text-foreground/85 tabular-nums">{withOtherCurrencies(format(invoicedThisYear), invoicedThisYear, invoicedThisYearOther)}</span>
        </span>
      </div>
    </div>
  );
}
