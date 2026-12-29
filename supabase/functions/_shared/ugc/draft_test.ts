import assert from "node:assert/strict";
import { resetRouterState } from "../aiRouter.ts";
import { draftScript, modelsFor, parseDraft } from "./draft.ts";

const input = { companyName: "Murer ApS", brief: "Badeværelser i Aarhus", topic: "", language: "da" as const, recentTopics: ["Fuger"] };

function deps(status: number, body: unknown, seen: Array<Record<string, unknown>> = []) {
  return {
    fetch: ((_url: string, init: RequestInit) => {
      seen.push(JSON.parse(String(init.body)));
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as unknown as typeof fetch,
    now: () => 0,
    log: () => {},
  };
}

Deno.test("only free models are ever asked", () => {
  assert.ok(modelsFor("script").every((m) => m.endsWith(":free") || m === "openrouter/free"));
  assert.deepEqual(modelsFor("script", "openai/gpt-5, a/b:free"), ["a/b:free"]);
  assert.deepEqual(modelsFor("script", "openai/gpt-5"), modelsFor("script"));
});

Deno.test("a reply wrapped in text or code fences is read; anything else is refused", () => {
  assert.deepEqual(parseDraft('```json\n{"topic":"Fliser","script":"Hej."}\n```'), { topic: "Fliser", script: "Hej." });
  assert.equal(parseDraft("Hej, her er dit manuskript"), null);
  assert.equal(parseDraft('{"topic":"x","script":""}'), null);
});

Deno.test("a draft reports which model wrote it and sends no paid model id", async () => {
  resetRouterState();
  const seen: Array<Record<string, unknown>> = [];
  const res = await draftScript(input, { apiKey: "k", models: modelsFor("script") },
    deps(200, { model: "google/gemma-4-31b-it:free", choices: [{ message: { content: '{"topic":"Bad","script":"Hej."}' } }] }, seen));
  assert.deepEqual(res, { ok: true, topic: "Bad", script: "Hej.", model: "google/gemma-4-31b-it:free" });
  assert.deepEqual(seen[0].models, modelsFor("script"));
});

Deno.test("an exhausted quota and an unreadable reply are reported, never filled in", async () => {
  resetRouterState();
  const cfg = { apiKey: "k", models: modelsFor("script") };
  assert.deepEqual(await draftScript(input, cfg, deps(429, {})), { ok: false, error: "ai_busy" });
  resetRouterState();
  assert.deepEqual(await draftScript(input, cfg, deps(200, { choices: [{ message: { content: "nej" } }] })), { ok: false, error: "ai_unusable" });
});
