import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { ActionRefused, resolveActionContext } from "./contracts.ts";
import { executeTaskCreate, TASK_CREATE, validateTaskCreate } from "./tasks.ts";
import { fakeDb, has, type Query } from "./testDb.ts";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const USER = "22222222-2222-4222-8222-222222222222";
const MATE = "33333333-3333-4333-8333-333333333333";
const LEAD = "44444444-4444-4444-8444-444444444444";
const DEAL = "55555555-5555-4555-8555-555555555555";

// A company with one teammate, one lead and one deal; everything else belongs elsewhere.
function company(overrides: (q: Query) => ReturnType<Parameters<typeof fakeDb>[0]> = () => undefined) {
  return fakeDb((q) => {
    const custom = overrides(q);
    if (custom) return custom;
    const inCompany = has(q, "company_id", COMPANY);
    if (q.op === "select" && q.table === "profiles") return { data: inCompany && (has(q, "user_id", MATE) || has(q, "user_id", USER)) ? { user_id: "x" } : null, error: null };
    if (q.op === "select" && q.table === "employee_profiles") return { data: null, error: null };
    if (q.op === "select" && q.table === "customers") return { data: inCompany && has(q, "id", LEAD) ? { id: LEAD } : null, error: null };
    if (q.op === "select" && q.table === "deals") return { data: inCompany && has(q, "id", DEAL) ? { id: DEAL } : null, error: null };
    if (q.op === "insert" && q.table === "tasks") return { data: { id: "t1", title: (q.payload as { title: string }).title, status: "pending" }, error: null };
    return undefined;
  });
}

const inserts = (db: ReturnType<typeof fakeDb>) => db.queries.filter((q) => q.op === "insert" && q.table === "tasks");

Deno.test("creates a task in the context's company, by the context's user", async () => {
  const db = company();
  const task = await executeTaskCreate({ db, companyId: COMPANY, userId: USER, roles: ["employee"] }, {
    title: "Ring op", priority: "high", due_date: "2027-01-05", assigned_to: MATE, lead_id: LEAD, deal_id: DEAL,
  });
  assertEquals(task, { id: "t1", title: "Ring op", status: "pending" });
  assertEquals(inserts(db).map((q) => q.payload), [{
    title: "Ring op", priority: "high", due_date: "2027-01-05", assigned_to: MATE, lead_id: LEAD, deal_id: DEAL,
    company_id: COMPANY, created_by: USER, status: "pending",
  }]);
  assertEquals(inserts(db)[0].columns, "id,title,status");
});

Deno.test("an injected company_id, created_by or status is rejected, nothing is written", async () => {
  for (const field of ["company_id", "created_by", "status"]) {
    const db = company();
    await assertRejects(
      () => executeTaskCreate({ db, companyId: COMPANY, userId: USER, roles: ["owner"] }, { title: "x", [field]: OTHER }),
      Error, `Ukendte felter: ${field}`,
    );
    assertEquals(db.queries.length, 0);
  }
});

Deno.test("readonly and partner users are refused before anything is read", async () => {
  for (const roles of [["readonly"], ["partner"], []] as const) {
    const db = company();
    await assertRejects(
      () => executeTaskCreate({ db, companyId: COMPANY, userId: USER, roles: [...roles] }, { title: "x" }),
      ActionRefused, "Du har ikke rettighed til opret en intern opgave",
    );
    assertEquals(db.queries.length, 0);
  }
});

Deno.test("ids from another company are refused, nothing is written", async () => {
  const ctx = (db: ReturnType<typeof fakeDb>) => ({ db, companyId: COMPANY, userId: USER, roles: ["manager" as const] });
  for (const [field, message] of [["assigned_to", "Den ansvarlige er ikke medlem"], ["lead_id", "Leadet findes ikke"], ["deal_id", "Dealen findes ikke"]]) {
    const db = company();
    await assertRejects(() => executeTaskCreate(ctx(db), { title: "x", [field]: OTHER }), ActionRefused, message);
    assertEquals(inserts(db).length, 0);
  }
});

Deno.test("a deactivated assignee is refused", async () => {
  const db = company((q) => q.table === "employee_profiles" && has(q, "user_id", MATE) ? { data: { id: "e1" }, error: null } : undefined);
  await assertRejects(
    () => executeTaskCreate({ db, companyId: COMPANY, userId: USER, roles: ["owner"] }, { title: "x", assigned_to: MATE }),
    ActionRefused, "Den ansvarlige er deaktiveret",
  );
  assertEquals(inserts(db).length, 0);
});

Deno.test("a failed reference lookup refuses instead of passing", async () => {
  const db = company((q) => q.table === "deals" ? { data: null, error: { message: "boom" } } : undefined);
  await assertRejects(
    () => executeTaskCreate({ db, companyId: COMPANY, userId: USER, roles: ["owner"] }, { title: "x", deal_id: DEAL }),
    Error, "boom",
  );
  assertEquals(inserts(db).length, 0);
});

Deno.test("a database error on insert is surfaced", async () => {
  const db = company((q) => q.op === "insert" ? { data: null, error: { message: "permission denied for table tasks" } } : undefined);
  await assertRejects(
    () => executeTaskCreate({ db, companyId: COMPANY, userId: USER, roles: ["owner"] }, { title: "x" }),
    Error, "permission denied for table tasks",
  );
});

Deno.test("validation: title required, malformed fields named, empty optionals allowed", () => {
  assertEquals(TASK_CREATE.risk, "low");
  assertEquals(validateTaskCreate({ title: "x", description: null, due_date: "" }), { title: "x", description: null, due_date: "" });
  for (const [input, message] of [
    [{}, "title skal være udfyldt"],
    [{ title: "  " }, "title skal være udfyldt"],
    [{ title: "x", due_date: "ikke en dato" }, "due_date er ikke en gyldig dato"],
    [{ title: "x", lead_id: "abc" }, "lead_id er ikke et gyldigt id"],
    ["x", "Action input skal være et objekt"],
  ] as const) {
    let thrown = "";
    try { validateTaskCreate(input); } catch (e) { thrown = (e as Error).message; }
    assertEquals(thrown, message);
  }
});

Deno.test("context: roles come from the database, scoped to the company", async () => {
  const db = company((q) => q.table === "user_roles" ? { data: [{ role: "employee" }, { role: "employee" }], error: null } : undefined);
  const ctx = await resolveActionContext(db, USER, COMPANY);
  assertEquals(ctx.roles, ["employee"]);
  const rolesQuery = db.queries.find((q) => q.table === "user_roles")!;
  assertEquals(has(rolesQuery, "user_id", USER), true);
  assertEquals(rolesQuery.filters.some(([op, v]) => op === "or" && v === `company_id.eq.${COMPANY},company_id.is.null`), true);
});

Deno.test("context: a non-member or deactivated user gets no context", async () => {
  await assertRejects(() => resolveActionContext(company(), USER, OTHER), ActionRefused, "Brugeren er ikke medlem");
  const deactivated = company((q) => q.table === "employee_profiles" && has(q, "user_id", USER) ? { data: { id: "e" }, error: null } : undefined);
  await assertRejects(() => resolveActionContext(deactivated, USER, COMPANY), ActionRefused, "Brugeren er deaktiveret");
  await assertRejects(() => resolveActionContext(company(), "", COMPANY), ActionRefused, "Ingen virksomhed tilknyttet");
});
