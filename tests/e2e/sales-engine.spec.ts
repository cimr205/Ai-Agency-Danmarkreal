import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { qaSupabaseUrl } from "./qa-target";
import { captureErrors, expectAppMounted } from "./helpers";
import { LOCALE } from "./registry";

/**
 * Sales engine page through the real UI, on every viewport: the owner
 * answers the Control Room (correct, reject, approve once), follows
 * customers and their steps, marks a meeting held, pauses and resumes the
 * autopilot, saves settings, and sees an honest message when online payment
 * is not set up. Every click is checked against the database afterwards.
 * Data is seeded per test with the service role of the throwaway local
 * Supabase (QA_SERVICE_ROLE_KEY); nothing here runs against production.
 */
const URL = qaSupabaseUrl();
const SERVICE = process.env.QA_SERVICE_ROLE_KEY ?? "";
const svc = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const PAGE = `/${LOCALE}/app/workspace/sales-engine`;

test.skip(!SERVICE, "needs QA_SERVICE_ROLE_KEY of the isolated Supabase");
test.setTimeout(120_000);

interface Seed { stamp: string; companyId: string; customerId: string; customerName: string; journeyId: string; fact: string; reject: string; approve: string; approveAction: string; meetingId: string | null }

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  return data;
}

async function tenant(key: "A" | "B") {
  const tenants = JSON.parse(readFileSync("tests/e2e/.auth/tenants.json", "utf8")) as Array<{ key: string; email: string }>;
  const email = tenants.find((t) => t.key === key)!.email;
  const users = await must(svc.auth.admin.listUsers({ perPage: 1000 }), "users");
  const user = users.users.find((u) => u.email === email)!;
  const profile = await must(svc.from("profiles").select("company_id").eq("user_id", user.id).single(), "profile");
  return { ownerId: user.id, companyId: profile.company_id as string };
}

/** A customer who wrote in, three open owner decisions and a booked meeting. */
async function seed(): Promise<Seed> {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const { ownerId, companyId } = await tenant("A");
  let account = await must(svc.from("email_accounts").select("id,email_address").eq("company_id", companyId).maybeSingle(), "mailbox");
  if (!account) {
    account = await must(svc.from("email_accounts").insert({ company_id: companyId, user_id: ownerId, email_address: `sales-${stamp}@qa.test`, access_token: "simulated", provider: "gmail", status: "connected" })
      .select("id,email_address").single(), "mailbox insert");
  }
  const offers = await must(svc.from("tenant_offers").select("id").eq("company_id", companyId).eq("status", "approved"), "offers");
  if (!offers.length) {
    await must(svc.from("tenant_offers").insert({ company_id: companyId, name: "QA Badeværelse", description: "Renovering", status: "approved", approved_at: new Date().toISOString(),
      unit_price: 100000, min_unit_price: 90000, price_unit: "job", currency: "DKK" }), "offer");
  }
  const customerName = `QA Kunde ${stamp}`;
  const email = `kunde-${stamp}@qa.test`;
  const cust = await must(svc.from("customers").insert({ company_id: companyId, name: customerName, email, record_type: "lead", acquisition_source: "website_form" }).select("id").single(), "customer");
  await must(svc.from("emails").insert({ company_id: companyId, user_id: ownerId, email_account_id: account.id, customer_id: cust.id, direction: "inbound", from_address: email,
    to_addresses: [account.email_address], subject: "Badeværelse", body_text: "Hej, kan I renovere vores badeværelse?", snippet: "Hej", gmail_id: `in-${stamp}`, received_at: new Date().toISOString() }), "inbound");
  const journey = await must(svc.from("sales_journeys").select("id").eq("customer_id", cust.id).single(), "journey");
  const open = (title: string, extra: Record<string, unknown>) => must(svc.rpc("open_control_room_request", { _company_id: companyId,
    _request: { journey_id: journey.id, title, why: "QA: syntetisk beslutning", dedupe_key: `qa-${title}`, ...extra } }), `request ${title}`);
  const fact = `Garanti ${stamp}`, reject = `Afvis ${stamp}`, approve = `Godkend ${stamp}`;
  await open(fact, { kind: "missing_fact", fact_key: `qa.warranty.${stamp}` });
  await open(reject, { kind: "escalation" });
  const gate = await must(svc.rpc("journey_gate_action", { _journey_id: journey.id, _action_name: "email.send",
    _input: { to: email, subject: "Tak", body: `QA ${stamp}` }, _reason: "QA godkendelse", _request: { title: approve, why: "QA: send mail", recipient: email } }), "gate") as { action_id: string };
  const from = new Date(Date.now() + 86400_000);
  const slots = await must(svc.rpc("meeting_slots", { _company_id: companyId, _from: from.toISOString(), _to: new Date(from.getTime() + 14 * 86400_000).toISOString(), _limit: 1 }), "slots") as Array<{ starts_at: string }>;
  let meetingId: string | null = null;
  if (slots.length) {
    const b = await must(svc.rpc("book_meeting", { _company_id: companyId, _customer_id: cust.id, _starts_at: slots[0].starts_at, _purpose: "Besigtigelse",
      _idempotency_key: `qa-book-${stamp}`, _attendee_email: email, _attendee_name: customerName, _booked_by: "customer" }), "book") as { booked: boolean; meeting_id: string };
    meetingId = b.booked ? b.meeting_id : null;
  }
  return { stamp, companyId, customerId: cust.id, customerName, journeyId: journey.id, fact, reject, approve, approveAction: gate.action_id, meetingId };
}

