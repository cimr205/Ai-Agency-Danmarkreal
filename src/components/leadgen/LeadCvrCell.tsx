import { Ban, CheckCircle2, Loader2 } from "lucide-react";
import { leadCvr, type LeadGenResult } from "@/hooks/api/useLeadGen";
import { useI18n } from "@/lib/i18n";

/** CVR number, protection, phone check and owners for one search result. */
export function LeadCvrCell({ result }: { result: Pick<LeadGenResult, "metadata"> }) {
  const { t } = useI18n();
  const cvr = leadCvr(result);
  const muted = (text: string) => <span className="text-[11px] text-muted-foreground">{text}</span>;

  if (!cvr) return muted(t("leadGen.cvr.notLookedUp"));
  if (cvr.status === "pending") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" role="status">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t("leadGen.cvr.pending")}
      </span>
    );
  }
  if (cvr.status !== "matched") {
    const key = cvr.status === "no_match" ? "noMatch" : cvr.status === "ambiguous" ? "ambiguous" : "unavailable";
    return muted(t(`leadGen.cvr.${key}`));
  }

  const date = cvr.fetched_at.slice(0, 10);
  return (
    <div className="space-y-0.5 text-[11px]">
      <p className="text-sm font-medium">CVR {cvr.cvr}</p>
      {cvr.advertising_protected === true && (
        <p className="inline-flex items-center gap-1 rounded bg-destructive px-1.5 py-0.5 font-extrabold uppercase text-destructive-foreground">
          <Ban className="h-3 w-3" />
          {t("leadGen.cvr.protected")}
        </p>
      )}
      <p className="text-muted-foreground">
        {t("leadGen.cvr.matchedOn")} {cvr.matched_on.map((s) => t(`leadGen.cvr.signal_${s}`)).join(" + ")} · {date}
      </p>
      {cvr.phone.status === "confirmed" && (
        <p className="inline-flex items-center gap-1 text-success">
          <CheckCircle2 className="h-3 w-3" />
          {t("leadGen.cvr.phoneConfirmed")}
        </p>
      )}
      {cvr.phone.status === "conflict" && (
        <p className="text-warning">{t("leadGen.cvr.phoneConflict").replace("{number}", cvr.phone.register)}</p>
      )}
      {cvr.phone.status === "register_only" && (
        <p className="text-muted-foreground">{t("leadGen.cvr.phoneRegisterOnly")}: {cvr.phone.number}</p>
      )}
      {cvr.owners.map((owner) => (
        <p key={owner.name}>
          <span className="text-muted-foreground">{t("leadGen.cvr.owner")}:</span>{" "}
          <span className="font-medium">{owner.name}</span>
          {owner.is_company && ` (${t("leadGen.cvr.ownerCompany")})`}
          {owner.share && <span className="text-muted-foreground"> · {owner.share}</span>}
        </p>
      ))}
      {cvr.owners.length === 0 && muted(t(cvr.owners_unknown ? "leadGen.cvr.ownersUnknown" : "leadGen.cvr.noOwners"))}
    </div>
  );
}
