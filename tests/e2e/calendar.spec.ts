import { qaSupabaseUrl } from "./qa-target";
import { test, expect, type Page } from "@playwright/test";
import { LOCALE } from "./registry";
import { expectAppMounted } from "./helpers";

/**
 * Work & Calendar. A calendar event can be created and persists, and a
 * scheduled task (a task with a due date — the Customer→Task→Calendar link)
 * surfaces on the calendar. Tenant A; synthetic data.
 */
const SUPABASE_URL = qaSupabaseUrl();
test.use({ storageState: "tests/e2e/.auth/tenantA.json" });
test.setTimeout(90_000);

const ref = { value: "" };
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem("cookie-consent", JSON.stringify({ necessary: true })); localStorage.setItem("guided_tour_completed", "true"); } catch { /* ignore */ } });
  page.on("request", (r) => { if (!ref.value && r.url().startsWith(SUPABASE_URL)) { const k = r.headers()["apikey"]; if (k) ref.value = k; } });
});
async function tok(page: Page) { return page.evaluate(() => { const k = Object.keys(localStorage).find(x => /sb-.*-auth-token/.test(x)); const v = JSON.parse(localStorage.getItem(k!)!); return v.access_token || v?.currentSession?.access_token; }); }

test("create a calendar event; it persists after refresh", async ({ page }) => {
  const stamp = Date.now();
  const title = `QA Meeting ${stamp}`;
  await page.goto(`/${LOCALE}/app/work/calendar`, { waitUntil: "domcontentloaded" });
  await expectAppMounted(page);
  await page.getByRole("button", { name: /new event|ny begivenhed/i }).first().click();
  // New events are drafted in a popover anchored to the next free hour;
  // the title is saved when the popover closes.
  const titleField = page.getByLabel("Event title");
  await expect(titleField).toBeVisible({ timeout: 10_000 });
  await titleField.fill(title);
  // The card shows while the insert is still in flight; wait for the row to
  // be stored before reloading, or the reload aborts the save (QA 00488b0).
  const saved = page.waitForResponse((r) => r.url().includes("/rest/v1/calendar_events") && r.request().method() === "POST", { timeout: 15_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect(titleField).toBeHidden({ timeout: 10_000 });
  expect((await saved).ok(), "calendar event insert").toBeTruthy();

  await expect(page.getByText(title).first()).toBeVisible({ timeout: 10_000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectAppMounted(page);
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 10_000 });
});

// The week is wider than a phone or tablet, so whether today's column is on
// screen depends on the weekday the suite runs. Pin both ends of the week.
for (const [name, date] of [["Monday", "2026-12-14T10:15:00"], ["Sunday", "2026-12-20T21:15:00"]] as const) {
  test(`new event opens on screen on a ${name}`, async ({ page }) => {
    // Past dates only: a future one would make the stored session look expired
    // and refresh (rotate) the token that the other specs share.
    await page.addInitScript((iso) => {
      const Real = Date;
      const shift = new Real(iso).getTime() - Real.now();
      window.Date = class extends Real {
        constructor(...args: unknown[]) { if (args.length) super(...(args as [number])); else super(Real.now() + shift); }
      } as DateConstructor;
    }, date);
    await page.goto(`/${LOCALE}/app/work/calendar`, { waitUntil: "domcontentloaded" });
    await expectAppMounted(page);
    const newEvent = page.getByRole("button", { name: /new event|ny begivenhed/i }).first();
    await expect(newEvent).toBeInViewport({ ratio: 1 });
    await newEvent.click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
    const draftDay = page.locator(`[data-day="${new Date(date).toDateString()}"]`);
    await expect(draftDay.locator('[data-event-id="draft"]')).toBeInViewport({ ratio: 0.9 });
    // An untitled draft is dropped, so nothing is stored.
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page.getByLabel("Event title")).toBeHidden();
  });
}

test("a scheduled task appears on the calendar (Customer→Task→Calendar)", async ({ page }) => {
  const stamp = Date.now();
  const taskTitle = `QA CalTask ${stamp}`;
  // Today: the calendar opens on today's week.
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  await page.goto(`/${LOCALE}/app/work/calendar`, { waitUntil: "domcontentloaded" });
  await expectAppMounted(page);
  const prof = (await (await page.request.get(`${SUPABASE_URL}/rest/v1/profiles?select=user_id,company_id`, { headers: { apikey: ref.value, Authorization: `Bearer ${await tok(page)}` } })).json())[0];
  const ins = await page.request.post(`${SUPABASE_URL}/rest/v1/tasks`, {
    headers: { apikey: ref.value, Authorization: `Bearer ${await tok(page)}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: { company_id: prof.company_id, created_by: prof.user_id, title: taskTitle, status: "pending", priority: "high", due_date: today },
  });
  expect(ins.ok(), `task insert -> ${ins.status()}`).toBeTruthy();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expectAppMounted(page);
  // The week lane shows three date-only items per day plus a "+N" link, so
  // with earlier tasks due today this one may sit behind the link. The day
  // view lists them all (QA RC-024: the lane used to drop them silently).
  await page.getByRole("tab", { name: /^(Day|Dag)$/ }).click();
  await expect(page.getByText(new RegExp(taskTitle)).first()).toBeVisible({ timeout: 10_000 });
});
