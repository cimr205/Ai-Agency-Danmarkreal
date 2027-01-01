import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { invokeFunction } from "@/lib/functions";
import { showError } from "@/lib/showError";
import { useI18n } from "@/lib/i18n";
import { explainError } from "@/lib/errors";

type Item = { id: string; name: string };
type Targeting = {
  ageMin: number; ageMax: number; genders: number[]; countries: string[]; otherLocations: boolean;
  interests: Item[]; complexInterests: boolean; audiences: Item[]; excludedAudiences: Item[]; platforms: string[];
};
const PLATFORMS = ["facebook", "instagram", "audience_network", "messenger"];
const manage = <T,>(body: Record<string, unknown>) => invokeFunction<T>("meta-manage", { body });
const parseCountries = (text: string) => text.toUpperCase().split(/[\s,;]+/).filter(Boolean);

export function AdSetTargetingDialog({ accountId, adSet, onClose }: { accountId: string; adSet: { id: string; name: string }; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const current = useQuery({
    queryKey: ["meta-targeting", adSet.id],
    gcTime: 0,
    queryFn: () => manage<{ targeting: Targeting; audiences: Item[] }>({ action: "targeting", accountId, objectId: adSet.id }),
  });
  // Only what the user touched is sent, so nothing else on the ad set moves.
  const [change, setChange] = useState<Partial<Targeting>>({});
  const [countryText, setCountryText] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [confirming, setConfirming] = useState(false);
  const found = useQuery({
    queryKey: ["meta-interests", search],
    enabled: search.trim().length >= 2,
    queryFn: () => manage<{ rows: Item[] }>({ action: "interests", accountId, q: search.trim() }),
  });
  const save = useMutation({
    mutationFn: () => manage({ action: "setTargeting", accountId, objectId: adSet.id, change, confirmed: true }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["meta-manage"] }); onClose(); },
    onError: (error) => { setConfirming(false); showError(error, { module: "meta-manage" }); },
  });

  const base = current.data?.targeting;
  const value = base ? { ...base, ...change } : null;
  const update = (next: Partial<Targeting>) => { setChange({ ...change, ...next }); setConfirming(false); };
  const flip = <T,>(all: T[], entry: T) => all.includes(entry) ? all.filter((v) => v !== entry) : [...all, entry];

  const audienceList = (key: "audiences" | "excludedAudiences") => (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{t(`metaManager.targeting.${key}`)}</legend>
      <div className="max-h-28 overflow-y-auto space-y-1">
        {current.data?.audiences.map((a) => (
          <label key={a.id} className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={!!value?.[key].some((v) => v.id === a.id)}
              onCheckedChange={() => update({ [key]: value![key].some((v) => v.id === a.id) ? value![key].filter((v) => v.id !== a.id) : [...value![key], a] })}
            />
            {a.name}
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{t("metaManager.targeting.title")}: {adSet.name}</DialogTitle></DialogHeader>
        {current.isLoading ? <Loader2 className="h-5 w-5 animate-spin mx-auto" />
          : current.isError || !value ? (
            <p className="text-sm text-destructive">
              {explainError(current.error).message} <button type="button" className="underline" onClick={() => void current.refetch()}>{t("metaAds.retry")}</button>
            </p>
          )
          : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="age-min">{t("metaManager.targeting.ageMin")}</Label>
                  <Input id="age-min" type="number" min={13} max={65} value={value.ageMin} onChange={(e) => update({ ageMin: Number(e.target.value) })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="age-max">{t("metaManager.targeting.ageMax")}</Label>
                  <Input id="age-max" type="number" min={13} max={65} value={value.ageMax} onChange={(e) => update({ ageMax: Number(e.target.value) })} />
                </div>
              </div>
              <div className="flex gap-4">
                {[1, 2].map((g) => (
                  <label key={g} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={!value.genders.length || value.genders.includes(g)}
                      onCheckedChange={() => update({ genders: flip(value.genders.length ? value.genders : [1, 2], g) })}
                    />
                    {t(`metaManager.targeting.gender${g}`)}
                  </label>
                ))}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="countries">{t("metaManager.targeting.countries")}</Label>
                <Input
                  id="countries" placeholder="DK, SE, NO" value={countryText ?? value.countries.join(", ")}
                  onChange={(e) => { setCountryText(e.target.value); update({ countries: parseCountries(e.target.value) }); }}
                />
                {value.otherLocations && <p className="text-xs text-muted-foreground">{t("metaManager.targeting.otherLocations")}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="interests">{t("metaManager.targeting.interests")}</Label>
                {value.complexInterests ? <p className="text-xs text-muted-foreground">{t("metaManager.targeting.complex")}</p> : (
                  <>
                    <div className="flex flex-wrap gap-1">
                      {value.interests.map((i) => (
                        <Badge key={i.id} variant="outline" className="cursor-pointer" onClick={() => update({ interests: value.interests.filter((v) => v.id !== i.id) })}>{i.name} ×</Badge>
                      ))}
                    </div>
                    <Input id="interests" placeholder={t("metaManager.targeting.searchInterests")} value={search} onChange={(e) => setSearch(e.target.value)} />
                    {found.isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                    {found.isError && <p className="text-xs text-destructive">{explainError(found.error).message}</p>}
                    {found.data?.rows.length === 0 && <p className="text-xs text-muted-foreground">{t("metaManager.targeting.noInterests")}</p>}
                    <div className="flex flex-wrap gap-1">
                      {found.data?.rows.filter((r) => !value.interests.some((i) => i.id === r.id)).map((r) => (
                        <Button key={r.id} size="sm" variant="outline" onClick={() => update({ interests: [...value.interests, r] })}>+ {r.name}</Button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              {!!current.data?.audiences.length && <>{audienceList("audiences")}{audienceList("excludedAudiences")}</>}
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{t("metaManager.targeting.placements")}</legend>
                <p className="text-xs text-muted-foreground">{t("metaManager.targeting.automatic")}</p>
                <div className="flex flex-wrap gap-4">
                  {PLATFORMS.map((p) => (
                    <label key={p} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={value.platforms.includes(p)} onCheckedChange={() => update({ platforms: flip(value.platforms, p) })} />
                      {t(`metaManager.targeting.platform.${p}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
              {confirming && <p className="text-sm font-medium">{t("metaManager.targeting.confirm")}</p>}
            </div>
          )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("metaManager.cancel")}</Button>
          <Button disabled={!Object.keys(change).length || save.isPending} onClick={() => confirming ? save.mutate() : setConfirming(true)}>
            {confirming ? t("metaManager.targeting.apply") : t("metaManager.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
