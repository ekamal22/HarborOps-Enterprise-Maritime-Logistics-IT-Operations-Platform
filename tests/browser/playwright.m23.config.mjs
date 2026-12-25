import { defineConfig, devices } from "@playwright/test";

// G23 interface states. Runs against a production build with stubbed API answers, so every state a
// real stack reaches only by failure can be shown on demand. It does not replace the specs that run
// against the real API.
const port = Number(process.env.HARBOROPS_M23_PORT || 4323);
export default defineConfig({
  testDir: "./m23",
  testMatch: /.*\.spec\.mjs/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: true,
  retries: 0,
  workers: Number(process.env.HARBOROPS_M23_WORKERS || 1),
  reporter: [["list"], ...(process.env.HARBOROPS_M23_JSON_REPORT
    ? [["json", { outputFile: process.env.HARBOROPS_M23_JSON_REPORT }]] : [])],
  outputDir: process.env.HARBOROPS_M23_ARTIFACTS || "test-results/m23",
  webServer: { command: "node m23/server.mjs", url: `http://127.0.0.1:${port}/`, reuseExistingServer: false },
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "off", screenshot: "only-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } }
  ]
});
