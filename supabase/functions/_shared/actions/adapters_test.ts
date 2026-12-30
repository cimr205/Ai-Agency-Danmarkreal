// Every caller that creates a task goes through executeTaskCreate. The
// function entry points start a server on import, so their wiring is checked
// in their source; their adapters are run for real.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { executeTaskAction, resolveOperatingManagerRoles } from "../../ai-operating-manager/taskActions.ts";
import { runCreateTaskTool } from "../../smart-assistant/createTaskTool.ts";
import { reactToInboundLead } from "../inboundReaction.ts";
import type { ActionContext } from "./contracts.ts";
import { executeTaskCreate } from "./tasks.ts";
import { fakeDb, has, type Query } from "./testDb.ts";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const USER = "22222222-2222-4222-8222-222222222222";
const LEAD = "44444444-4444-4444-8444-444444444444";

function workspace(roles: string[], extra: (q: Query) => ReturnType<Parameters<typeof fakeDb>[0]> = () => undefined) {
  return fakeDb((q) => {
    const custom = extra(q);
    if (custom) return custom;
    const inCompany = has(q, "company_id", COMPANY);
    if (q.table === "profiles") return { data: inCompany && has(q, "user_id", USER) ? { user_id: USER } : null, error: null };
    if (q.table === "user_roles") return { data: roles.map((role) => ({ role })), error: null };
    if (q.table === "customers" && q.op === "select") return { data: inCompany && has(q, "id", LEAD) ? { id: LEAD } : null, error: null };
    if (q.table === "tasks" && q.op === "insert") return { data: { id: "t1", title: (q.payload as { title: string }).title, status: "pending" }, error: null };
    return undefined;
  });
}
const taskInserts = (db: ReturnType<typeof fakeDb>) => db.queries.filter((q) => q.table === "tasks" && q.op === "insert").map((q) => q.payload);

function spy() {
  const calls: Array<{ ctx: Omit<ActionContext, "db">; input: unknown }> = [];
  const execute = (ctx: ActionContext, input: unknown) => {
    calls.push({ ctx: { companyId: ctx.companyId, userId: ctx.userId, roles: ctx.roles }, input });
    return executeTaskCreate(ctx, input);
  };
  return { calls, execute };
}

Deno.test("both callers hand the shared executor a server-built context", async () => {
  const om = spy();
  await executeTaskAction(workspace([]), COMPANY, USER, ["manager"], { title: "Fra driftslederen" }, om.execute);
  assertEquals(om.calls, [{ ctx: { companyId: COMPANY, userId: USER, roles: ["manager"] }, input: { title: "Fra driftslederen" } }]);

  const sa = spy();
  const result = await runCreateTaskTool(workspace(["employee"]), USER, COMPANY, { title: "Fra assistenten", due_date: "2027-01-05" }, sa.execute);
  assertEquals(result, { success: true, result: '✅ Opgave oprettet: "Fra assistenten" (deadline: 2027-01-05)' });
  assertEquals(sa.calls, [{
    ctx: { companyId: COMPANY, userId: USER, roles: ["employee"] },
    input: { title: "Fra assistenten", description: null, priority: "medium", due_date: "2027-01-05" },
  }]);
});

Deno.test("both callers write the same row shape through the default executor", async () => {
  const omDb = workspace([]);
  await executeTaskAction(omDb, COMPANY, USER, ["owner"], { title: "A", priority: "medium" });
  const saDb = workspace(["owner"]);
  await runCreateTaskTool(saDb, USER, COMPANY, { title: "A" });
  const shape = (rows: unknown[]) => rows.map((r) => Object.keys(r as object).filter((k) => (r as Record<string, unknown>)[k] != null).sort());
  assertEquals(shape(taskInserts(omDb)), shape(taskInserts(saDb)));
  assertEquals(taskInserts(saDb), [{ title: "A", description: null, priority: "medium", due_date: null, company_id: COMPANY, created_by: USER, status: "pending" }]);
});

Deno.test("assistant: model-supplied company_id and ids are dropped, not used", async () => {
  const db = workspace(["employee"]);
  const args = { title: "x", company_id: OTHER, created_by: OTHER, lead_id: OTHER } as Record<string, unknown>;
  const result = await runCreateTaskTool(db, USER, COMPANY, args);
  assertEquals(result.success, true);
  const [row] = taskInserts(db) as Array<Record<string, unknown>>;
  assertEquals([row.company_id, row.created_by, row.lead_id], [COMPANY, USER, undefined]);
});

Deno.test("assistant: readonly, deactivated and foreign users are refused with the tool's wording", async () => {
  const readonly = workspace(["readonly"]);
  assertEquals(await runCreateTaskTool(readonly, USER, COMPANY, { title: "x" }), { success: false, result: "Opgave fejl: Du har ikke rettighed til opret en intern opgave" });
  assertEquals(taskInserts(readonly).length, 0);

  const deactivated = workspace(["employee"], (q) => q.table === "employee_profiles" ? { data: { id: "e" }, error: null } : undefined);
  assertEquals(await runCreateTaskTool(deactivated, USER, COMPANY, { title: "x" }), { success: false, result: "Opgave fejl: Brugeren er deaktiveret" });

  const foreign = workspace(["owner"]);
  assertEquals(await runCreateTaskTool(foreign, USER, OTHER, { title: "x" }), { success: false, result: "Opgave fejl: Brugeren er ikke medlem af virksomheden" });
  assertEquals(taskInserts(foreign).length, 0);
});

Deno.test("assistant: a database error keeps the old wording", async () => {
  const db = workspace(["employee"], (q) => q.table === "tasks" ? { data: null, error: { message: "boom" } } : undefined);
  assertEquals(await runCreateTaskTool(db, USER, COMPANY, { title: "x" }), { success: false, result: "Opgave fejl: boom" });
});

