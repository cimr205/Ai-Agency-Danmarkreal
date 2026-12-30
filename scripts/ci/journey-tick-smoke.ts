/**
 * The scheduled engine run, against a local Supabase edge runtime: it must
 * refuse strangers, run a due journey through the Mastra workflow and stop at
 * the owner's approval instead of sending. The model is a fake
 * OpenAI-compatible server started here, so the whole model path (request,
 * parsing, server validation, usage ledger) runs without a real key.
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const URL_ = process.env.API_URL!;
if (!/127\.0\.0\.1|localhost/.test(URL_)) throw new Error("local only");
const db = createClient(URL_, process.env.SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
const tick = (secret: string, task: string) => fetch(`${URL_}/functions/v1/journey-tick`, {
  method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify({ task }),
});

function assert(ok: unknown, what: string, detail?: unknown): asserts ok {
  if (!ok) throw new Error(`${what}: ${JSON.stringify(detail)}`);
  console.log(`ok   ${what}`);
}
async function must<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<NonNullable<T>> {
  const { data, error } = await p;
  if (error) throw new Error(JSON.stringify(error));
  return data as NonNullable<T>;
}

// The edge runtime runs in a container and reaches this through host.docker.internal.
const MODEL_REPLY = "Tak for din besked. Hvad kan vi hjælpe dig med?";
const modelCalls: Array<{ auth: string; body: string }> = [];
const model = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    modelCalls.push({ auth: String(req.headers.authorization ?? ""), body });
    const content = body.includes("GIV-VOLAPYK") ? "det her er ikke JSON"
      : JSON.stringify({ intent: "question", move: "ask_offer", reasoning: "Kunden har ikke valgt en ydelse", uncertainty: "low", reply: MODEL_REPLY });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "fake", object: "chat.completion", created: 1, model: "fake/model",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 } }));
  });
});
await new Promise<void>((r) => model.listen(Number(process.env.FAKE_MODEL_PORT), "0.0.0.0", r));

// Wait for the runtime; the first request also downloads the dependencies.
let first: Response | null = null;
for (let i = 0; i < 90; i++) {
  first = await tick("wrong", "journeys").catch(() => null);
  if (first && ![502, 503, 504].includes(first.status)) break;
  await new Promise((r) => setTimeout(r, 2000));
}
assert(first?.status === 401, "a caller without the scheduler secret is refused", first?.status);

const run = randomBytes(3).toString("hex");
const user = await must(db.auth.admin.createUser({ email: `tick-${run}@e2e.test`, password: `E2e-${randomBytes(9).toString("base64url")}`, email_confirm: true }));
const ownerId = user.user!.id;
const company = await must(db.from("companies").insert({ name: `E2E tick ${run}`, trial_ends_at: new Date(Date.now() + 86_400_000).toISOString() }).select("id").single());
await must(db.from("profiles").update({ company_id: company.id }).eq("user_id", ownerId));
await db.from("user_roles").delete().eq("user_id", ownerId);
await must(db.from("user_roles").insert({ user_id: ownerId, role: "owner", company_id: company.id }));
const account = await must(db.from("email_accounts").insert({ company_id: company.id, user_id: ownerId, email_address: `sales-${run}@e2e.test`,
  access_token: "not-a-real-token", provider: "gmail", status: "connected" }).select("id").single());
const address = `kunde-${run}@kunde.test`;
const customer = await must(db.from("customers").insert({ company_id: company.id, name: "Test Kunde", email: address, record_type: "lead", acquisition_source: "website_form" }).select("id").single());
await must(db.from("emails").insert({ company_id: company.id, user_id: ownerId, email_account_id: account.id, customer_id: customer.id, direction: "inbound",
  from_address: address, to_addresses: [`sales-${run}@e2e.test`], subject: "Henvendelse", body_text: "Hej, kan I hjælpe os?", snippet: "Hej",
  gmail_id: `tick-${run}`, received_at: new Date().toISOString() }));

const res = await tick(process.env.TICK_SECRET!, "journeys");
const body = await res.json();
console.log(JSON.stringify(body));
assert(res.status === 200 && body.processed >= 1, "the tick ran the due journey", body);
const journey = await must(db.from("sales_journeys").select("id,stage,blocked_reason").eq("customer_id", customer.id).single());
const runs = await must(db.from("sales_journey_runs").select("worker,outcome,detail").eq("journey_id", journey.id));
assert(runs.some((r) => String(r.worker).startsWith("tick-")), "the run is recorded under the tick's worker", runs);
assert(journey.blocked_reason === "awaiting_owner", "without permission it waits for the owner", { journey, runs });
const sent = await must(db.from("emails").select("id").eq("company_id", company.id).eq("direction", "outbound"));
assert(sent.length === 0, "nothing was sent", sent);

assert(modelCalls.length >= 1 && modelCalls[0].auth === `Bearer ${process.env.FAKE_MODEL_KEY}`, "the engine asked the model with the configured key", modelCalls.length);
assert(modelCalls[0].body.includes("kan I hjælpe os?") && modelCalls[0].body.includes("cited_knowledge"), "the request carries the message and the answer schema", modelCalls[0].body.slice(0, 400));
const drafts = await must(db.from("autopilot_actions").select("preview").eq("company_id", company.id).eq("entity_id", String(journey.id)));
assert(drafts.some((d) => String((d.preview as { body?: string })?.body).includes(MODEL_REPLY)), "the model's reply waits as a draft for the owner", drafts);
const used = await must(db.from("ai_usage_events").select("outcome,input_tokens,output_tokens").eq("journey_id", journey.id));
assert(used.some((u) => u.outcome === "used" && u.input_tokens === 11 && u.output_tokens === 7), "the model use is on the ledger", used);

// A model that answers nonsense must not stop the sale or send anything.
const address2 = `volapyk-${run}@kunde.test`;
const customer2 = await must(db.from("customers").insert({ company_id: company.id, name: "Anden Kunde", email: address2, record_type: "lead", acquisition_source: "website_form" }).select("id").single());
await must(db.from("emails").insert({ company_id: company.id, user_id: ownerId, email_account_id: account.id, customer_id: customer2.id, direction: "inbound",
  from_address: address2, to_addresses: [`sales-${run}@e2e.test`], subject: "Henvendelse", body_text: "Hej GIV-VOLAPYK, kan I hjælpe?", snippet: "Hej",
  gmail_id: `tick2-${run}`, received_at: new Date().toISOString() }));
assert((await tick(process.env.TICK_SECRET!, "journeys")).status === 200, "the tick survives a useless model answer");
const journey2 = await must(db.from("sales_journeys").select("id,blocked_reason").eq("customer_id", customer2.id).single());
const used2 = await must(db.from("ai_usage_events").select("outcome").eq("journey_id", journey2.id));
assert(used2.some((u) => String(u.outcome).startsWith("fallback:")), "the fallback to the rules is recorded", used2);
assert(journey2.blocked_reason === "awaiting_owner", "the rules' draft waits for the owner", journey2);
const sent2 = await must(db.from("emails").select("id").eq("company_id", company.id).eq("direction", "outbound"));
assert(sent2.length === 0, "still nothing was sent", sent2);
model.close();

const calendar = await tick(process.env.TICK_SECRET!, "calendar");
assert(calendar.status === 200, "calendar sync answers on its own", await calendar.json());

const maintain = await tick(process.env.TICK_SECRET!, "maintain");
assert(maintain.status === 200, "the hourly cycles run", await maintain.json());
