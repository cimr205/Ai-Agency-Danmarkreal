import { assertEquals } from "jsr:@std/assert@1";
import { constantTimeEqual, isFreeModel, resetRouterState, routeChat, routerConfigFromEnv, type RouterConfig } from "./aiRouter.ts";

const env = (extra: Record<string, string> = {}) => (k: string) => ({
  LOCAL_LLM_API_KEY: "or-key",
  LOCAL_LLM_MODEL: "a/free-1:free",
  LOCAL_LLM_FALLBACK_MODELS: "b/paid,c/free-2:free",
  GROQ_API_KEY: "groq-key",
  GROQ_MODELS: "g1,g2",
  ...extra,
} as Record<string, string>)[k];

type Call = { url: string; body: Record<string, unknown>; auth: string };
function fakeFetch(statuses: number[], calls: Call[]): typeof fetch {
  let i = 0;
  return ((url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string), auth: (init.headers as Record<string, string>).Authorization });
    const status = statuses[i++] ?? 200;
    return Promise.resolve(new Response(status === 200 ? '{"choices":[]}' : '{"error":{}}', { status }));
  }) as typeof fetch;
}
const deps = (f: typeof fetch) => ({ fetch: f, now: () => 1_000, log: () => {} });
const cfg = () => routerConfigFromEnv(env()) as RouterConfig;

Deno.test("only free OpenRouter models are configured", () => {
  const c = cfg();
  assertEquals(c.upstreams.map((u) => u.name), ["openrouter", "groq"]);
  assertEquals(c.upstreams[0].models, ["a/free-1:free", "c/free-2:free"]);
  assertEquals(isFreeModel("x/y"), false);
});

Deno.test("OpenRouter success is returned directly, paid model stripped", async () => {
  resetRouterState();
  const calls: Call[] = [];
  const res = await routeChat({ model: "x/paid", models: ["a/free-1:free"], messages: [] }, cfg(), deps(fakeFetch([200], calls)));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("X-AI-Provider"), "openrouter");
  assertEquals(calls.length, 1);
  assertEquals(calls[0].body.model, "a/free-1:free");
  assertEquals(calls[0].body.models, ["a/free-1:free", "c/free-2:free"]);
  assertEquals(calls[0].auth, "Bearer or-key");
});

Deno.test("OpenRouter daily limit falls back to Groq models one by one", async () => {
  resetRouterState();
  const calls: Call[] = [];
  const res = await routeChat({ model: "a/free-1:free", models: ["a/free-1:free"], reasoning: { effort: "none" }, messages: [] }, cfg(), deps(fakeFetch([429, 429, 200], calls)));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("X-AI-Provider"), "groq|g2");
  assertEquals(calls.map((c) => c.body.model), ["a/free-1:free", "g1", "g2"]);
  assertEquals(calls[1].auth, "Bearer groq-key");
  assertEquals("models" in calls[1].body, false);
  assertEquals("reasoning" in calls[1].body, false);
});

Deno.test("exhausted providers are skipped on the next request", async () => {
  resetRouterState();
  await routeChat({ messages: [] }, cfg(), deps(fakeFetch([429, 200], [])));
  const calls: Call[] = [];
  await routeChat({ messages: [] }, cfg(), deps(fakeFetch([200], calls)));
  assertEquals(calls.map((c) => c.body.model), ["g1"]);
});

Deno.test("a bad request on Groq is not retried elsewhere", async () => {
  resetRouterState();
  const calls: Call[] = [];
  const res = await routeChat({ messages: [] }, cfg(), deps(fakeFetch([429, 400], calls)));
  assertEquals(res.status, 400);
  assertEquals(calls.length, 2);
});

Deno.test("an OpenRouter 400 (e.g. retired model id) still tries Groq", async () => {
  resetRouterState();
  const calls: Call[] = [];
  const res = await routeChat({ messages: [] }, cfg(), deps(fakeFetch([400, 200], calls)));
  assertEquals(res.status, 200);
  assertEquals(calls.map((c) => c.body.model), ["a/free-1:free", "g1"]);
});

Deno.test("invalid model output tries the next model", async () => {
  resetRouterState();
  let n = 0;
  const calls: string[] = [];
  const f = ((_u: string, init: RequestInit) => {
    calls.push(JSON.parse(init.body as string).model);
    n++;
    if (n === 1) return Promise.resolve(new Response("{}", { status: 429 }));
    if (n === 2) return Promise.resolve(new Response('{"error":{"code":"json_validate_failed"}}', { status: 400 }));
    return Promise.resolve(new Response("{}", { status: 200 }));
  }) as unknown as typeof fetch;
  const res = await routeChat({ messages: [] }, cfg(), deps(f));
  assertEquals(res.status, 200);
  assertEquals(calls, ["a/free-1:free", "g1", "g2"]);
});

Deno.test("everything used up gives 429", async () => {
  resetRouterState();
  const res = await routeChat({ messages: [] }, cfg(), deps(fakeFetch([429, 503, 429], [])));
  assertEquals(res.status, 429);
});

Deno.test("network errors fall through", async () => {
  resetRouterState();
  let n = 0;
  const f = (() => (n++ === 0 ? Promise.reject(new TypeError("down")) : Promise.resolve(new Response("{}", { status: 200 })))) as unknown as typeof fetch;
  const res = await routeChat({ messages: [] }, cfg(), deps(f));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("X-AI-Provider"), "groq|g1");
});

Deno.test("no Groq key: OpenRouter only; no key at all: not configured", () => {
  assertEquals(routerConfigFromEnv(env({ GROQ_API_KEY: "" }))?.upstreams.map((u) => u.name), ["openrouter"]);
  assertEquals(routerConfigFromEnv(env({ LOCAL_LLM_API_KEY: "" })), null);
});

Deno.test("caller key comparison", () => {
  assertEquals(constantTimeEqual("abc", "abc"), true);
  assertEquals(constantTimeEqual("abc", "abd"), false);
  assertEquals(constantTimeEqual("abc", "abcd"), false);
});
