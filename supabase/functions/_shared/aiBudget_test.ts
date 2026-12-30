import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { budgetedFetch } from "./aiBudget.ts";

function db(allowed: boolean) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  return { calls, rpc: (fn: string, args: Record<string, unknown>) => (calls.push([fn, args]), Promise.resolve({ data: { allowed }, error: null })) };
}
const init = { method: "POST", body: JSON.stringify({ model: "m", messages: [] }) };

Deno.test("no model call once the budget is used up", async () => {
  let sent = 0;
  const res = await budgetedFetch(db(false), "co", "a", () => (sent++, Promise.resolve(new Response("{}"))))("http://model", init);
  assertEquals([res.status, sent], [429, 0]);
});

Deno.test("an answered call is booked and the answer is still readable", async () => {
  const d = db(true);
  const answer = { model: "served", usage: { prompt_tokens: 7, completion_tokens: 3 } };
  const res = await budgetedFetch(d, "co", "writer", () => Promise.resolve(Response.json(answer)))("http://model", init);
  assertEquals(await res.json(), answer);
  const event = d.calls.find(([fn]) => fn === "record_ai_usage")?.[1]._event as Record<string, unknown>;
  assertEquals([event.company_id, event.agent, event.model, event.input_tokens, event.output_tokens], ["co", "writer", "served", 7, 3]);
});

Deno.test("every company-scoped model call goes through the budget", async () => {
  const root = new URL("../", import.meta.url);
  for await (const dir of Deno.readDir(root)) {
    if (!dir.isDirectory || dir.name.startsWith("_")) continue;
    const source = await Deno.readTextFile(new URL(`${dir.name}/index.ts`, root)).catch(() => "");
    assertEquals(/await fetch\((ai|model)\.url/.test(source), dir.name === "website-analysis", dir.name);
  }
});
