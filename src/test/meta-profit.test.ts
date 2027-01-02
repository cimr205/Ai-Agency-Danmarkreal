import { describe, expect, it } from "vitest";
import { copenhagenPeriod } from "@/hooks/api/useMetaProfit";
import { profitLines } from "@/components/marketing/meta/metaProfitTotals";

const row = { spend: 100, leads: 2, invoices: 1, revenue: 500, costs: 50, missing_costs: 0, other_currency: 0 };
const rows = [
  { ...row, ad_id: "a", ad_name: "A", campaign_id: "c", campaign_name: "C" },
  { ...row, ad_id: "b", ad_name: "B", campaign_id: "c", campaign_name: "C", revenue: 0, costs: 0, missing_costs: 1 },
];

describe("profitLines", () => {
  it("subtracts costs and spend per ad, best first", () => {
    expect(profitLines(rows, "ad").map((l) => [l.id, l.profit])).toEqual([["a", 350], ["b", -100]]);
  });

  it("adds a campaign's ads together and keeps the warning", () => {
    expect(profitLines(rows, "campaign")).toEqual([
      expect.objectContaining({ id: "c", name: "C", spend: 200, revenue: 500, costs: 50, profit: 250, missing_costs: 1 }),
    ]);
  });
});

describe("copenhagenPeriod", () => {
  it("counts Danish calendar days across the change to summer time", () => {
    // 22:30 UTC on 28 March is already 29 March in Copenhagen.
    expect(copenhagenPeriod(3, new Date("2027-03-28T22:30:00Z"))).toEqual({ p_from: "2027-03-27", p_to: "2027-03-29" });
  });
});