async function open(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("cookie-consent", JSON.stringify({ necessary: true, analytics: false, marketing: false, timestamp: new Date().toISOString() }));
      localStorage.setItem("guided_tour_completed", "true");
    } catch { /* ignore */ }
  });
  await page.goto(PAGE);
  await expectAppMounted(page);
  await expect(page.getByRole("tab", { name: /Needs you/ })).toBeVisible();
}

const card = (page: Page, title: string) => page.locator('[data-testid^="request-"]', { hasText: title });

test.describe("sales engine (tenant A)", () => {
  test.use({ storageState: "tests/e2e/.auth/tenantA.json" });

  test("Control Room: correct, reject and approve once, each saved once", async ({ page }) => {
    const errors = captureErrors(page);
    const s = await seed();
    await open(page);

    await card(page, s.fact).getByRole("button", { name: "Correct the AI" }).click();
    await card(page, s.fact).getByPlaceholder("Write the correct fact or answer").fill("5 års garanti på badeværelser");
    await card(page, s.fact).getByRole("button", { name: "Save correction" }).click();
    await expect(page.getByText("Correction saved.").first()).toBeVisible();
    await expect(card(page, s.fact)).toHaveCount(0);
    const fact = await must(svc.from("ai_company_memory").select("approval_status,source_type").eq("company_id", s.companyId).eq("memory_key", `qa.warranty.${s.stamp}`).single(), "fact");
    expect(fact).toEqual({ approval_status: "confirmed", source_type: "owner" });

    await card(page, s.reject).getByRole("button", { name: "Reject" }).click();
    await expect(card(page, s.reject)).toHaveCount(0);
    const rejected = await must(svc.from("control_room_requests").select("status").eq("company_id", s.companyId).eq("title", s.reject).single(), "rejected");
    expect(rejected.status).toBe("rejected");

    await card(page, s.approve).getByRole("button", { name: "Approve once" }).click();
    await expect(page.getByText("Approved: the AI continues.").first()).toBeVisible();
    await expect(card(page, s.approve)).toHaveCount(0);
    const action = await must(svc.from("autopilot_actions").select("status").eq("id", s.approveAction).single(), "action");
    expect(action.status).toBe("approved");

    // Decided requests stay visible as history after a reload.
    await page.reload();
    await expect(page.getByText(s.reject)).toBeVisible();
    expect([...errors.console, ...errors.page], JSON.stringify(errors)).toHaveLength(0);
  });

  test("customers and meetings: steps are visible, a meeting can be marked held", async ({ page }) => {
    const s = await seed();
    await open(page);
    await page.getByRole("tab", { name: "Customers" }).click();
    const row = page.getByRole("button", { name: new RegExp(s.customerName) });
    await expect(row).toBeVisible();
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    // The filter that matches the journey's real state shows the customer; the opposite one does not.
    const j = await must(svc.from("sales_journeys").select("blocked_reason,next_action").eq("id", s.journeyId).single(), "journey");
    const [match, other] = j.blocked_reason ? [/^Waiting/, /^In progress/] : [/^In progress/, /^Waiting/];
    await page.getByRole("button", { name: other }).click();
    await expect(page.getByRole("button", { name: new RegExp(s.customerName) })).toHaveCount(0);
    await page.getByRole("button", { name: match }).click();
    await expect(page.getByRole("button", { name: new RegExp(s.customerName) })).toBeVisible();

    test.skip(!s.meetingId, "no free slot in the seeded booking settings");
    await page.getByRole("tab", { name: "Meetings" }).click();
    const meeting = page.getByTestId(`meeting-${s.meetingId}`);
    await meeting.getByRole("button", { name: "Held" }).click();
    await expect(page.getByText("Marked as held.").first()).toBeVisible();
    const m = await must(svc.from("meetings").select("status").eq("id", s.meetingId!).single(), "meeting");
    expect(m.status).toBe("completed");
  });

  test("a found lead is approved for a goal, and is only contactable after a recorded consent", async ({ page }) => {
    const { ownerId, companyId } = await tenant("A");
    const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const name = `QA Fundet ${stamp}`;
    const lead = await must(svc.from("customers").insert({ company_id: companyId, created_by: ownerId, name, company_name: name, email: `fundet-${stamp}@qa.test`,
      record_type: "lead", status: "new", tags: ["lead-gen"] }).select("id").single(), "lead");
    const mission = await must(svc.from("growth_missions").insert({ company_id: companyId, title: `QA mål ${stamp}`, goal_type: "qualified_leads", target_value: 500,
      deadline: new Date(Date.now() + 7 * 86400_000).toISOString(), status: "active", created_by: ownerId }).select("id").single(), "mission");
    const stage = async () => (await must(svc.from("sales_journeys").select("stage,mission_id").eq("customer_id", lead.id).single(), "journey"));
    expect((await stage()).stage).toBe("discovered");

    await open(page);
    await page.getByRole("tab", { name: "Customers" }).click();
    await page.locator("#qualify-mission").click();
    await page.getByRole("option", { name: `QA mål ${stamp}` }).click();
    const row = page.locator("li", { hasText: name });
    await row.getByRole("button", { name: "Approve lead" }).click();
    await expect.poll(stage).toEqual({ stage: "qualified", mission_id: mission.id });
    expect(await must(svc.from("contact_bases").select("id").eq("customer_id", lead.id), "bases")).toHaveLength(0);

    await row.getByRole("button", { name: "Record consent" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Save consent" })).toBeDisabled();
    await dialog.locator("#consent-how").click();
    await page.getByRole("option", { name: "By phone" }).click();
    await dialog.locator("#consent-text").fill("Ville gerne have tilbud på mail");
    await dialog.getByRole("button", { name: "Save consent" }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await stage()).stage).toBe("contact_eligible");
    const m = await must(svc.from("growth_missions").select("progress_value").eq("id", mission.id).single(), "progress");
    expect(Number(m.progress_value)).toBe(1);
    await must(svc.from("growth_missions").delete().eq("id", mission.id), "cleanup");
  });

  test("settings: pause and resume, save follow-up and booking, payments say what is missing", async ({ page }) => {
    const { companyId } = await tenant("A");
    await open(page);
    await page.getByRole("tab", { name: "Settings" }).click();
    const sw = page.locator("#se-paused");
    const before = await sw.getAttribute("aria-checked");
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
    await expect.poll(async () => (await must(svc.from("sales_autopilot_settings").select("paused").eq("company_id", companyId).maybeSingle(), "auto"))?.paused ?? null)
      .toBe(before === "true");
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", before ?? "true");

    await page.locator("#se-fu").fill("4");
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect.poll(async () => (await must(svc.from("sales_autopilot_settings").select("follow_up_days").eq("company_id", companyId).maybeSingle(), "auto"))?.follow_up_days ?? null).toBe(4);

    await page.locator("#se-no").fill("12");
    await page.getByRole("button", { name: "Save", exact: true }).nth(1).click();
    await expect.poll(async () => (await must(svc.from("booking_settings").select("min_notice_hours").eq("company_id", companyId).maybeSingle(), "booking"))?.min_notice_hours ?? null).toBe(12);

    await expect(page.getByTestId("merchant-status")).toHaveText("Not connected");
    // The "Saved." messages slide over this button; a click during that moment lands on them.
    // A pointer resting on them pauses their timers, so move it away first.
    await page.mouse.move(0, 0);
    await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0, { timeout: 20_000 });
    await page.getByRole("button", { name: "Connect Stripe" }).click();
    await expect(page.getByText("Stripe is not set up on the platform yet.").first()).toBeVisible();
  });
});

test.describe("sales engine (tenant B)", () => {
  test.use({ storageState: "tests/e2e/.auth/tenantB.json" });
  test("another company sees none of tenant A's decisions or customers", async ({ page }) => {
    const s = await seed();
    await open(page);
    await expect(page.getByText(s.fact)).toHaveCount(0);
    await page.getByRole("tab", { name: "Customers" }).click();
    await expect(page.getByText(s.customerName)).toHaveCount(0);
  });
});
