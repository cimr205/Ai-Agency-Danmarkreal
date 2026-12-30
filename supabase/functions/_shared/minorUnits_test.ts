import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { amountProblem, majorUnits, minorUnits } from "./stripeConnect.ts";

Deno.test("Stripe amounts: exact or refused, never rounded", () => {
  assertEquals(minorUnits(100.4, "DKK"), 10040);
  assertEquals(minorUnits(100, "JPY"), 100);
  assertEquals(majorUnits(100, "JPY"), 100);
  assertThrows(() => minorUnits(100.4, "JPY"));
  assertEquals(amountProblem({ amount_total: 100, currency: "jpy" }, { amount: 100.4, currency: "JPY" }), "Checkout amount does not match invoice");
});
