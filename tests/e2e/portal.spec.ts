import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { qaSupabaseUrl } from "./qa-target";
import { captureErrors, expectAppMounted } from "./helpers";
import { LOCALE } from "./registry";

/**
 * The offer portal in a real browser, on every viewport: the owner approves the
 * hosted privacy text, publishes and lists an offer; a visitor finds it, reads
 * the privacy page and sends a request that reaches that company only.
 * Screenshots of each step are attached to the report.
 * api/portal-page.ts is a Vercel function and is not served here (unit tested).
 */
const URL = qaSupabaseUrl();
const SERVICE = process.env.QA_SERVICE_ROLE_KEY ?? "";
const svc = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const PUBLIC_ORIGIN = "https://www.aiagencydanmark.dk";

test.skip(!SERVICE, "needs QA_SERVICE_ROLE_KEY of the isolated Supabase");
test.setTimeout(150_000);

async function must<T>(p: PromiseLike<{ data: T; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  return data;
}

/** Tenant B: its data does not disturb the specs that count tenant A's. */
async function tenantCompany() {
  const tenants = JSON.parse(readFileSync("tests/e2e/.auth/tenants.json", "utf8")) as Array<{ key: string; email: string }>;
  const email = tenants.find((t) => t.key === "B")!.email;
  const users = await must(svc.auth.admin.listUsers({ perPage: 1000 }), "users");
  const user = users.users.find((u) => u.email === email)!;
  return (await must(svc.from("profiles").select("company_id").eq("user_id", user.id).single(), "profile")).company_id as string;
}

async function shot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`portal-${info.project.name}-${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await info.attach(name, { path, contentType: "image/png" });
}

async function visible(page: Page, info: TestInfo, name: string) {
  await expectAppMounted(page);
  await expect(page.locator(".animate-spin")).toHaveCount(0);
  await shot(page, info, name);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(1);
}

const switchOn = async (page: Page, selector: ReturnType<Page["locator"]>) => {
  if ((await selector.getAttribute("aria-checked")) !== "true") await selector.click();
  await expect(selector).toHaveAttribute("aria-checked", "true");
};

test("publish on the portal and receive a request from a visitor", async ({ browser, baseURL }, info) => {
  const companyId = await tenantCompany();
  const stamp = `${Date.now()}`;
  const offerName = `QA Vinduespudsning ${stamp}`;
  const offer = await must(svc.from("tenant_offers").insert({
    company_id: companyId, name: offerName, description: "Udvendig og indvendig pudsning af alle vinduer.", status: "approved",
    approved_at: new Date().toISOString(), unit_price: 40, price_unit: "vindue", currency: "DKK",
  }).select("id").single(), "offer");

  // New each run: an earlier viewport already left this tenant published.
  const description = `Vi pudser vinduer for private og erhverv i og omkring Roskilde. Nr. ${stamp}`;

  // The owner, in the settings page.
  const ownerContext = await browser.newContext({ storageState: "tests/e2e/.auth/tenantB.json", viewport: info.project.use.viewport });
  const owner = await ownerContext.newPage();
  const ownerErrors = captureErrors(owner);
  await owner.goto(`/${LOCALE}/app/settings/company`);
  await owner.locator("#portal-profile-display_name").fill("QA Vinduer og Ejendomsservice ApS");
  await owner.locator("#portal-profile-city").fill("Roskilde");
  await owner.locator("#portal-profile-category").fill("Rengøring");
  await owner.locator("#portal-profile-description").fill(description);
  await owner.locator("#portal-profile-contact_email").fill("kontakt@qa.test");
  await owner.locator("#portal-profile-cvr_number").fill("12345678");
  await owner.locator("#portal-profile-postal_address").fill("Algade 1, 4000 Roskilde");
  await owner.getByRole("checkbox").and(owner.locator("#portal-privacy-approved")).check();
  await switchOn(owner, owner.locator("#portal-profile-published"));
  await owner.locator("form:has(#portal-profile-display_name) button[type=submit]").click();
  await expect.poll(async () => (await svc.from("portal_profiles").select("published,description").eq("company_id", companyId).maybeSingle()).data).toEqual({ published: true, description });
  const listSwitch = owner.locator("div.p-3", { hasText: offerName }).getByRole("switch");
  await switchOn(owner, listSwitch);
  await expect.poll(async () => (await svc.from("tenant_offers").select("public_listed").eq("id", offer.id).single()).data?.public_listed).toBe(true);
  await owner.reload();
  await expect(owner.locator("#portal-share")).toHaveValue(/\/da\/tilbud\/qa-vinduer/);
  await owner.locator("#portal-share").scrollIntoViewIfNeeded();
  await shot(owner, info, "settings");

  // A visitor who is not signed in.
  const context = await browser.newContext({ viewport: info.project.use.viewport });
  await context.addInitScript(() => localStorage.setItem("cookie-consent", JSON.stringify({ necessary: true, analytics: false, marketing: false, timestamp: new Date().toISOString() })));
  // Intake accepts https origins only, and this release candidate runs on
  // http://localhost. Send the site's real origin instead of relaxing the rule.
  await context.route("**/functions/v1/inbound-form", async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: PUBLIC_ORIGIN } });
    await route.fulfill({ response, headers: { ...response.headers(), "access-control-allow-origin": new globalThis.URL(baseURL!).origin } });
  });
  const page = await context.newPage();
  const errors = captureErrors(page);

  await page.goto("/da/tilbud?utm_source=facebook");
  await page.getByText(offerName).waitFor();
  await visible(page, info, "list");
  await page.getByText(offerName).click();
  // The list still shows the offer's name, so wait for the offer page itself. Exact name:
  // other viewports' runs leave offers from the same company in the list.
  await page.waitForURL(/\/tilbud\/[^/?]+\/[0-9a-f-]{36}/);
  await page.getByRole("link", { name: "QA Vinduer og Ejendomsservice ApS", exact: true }).click();
  await page.getByRole("heading", { level: 1, name: "QA Vinduer og Ejendomsservice ApS" }).waitFor();
  await visible(page, info, "company");
  await page.getByText(offerName).click();
  await page.locator("#portal-quantity").waitFor();
  const offerUrl = page.url();

  const privacyHref = await page.locator("form a[target=_blank]").getAttribute("href");
  await page.goto(privacyHref!);
  await expect(page.getByText("CVR 12345678", { exact: false })).toBeVisible();
  await visible(page, info, "privacy");

  await page.goto(offerUrl);
  await page.locator("#portal-quantity").fill("10");
  await page.locator("#portal-name").fill("QA Besøgende");
  await page.locator("#portal-email").fill(`portal-${stamp}@qa.test`);
  await page.locator("#portal-phone").fill("12345678");
  await page.locator("#portal-message").fill("Hvornår kan I komme?");
  await page.locator("form [role=checkbox]").click();
  await visible(page, info, "offer-form");
  // The spam filter silently drops anything sent faster than a person can type.
  await page.waitForTimeout(2000);
  await page.locator("form button[type=submit]").click();
  await expect(page.getByRole("status")).toContainText("QA Vinduer");
  await visible(page, info, "sent");

  // Across all companies: exactly one received it, the one asked.
  const received = await must(svc.from("customers").select("id,company_id").eq("email", `portal-${stamp}@qa.test`), "customers");
  expect(received.map((c) => c.company_id)).toEqual([companyId]);
  const customer = received[0];
  const journey = await must(svc.from("sales_journeys").select("offer_id").eq("customer_id", customer.id).single(), "journey");
  expect(journey.offer_id).toBe(offer.id);
  const receipt = await must(svc.from("inbound_submissions").select("fields,status").eq("customer_id", customer.id).single(), "receipt");
  expect(receipt.status).toBe("accepted");
  expect((receipt.fields as { portal: { total: number } }).portal.total).toBe(500);

  expect([...ownerErrors.page, ...errors.page, ...errors.console]).toEqual([]);
  await context.close();
  await ownerContext.close();
});
