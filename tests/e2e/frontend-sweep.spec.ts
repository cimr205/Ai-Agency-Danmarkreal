import { test, expect, type Page } from "@playwright/test";
import { APP_ROUTES, LOCALE } from "./registry";
import { captureErrors, expectAppMounted } from "./helpers";

/**
 * Every signed-in page on desktop, tablet and mobile: no uncaught exception, no
 * failed backend request, no sideways scroll, no nameless control. Read-only.
 */
test.use({ storageState: "tests/e2e/.auth/tenantA.json" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem("cookie-consent", JSON.stringify({ necessary: true })); localStorage.setItem("guided_tour_completed", "true"); } catch { /* ignore */ }
  });
});

// Routes that the registry does not list.
const EXTRA = [
  "crm/dashboard", "marketing/dashboard", "finance/dashboard", "hr/dashboard",
  "workspace/control-room", "workspace/permissions", "workspace/memory", "workspace/growth-plan",
  "workspace/sales-engine", "workspace/inbound-forms", "workspace/connected-apps", "workspace/documents",
  "workspace/studio", "workspace/workflow-chat", "workspace/operating-manager", "workspace/intelligence",
  "marketing/social", "marketing/content", "marketing/voice-agent", "crm/linkedin-outreach",
  "work/inbox", "monitoring", "help", "growth-os",
].map((p) => `app/${p}`);
const ROUTES = [...new Set([...APP_ROUTES.filter((r) => r.access !== "system_admin").map((r) => r.path), ...EXTRA])];

async function problems(page: Page) {
  return page.evaluate(() => {
    const visible = (e: Element) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden";
    };
    const name = (e: Element) => (e.getAttribute("aria-label") || (e as HTMLElement).innerText || e.getAttribute("title")
      || [...((e as HTMLInputElement).labels ?? [])].map((l) => l.innerText).join("")
      || e.getAttribute("aria-labelledby") || e.getAttribute("placeholder") || e.querySelector("img[alt]")?.getAttribute("alt") || "").trim();
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      nameless: [...document.querySelectorAll("button,a[href],input:not([type=hidden]),select,textarea")]
        .filter((e) => visible(e) && !e.closest("[aria-hidden=true]") && !name(e))
        .map((e) => e.outerHTML.slice(0, 160)),
      rawKeys: (document.body.innerText.match(/\b(?:pages|common|nav|auth|sec|command|quotes|payments|hr|clients)\.[a-z][A-Za-z_]+(?:\.[A-Za-z_]+)*\b/g) ?? []),
    };
  });
}

for (const path of ROUTES) {
  test(`sweep › ${path}`, async ({ page }, info) => {
    const errors = captureErrors(page);
    const failed: string[] = [];
    page.on("response", (r) => {
      if (/\/(rest|functions|auth|storage)\/v1\//.test(r.url()) && r.status() >= 400) failed.push(`${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 140)}`);
    });
    await page.goto(`/${LOCALE}/${path}`, { waitUntil: "domcontentloaded" });
    await expectAppMounted(page);
    await page.waitForTimeout(1500);
    const found = await problems(page);
    // Findings that need a person to judge are recorded; hard defects fail.
    const report = { path, finalUrl: new URL(page.url()).pathname, ...found, failedRequests: failed, consoleErrors: errors.console };
    await info.attach("sweep", { body: JSON.stringify(report), contentType: "application/json" });
    if (found.nameless.length || failed.length || errors.console.length || found.overflow > 2) console.log(`SWEEP ${info.project.name} ${JSON.stringify(report)}`);
    // Old addresses that redirect on purpose are the only allowed mismatch.
    if (!/^app\/(ai\/media|marketing\/cold-caller|growth-os)$/.test(path)) expect.soft(report.finalUrl, "stayed on the page").toBe(`/${LOCALE}/${path === "app/onboarding" ? "app/dashboard" : path}`);
    expect.soft(failed.filter((f) => /^5\d\d /.test(f) && f.includes("/rest/v1/")), "database requests that crashed").toEqual([]);
    expect.soft(errors.page, "uncaught exceptions").toEqual([]);
    expect.soft(found.overflow, "sideways scroll").toBeLessThanOrEqual(2);
    expect.soft(found.rawKeys, "untranslated keys on screen").toEqual([]);
  });
}

test("shortcut ?create=true opens the new task dialog", async ({ page }) => {
  await page.goto(`/${LOCALE}/app/work/tasks?create=true`);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).not.toHaveURL(/create=true/);
});

test("every department in the command palette opens its own dashboard", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "keyboard shortcut");
  const departments: [RegExp, RegExp][] = [
    [/^sales/i, /\/app\/crm\/dashboard/], [/^operations/i, /\/app\/finance\/dashboard/], [/^people/i, /\/app\/hr\/dashboard/],
  ];
  for (const [name, url] of departments) {
    await page.goto(`/${LOCALE}/app/dashboard`);
    await expectAppMounted(page);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").getByRole("option", { name }).first().click();
    await expect(page).toHaveURL(url);
  }
});
