import { defineConfig, devices } from "@playwright/test";
import { assertIsolatedTarget } from "./tests/e2e/qa-target";

// Never point the suite at production (see tests/e2e/qa-target.ts).
assertIsolatedTarget();

/**
 * AI Agency Danmark — QA Autopilot (E2E).
 * Drives the REAL installed Google Chrome (channel: "chrome"), because
 * Playwright's bundled Chromium is unsupported on this macOS 13 host.
 * Three viewports: desktop 1440x900, tablet 768x1024, mobile 390x844.
 */
const BASE_URL = process.env.QA_BASE_URL || "http://localhost:8080";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  // No retries: a green retry hides an unexplained failure.
  retries: 0,
  globalSetup: "./tests/e2e/global-setup.ts",
  reporter: [
    ["list"],
    ["html", { outputFolder: "docs/qa/report", open: "never" }],
    ["json", { outputFile: "docs/qa/results.json" }],
  ],
  use: {
    baseURL: BASE_URL,
    channel: process.env.QA_CHANNEL || "chrome",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1440, height: 900 } } },
    { name: "tablet", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 768, height: 1024 } } },
    { name: "mobile", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    // The isolated release candidate is the production build, not the dev server.
    command: process.env.QA_ISOLATED === "1" ? "npx vite preview --port 8080 --strictPort" : "npm run dev",
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
