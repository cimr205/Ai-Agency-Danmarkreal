import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMetaProfit, useSetInvoiceCost, type ProfitInvoice } from "@/hooks/api/useMetaProfit";
import { explainError } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import { profitLines } from "./metaProfitTotals";

const PERIODS = [30, 90, 365];

function CostField({ invoice, label, save }: { invoice: ProfitInvoice; label: string; save: string }) {
  const write = useSetInvoiceCost();
  const [value, setValue] = useState(invoice.cost == null ? "" : String(invoice.cost));
  const amount = value.trim() === "" ? null : Number(value.replace(",", "."));
  const valid = amount === null || (Number.isFinite(amount) && amount >= 0);
  return (
    <form
      className="flex items-center justify-end gap-2"
      onSubmit={(e) => { e.preventDefault(); if (valid) write.mutate({ invoiceId: invoice.id, amount }); }}
    >
      <Input
        className="h-8 w-28 text-right text-[13px]" inputMode="decimal" aria-label={`${label} ${invoice.number}`}
        aria-invalid={!valid} value={value} onChange={(e) => setValue(e.target.value)}
      />
      <Button size="sm" variant="outline" className="rounded-full" disabled={!valid || write.isPending || amount === invoice.cost}>{save}</Button>
      {write.error && <span role="alert" className="text-xs text-destructive">{explainError(write.error).message}</span>}
    </form>
  );
}

/** What each ad has earned: paid invoices without VAT, minus direct costs and ad spend. */
export function MetaProfit({ accountId }: { accountId: string }) {
  const { t, locale } = useI18n();
  const [days, setDays] = useState(90);
  const [by, setBy] = useState<"ad" | "campaign">("ad");
  const profit = useMetaProfit(accountId, days);

  const currency = profit.data?.currency;
  const money = (value: number) =>
    new Intl.NumberFormat(locale, currency ? { style: "currency", currency } : { maximumFractionDigits: 2 }).format(value);
  const lines = profitLines(profit.data?.rows ?? [], by);
  const invoices = profit.data?.invoices.filter((i) => i.currency === currency) ?? [];
  const tab = (on: boolean) => `rounded-full px-4 py-1.5 text-[13px] font-medium ${on ? "bg-[#0A0A0A] text-white" : ""}`;

  return (
    <section className="mt-2 rounded-[22px] bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[14px] font-semibold">{t("metaProfit.title")}</h2>
        {(["ad", "campaign"] as const).map((level) => (
          <button key={level} type="button" aria-pressed={by === level} className={tab(by === level)} onClick={() => setBy(level)}>
            {t(`metaProfit.by.${level}`)}
          </button>
        ))}
        <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
          <SelectTrigger className="ml-auto h-8 w-48 rounded-full text-[13px]" aria-label={t("metaProfit.period")}><SelectValue /></SelectTrigger>
          <SelectContent>{PERIODS.map((p) => <SelectItem key={p} value={String(p)}>{t(`metaProfit.periods.${p}`)}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <p className="mt-1 text-[13px] text-[#6B6B70]">
        {t("metaProfit.explain")}
        {profit.data?.spend_from && ` ${t("metaProfit.spendFrom")} ${new Date(profit.data.spend_from).toLocaleDateString(locale)}.`}
      </p>

      {profit.isLoading ? <p className="py-8 text-center text-[13px] text-[#6B6B70]">{t("common.loading")}</p>
        : profit.error ? <p role="alert" className="py-8 text-center text-[13px] text-destructive">{explainError(profit.error).message}</p>
        : lines.length === 0 ? <p className="py-8 text-center text-[13px] text-[#6B6B70]">{t("metaProfit.empty")}</p>
        : (
          <div className="mt-2 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("metaManager.name")}</TableHead>
                  {["leads", "invoices", "revenue", "costs", "spend", "profit"].map((h) => (
                    <TableHead key={h} className="text-right">{t(`metaProfit.${h}`)}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell className="min-w-48 text-sm font-medium">
                      {line.name}
                      {line.missing_costs > 0 && <span className="block text-xs font-normal text-amber-700">{t("metaProfit.incomplete")} ({line.missing_costs})</span>}
                      {line.other_currency > 0 && <span className="block text-xs font-normal text-amber-700">{t("metaProfit.otherCurrency")} ({line.other_currency})</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{line.leads}</TableCell>
                    <TableCell className="text-right tabular-nums">{line.invoices}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(line.revenue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(line.costs)}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(line.spend)}</TableCell>
                    <TableCell className={`text-right font-semibold tabular-nums ${line.profit < 0 ? "text-destructive" : ""}`}>
                      {money(line.profit)}{line.missing_costs > 0 && " *"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

      {invoices.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] font-medium">{t("metaProfit.enterCosts")}</summary>
          <ul className="mt-2 divide-y divide-[#ECECEF]">
            {invoices.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px]">
                <span className="tabular-nums">{invoice.number} · {money(invoice.revenue)}</span>
                <CostField invoice={invoice} label={t("metaProfit.costFor")} save={t("common.save")} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
