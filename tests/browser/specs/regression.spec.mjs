import { test, expect } from "@playwright/test";

test("rapid refresh ends with current data and no unrelated network failures", async ({ page }) => {
  const external = [];
  const consoleErrors = [];
  const unexpectedFailures = [];
  const expectedAnonymousSessionResponses = [];

  page.on("request", request => {
    const hostname = new URL(request.url()).hostname;
    if (!["localhost", "127.0.0.1"].includes(hostname)) external.push(request.url());
  });
  page.on("response", response => {
    if (new URL(response.url()).pathname === "/api/v1/auth/session" && response.status() === 401)
      expectedAnonymousSessionResponses.push(response.url());
  });
  page.on("console", message => {
    if (message.type() !== "error") return;
    const expectedAnonymousResponse = message.text().includes("401 (Unauthorized)") &&
      (new URL(message.location().url || "http://localhost/").pathname === "/api/v1/auth/session" ||
       expectedAnonymousSessionResponses.length > 0);
    if (!expectedAnonymousResponse) consoleErrors.push(message.text());
  });
  page.on("requestfailed", request => {
    const failure = request.failure()?.errorText ?? "";
    if (!/abort|cancel/i.test(failure)) unexpectedFailures.push(failure);
  });

  const shell = await page.goto("/");
  await expect(page.getByText("Synthetic demonstration")).toBeVisible();
  const button = page.getByText("Refresh status");
  for (let i = 0; i < 15; i++) await button.click();
  await expect(page.getByText("Synthetic demonstration")).toBeVisible();
  expect(external).toEqual([]);
  // WebKit reports a refused stylesheet for any native <select> under this policy,
  // including the language switcher. The only console errors tolerated here are
  // exactly those a bare <select> raises under the served policy in this engine.
  expect(await page.locator("style, [style]").count()).toBe(0);
  const policy = shell.headers()["content-security-policy"];
  expect(policy).toContain("style-src 'self'");
  const control = await page.context().newPage();
  const controlErrors = [];
  control.on("console", message => {
    if (message.type() === "error") controlErrors.push(message.text());
  });
  await control.route("**/csp-select-control", route => route.fulfill({
    status: 200, contentType: "text/html", headers: { "content-security-policy": policy },
    body: "<!doctype html><title>control</title><select><option>a</option></select>"
  }));
  await control.goto("/csp-select-control");
  await control.waitForTimeout(300);
  await control.close();
  expect(controlErrors.filter(text => !text.startsWith("Refused to apply a stylesheet"))).toEqual([]);
  expect(consoleErrors).toEqual(controlErrors);
  expect(unexpectedFailures).toEqual([]);
});