Deno.test("operating manager: a readonly approver cannot execute, a foreign lead is refused", async () => {
  let thrown = "";
  try { await executeTaskAction(workspace([]), COMPANY, USER, ["readonly"], { title: "x" }); } catch (e) { thrown = (e as Error).message; }
  assertEquals(thrown, "Du har ikke rettighed til opret en intern opgave");
  thrown = "";
  const db = workspace([]);
  try { await executeTaskAction(db, COMPANY, USER, ["owner"], { title: "x", lead_id: OTHER }); } catch (e) { thrown = (e as Error).message; }
  assertEquals(thrown, "Leadet findes ikke i virksomheden");
  assertEquals(taskInserts(db).length, 0);
});

Deno.test("inbound: a policy-approved follow-up task goes through the executor and stores only the id", async () => {
  const db = workspace([], (q) => {
    if (q.table === "user_roles") return { data: { user_id: USER, role: "owner" }, error: null };
    if (q.table === "autopilot_actions" && q.op === "insert") return { data: { id: "a1", status: "awaiting_approval" }, error: null };
    if (q.op === "rpc" && q.table === "claim_ai_action_by_policy") return { data: { decision: "allow", reason: "policy", claimed: true, policy_id: "66666666-6666-4666-8666-666666666666", policy_version: 1 }, error: null };
    return undefined;
  });
  const outcome = await reactToInboundLead(db, { companyId: COMPANY, customerId: LEAD, submissionId: "s1", eventId: null, name: "Ada", today: "2027-01-05" });
  assertEquals(outcome, { action: "task_created_by_policy", actionId: "a1", taskId: "t1" });
  const [row] = taskInserts(db) as Array<Record<string, unknown>>;
  assertEquals([row.company_id, row.created_by, row.status, row.lead_id, row.priority], [COMPANY, USER, "pending", LEAD, "high"]);
  assert(db.queries.some((q) => q.table === "customers" && has(q, "id", LEAD) && has(q, "company_id", COMPANY)), "lead checked against the company");
  const completed = db.queries.find((q) => q.table === "autopilot_actions" && q.op === "update")!;
  assertEquals((completed.payload as { result: unknown }).result, { id: "t1" });
});

Deno.test("no caller inserts tasks on its own any more", async () => {
  const read = (p: string) => Deno.readTextFile(new URL(p, import.meta.url));
  const [om, sa, inbound] = await Promise.all([
    read("../../ai-operating-manager/index.ts"), read("../../smart-assistant/index.ts"), read("../inboundReaction.ts"),
  ]);
  for (const source of [om, sa, inbound]) assert(!/from\("tasks"\)\s*\.insert/.test(source), "a direct tasks insert is back");
  assert(om.includes('"tasks.create": TASK_CREATE') && om.includes("return await executeTaskAction(db, companyId, userId, roles, input)"));
  assert(sa.includes("return await runCreateTaskTool(supabase, userId, companyId, args)"));
  assert(inbound.includes("executeTaskCreate("));
});

Deno.test("operating manager: roles come from this company only, for an active member", async () => {
  // Roles in another company do not count: the lookup is scoped to the company (or the older company-less rows).
  const db = workspace([], (q) => {
    if (q.table !== "user_roles") return undefined;
    const scoped = q.filters.some(([op, v]) => op === "or" && v === `company_id.eq.${COMPANY},company_id.is.null`);
    return { data: scoped ? [{ role: "employee" }] : [{ role: "employee" }, { role: "owner" }], error: null };
  });
  assertEquals(await resolveOperatingManagerRoles(db, USER, COMPANY), { roles: ["employee"] });
  const lookup = db.queries.find((q) => q.table === "user_roles")!;
  assert(has(lookup, "user_id", USER));
  assert(lookup.filters.some(([op, v]) => op === "or" && v === `company_id.eq.${COMPANY},company_id.is.null`), "roles scoped to the company");

  const deactivated = workspace(["owner"], (q) => q.table === "employee_profiles" ? { data: { id: "e" }, error: null } : undefined);
  assertEquals(await resolveOperatingManagerRoles(deactivated, USER, COMPANY), { refused: "Brugeren er deaktiveret" });

  assertEquals(await resolveOperatingManagerRoles(workspace(["owner"]), USER, OTHER), { refused: "Brugeren er ikke medlem af virksomheden" });
  assertEquals(await resolveOperatingManagerRoles(workspace([]), USER, COMPANY), { refused: "No workspace role" });

  let thrown = "";
  const broken = workspace([], (q) => q.table === "profiles" ? { data: null, error: { message: "db down" } } : undefined);
  try { await resolveOperatingManagerRoles(broken, USER, COMPANY); } catch (e) { thrown = (e as Error).message; }
  assertEquals(thrown, "db down", "a failed lookup is an error, not a refusal");
});

Deno.test("operating manager: propose and execute both use the shared context", async () => {
  const om = await Deno.readTextFile(new URL("../../ai-operating-manager/index.ts", import.meta.url));
  assert(!om.includes("getRoles"), "the cross-company role lookup is back");
  assert(!/from\("user_roles"\)/.test(om), "index.ts reads user_roles on its own");
  // One resolution at the top of the request feeds every operation (propose, command, approve, retry).
  assertEquals(om.match(/resolveOperatingManagerRoles\(/g)?.length, 1);
  const at = om.indexOf("resolveOperatingManagerRoles(db, user.id, companyId)");
  assert(at > 0 && at < om.indexOf('operation === "propose"') && at < om.indexOf("claim_ai_action_execution"));
});
