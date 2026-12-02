import { test, expect } from "@playwright/test";
import { loadTenants, signIn, testConfig, serviceSelect } from "../support/testProject.ts";

// Regression for QA findings ISS-012 and ISS-002, through the REAL PostgREST
// path with a real user JWT (so RLS and get_user_company_id(auth.uid()) apply,
// which the plain-SQL tests in supabase/tests cannot cover).
//
// Runs only against the dedicated non-production test project (see README).
// All rows it creates carry the invoice number prefix "e2e-qa-agg-" and are
// removed in afterAll.

const PREFIX = "e2e-qa-agg-";

async function rest(path: string, init: RequestInit & { jwt?: string; service?: boolean } = {}) {
  const { url, anonKey, serviceRoleKey } = testConfig();
  const token = init.service ? serviceRoleKey : init.jwt ?? anonKey;
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: init.service ? serviceRoleKey : anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const summary = async (jwt: string) => (await rest("rpc/get_dashboard_summary", { method: "POST", jwt, body: "{}" })).json;

test.describe("dashboard aggregates (ISS-012) and company scope (ISS-002)", () => {
  let jwtA: string;
  let jwtB: string;
  let companyA: string;
  let customerA: string;
  let userA: string;

  test.beforeAll(async () => {
    const { tenants, password } = loadTenants();
    const ownerA = tenants.a.users.find((u) => u.role === "owner")!;
    const ownerB = tenants.b.users.find((u) => u.role === "owner") ?? tenants.b.users[0];
    jwtA = await signIn(ownerA.email, password);
    jwtB = await signIn(ownerB.email, password);
    companyA = tenants.a.companyId;
    userA = ownerA.userId;
    const created = await rest("customers", {
      service: true, method: "POST",
      body: JSON.stringify({ company_id: companyA, name: "e2e-qa-agg customer", email: "e2e-qa-agg@e2e.aiagencydk.test", record_type: "customer" }),
    });
    expect(created.status).toBe(201);
    customerA = created.json[0].id;
  });

  test.afterAll(async () => {
    await rest(`invoices?invoice_number=like.${PREFIX}*`, { service: true, method: "DELETE" });
    await rest(`customers?id=eq.${customerA}`, { service: true, method: "DELETE" });
  });

  async function addInvoice(n: string, amount: number, status: string, dueOffsetDays: number) {
    const due = new Date(Date.now() + dueOffsetDays * 86400000).toISOString().slice(0, 10);
    const res = await rest("invoices", {
      service: true, method: "POST",
      body: JSON.stringify({ company_id: companyA, customer_id: customerA, invoice_number: PREFIX + n, amount, status, due_date: due, created_by: userA }),
    });
    expect(res.status).toBe(201);
    return res.json[0].id as string;
  }

  test("ISS-012: draft and cancelled invoices are not revenue or overdue; sent/paid are", async () => {
    const base = (await summary(jwtA)).invoices;
    const draftId = await addInvoice("draft", 4629.38, "draft", -10);
    await addInvoice("cancelled", 2000, "cancelled", -10);
    const afterVoid = (await summary(jwtA)).invoices;
    expect(afterVoid.monthValue - base.monthValue).toBe(0);
    expect(afterVoid.overdue - base.overdue).toBe(0);
    expect(afterVoid.overdueValue - base.overdueValue).toBe(0);

    await addInvoice("sent", 4000, "sent", 14);
    await addInvoice("late", 500, "sent", -3);
    await addInvoice("paid", 250, "paid", -30);
    const afterReal = (await summary(jwtA)).invoices;
    expect(afterReal.monthValue - base.monthValue).toBe(4750);
    expect(afterReal.overdue - base.overdue).toBe(1);
    expect(afterReal.overdueValue - base.overdueValue).toBe(500);

    // lifecycle: sending the past-due draft makes it count
    const sendRes = await rest(`invoices?id=eq.${draftId}`, { service: true, method: "PATCH", body: JSON.stringify({ status: "sent" }) });
    expect(sendRes.status).toBe(200);
    const afterSend = (await summary(jwtA)).invoices;
    expect(afterSend.monthValue - base.monthValue).toBeCloseTo(4750 + 4629.38, 2);
  });

  test("ISS-002: tenant dashboards only count their own company's employees", async () => {
    const [ownA] = await serviceSelect("employee_profiles", `company_id=eq.${companyA}&select=id`).then((r) => [r.length]);
    const sA = await summary(jwtA);
    expect(sA.employees.total).toBe(ownA);

    const { tenants } = loadTenants();
    const ownB = (await serviceSelect("employee_profiles", `company_id=eq.${tenants.b.companyId}&select=id`)).length;
    const sB = await summary(jwtB);
    expect(sB.employees.total).toBe(ownB);
  });
});
