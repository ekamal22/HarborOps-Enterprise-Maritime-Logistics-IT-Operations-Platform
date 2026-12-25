import { defineConfig, devices } from "@playwright/test";

// M24 demonstration scenarios and signed-in accessibility. Runs only against the disposable ho-m24 stack; the base
// URL, private fixture and control folder come from scripts/m24/run-local.sh. There are no skips and no retries.
export default defineConfig({
  testDir: "./m24",
  testMatch: /.*\.spec\.mjs/,
  globalSetup: "./m24/global-setup.mjs",
  timeout: 240_000,
  expect: { timeout: 20_000 },
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [
    ["list"],
    ...(process.env.HARBOROPS_M24_JSON_REPORT ? [["json", { outputFile: process.env.HARBOROPS_M24_JSON_REPORT }]] : [])
  ],
  outputDir: process.env.HARBOROPS_M24_ARTIFACTS || "test-results/m24",
  use: { baseURL: process.env.HARBOROPS_BROWSER_BASE_URL, screenshot: "only-on-failure", trace: "off" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } }
  ]
});
