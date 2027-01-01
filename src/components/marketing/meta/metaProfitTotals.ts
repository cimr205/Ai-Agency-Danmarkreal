import type { ProfitFigures, ProfitRow } from "@/hooks/api/useMetaProfit";

export interface ProfitLine extends ProfitFigures {
  id: string;
  name: string;
  profit: number;
}

const KEYS = ["spend", "leads", "invoices", "revenue", "costs", "missing_costs", "other_currency"] as const;

/** One line per ad, or the ads of a campaign added together. Best profit first. */
export function profitLines(rows: ProfitRow[], by: "ad" | "campaign"): ProfitLine[] {
  const lines = new Map<string, ProfitLine>();
  for (const row of rows) {
    const id = by === "ad" ? row.ad_id : row.campaign_id ?? "";
    const line = lines.get(id) ?? {
      id, name: (by === "ad" ? row.ad_name : row.campaign_name) ?? "—",
      spend: 0, leads: 0, invoices: 0, revenue: 0, costs: 0, missing_costs: 0, other_currency: 0, profit: 0,
    };
    for (const key of KEYS) line[key] += Number(row[key]);
    line.profit = line.revenue - line.costs - line.spend;
    lines.set(id, line);
  }
  return [...lines.values()].sort((a, b) => b.profit - a.profit);
}
