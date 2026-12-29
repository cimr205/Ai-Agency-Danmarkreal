import { chromium, type FullConfig, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { assertIsolatedTarget } from "./qa-target";

/**
 * Isolated release-candidate setup (QA_ISOLATED=1 only).
 *
 * Creates the two synthetic tenants the authenticated specs use, through the
 * same UI a new customer uses: sign up → onboarding wizard → access code
 * (redeemed by the real redeem-access-code edge function against a per-run
 * code hash). Refuses to run against anything but a local Supabase, so it can
 * never create accounts in production.
 */
const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? "";
const ACCESS_CODE = process.env.QA_ACCESS_CODE ?? "";

async function consent(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("cookie-consent", JSON.stringify({ necessary: true, analytics: false, marketing: false, timestamp: new Date().toISOString() }));
    } catch { /* ignore */ }
  });
}

async function createTenant(baseURL: string, key: string, company: string) {
  const email = `qa-${key.toLowerCase()}-${randomBytes(4).toString("hex")}@example.test`;
  const password = `Qa!${randomBytes(9).toString("base64url")}9a`;
  const browser = await chromium.launch({ channel: process.env.QA_CHANNEL || "chrome" });
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  await consent(page);
  try {
    await page.goto("/en/auth/signup");
    await page.getByPlaceholder("First name").fill("QA");
    await page.getByPlaceholder("Last name").fill(`Owner ${key}`);
    await page.getByPlaceholder("Email").fill(email);
    await page.getByPlaceholder("Password", { exact: true }).fill(password);
    await page.getByPlaceholder("Confirm password").fill(password);
    await page.getByRole("checkbox").check();
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL(/\/app\/onboarding/, { timeout: 30_000 });

    // The optional website analysis precedes the company form. Use the real
    // skip action: isolated QA must not call external AI or crawl a website.
    await page.getByRole("button", { name: "Skip this step", exact: true }).click();

    // Step 1 — company
    await page.locator("#full-name").fill(`QA Owner ${key}`);
    await page.locator("#company-name").fill(company);
    await page.getByLabel(/Your role at the company/).click();
    await page.getByRole("option", { name: "Owner", exact: true }).click();
    await page.getByRole("button", { name: "Next" }).click();
    // Step 2 — team size
    await page.locator("#team-size").fill("5");
    await page.getByRole("button", { name: "Next" }).click();
    // Step 3 — full suite + access code (no Stripe)
    await page.locator("#mode-full").click();
    await page.getByRole("button", { name: "Have an access code?" }).click();
    await page.locator("#access-code").fill(ACCESS_CODE);
    await page.getByRole("button", { name: "Create with code" }).click();
    // Wait for the real outcome, not just any /app URL (onboarding is one).
    await page.getByText("Code accepted – you now have full access").first().waitFor({ timeout: 30_000 });
    await page.waitForURL((u) => !/\/onboarding/.test(u.pathname), { timeout: 30_000 });
    await page.goto("/en/app/dashboard");
    await page.waitForTimeout(2500);
    if (/onboarding|subscription|auth\/login/.test(page.url())) {
      throw new Error(`tenant ${key} not usable after onboarding: ${page.url()}`);
    }
    await ctx.storageState({ path: `tests/e2e/.auth/tenant${key}.json` });
    return { key, email, password, company };
  } catch (e) {
    await page.screenshot({ path: `tests/e2e/.auth/setup-${key}-failure.png`, fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
}

export default async function globalSetup(config: FullConfig) {
  if (process.env.QA_ISOLATED !== "1") return;
  assertIsolatedTarget();
  if (!SUPABASE_URL) throw new Error("VITE_SUPABASE_URL is required for isolated setup");
  if (!ACCESS_CODE) throw new Error("QA_ACCESS_CODE is required for isolated setup");
  const baseURL = config.projects[0].use.baseURL as string;
  mkdirSync("tests/e2e/.auth", { recursive: true });
  const tenants = [
    await createTenant(baseURL, "A", "QA Tenant A ApS"),
    await createTenant(baseURL, "B", "QA Tenant B ApS"),
  ];
  // Synthetic, per-run credentials; gitignored and never uploaded.
  writeFileSync("tests/e2e/.auth/tenants.json", JSON.stringify(tenants, null, 2));
}
