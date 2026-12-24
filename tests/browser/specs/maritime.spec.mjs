import { expect, test } from "@playwright/test";

const enabled = process.env.HARBOROPS_M4_FIXTURES === "1" &&
  Boolean(process.env.HARBOROPS_TEST_USER_PASSWORD);
async function login(page, email) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(process.env.HARBOROPS_TEST_USER_PASSWORD);
  const response = page.waitForResponse(r =>
    r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/auth/login");
  await page.getByRole("button", { name: "Sign in" }).click();
  expect((await response).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Organization workspace" })).toBeVisible();
}
// The reference list sits above the maritime tabs. If it arrives while a tab is
// being clicked, the layout shifts and the click is lost, so wait for it first.
async function referencesListed(page) {
  await expect(page.getByRole("heading", { name: "Reference data", exact: true })
    .locator("xpath=ancestor::section[1]").locator("li").first()).toBeVisible();
}
test("M4 Manager container lifecycle retains synthetic identity", async ({ page }) => {
  test.skip(!enabled, "Disposable M4 fixtures required");
  test.setTimeout(120_000);
  await login(page, "m3-manager@example.test");
  await page.locator("#current-organization").selectOption({ label: "M3 North Terminal (Manager)" });
  await referencesListed(page);
  await page.getByRole("button", { name: "Containers", exact: true }).click();
  const code = Math.random().toString(36).slice(2,10).toUpperCase();
  await page.getByRole("button", { name: "Add container" }).click();
  const section = page.getByRole("heading", { name: "Voyages and containers" }).locator("xpath=ancestor::section[1]");
  await section.getByLabel("Reference code").fill("M4-" + code);
  await section.getByLabel("Identifier kind").selectOption("Synthetic");
  await section.getByLabel("Container identifier").fill("SYN-BOX-" + code);
  await section.getByLabel("Equipment type").selectOption("Reefer40");
  await section.getByLabel("Display name").fill("Synthetic M4 box");
  await section.getByRole("button", { name: "Create record" }).click();
  // The list is ordered by record id, so the new record is found by search, not by position.
  await section.getByLabel("Search containers").fill(code);
  await expect(section.getByText("SYN-BOX-" + code)).toBeVisible();
  await section.getByRole("button", { name: "View or edit" }).first().click();
  await section.getByLabel("Display name").fill("Updated synthetic box");
  await section.getByRole("button", { name: "Save changes" }).click();
  page.once("dialog", dialog => dialog.accept());
  await section.getByRole("button", { name: "Archive" }).first().click();
  await expect(section.getByText("SYN-BOX-" + code)).toHaveCount(0);
  await section.getByLabel("Record status").selectOption("Archived");
  await expect(section.getByText("SYN-BOX-" + code)).toBeVisible();
  await section.getByRole("button", { name: "Restore" }).first().click();
  await section.getByLabel("Record status").selectOption("Active");
  await expect(section.getByText("SYN-BOX-" + code)).toBeVisible();
});
test("M4 Analyst sees maritime records without mutation controls", async ({ page }) => {
  test.skip(!enabled, "Disposable M4 fixtures required");
  await login(page, "m3-analyst@example.test");
  await page.locator("#current-organization").selectOption({ label: "M3 North Terminal (Analyst)" });
  const section = page.getByRole("heading", { name: "Voyages and containers" }).locator("xpath=ancestor::section[1]");
  await expect(section.getByRole("button", { name: "Add voyage" })).toHaveCount(0);
  await referencesListed(page);
  await section.getByRole("button", { name: "Containers", exact: true }).click();
  await expect(section.getByRole("button", { name: "Add container" })).toHaveCount(0);
  const orgs = (await (await page.request.get("/api/v1/me/organizations")).json()).organizations;
  const org = orgs.find(x => x.slug === "m3-north");
  const list = await page.request.get("/api/v1/organizations/" + org.id + "/containers");
  expect(list.status()).toBe(200);
});
test("M4 tenant switch drops former tenant maritime content", async ({ page }) => {
  test.skip(!enabled, "Disposable M4 fixtures required");
  await login(page, "m3-manager@example.test");
  const select = page.locator("#current-organization");
  await select.selectOption({ label: "M3 North Terminal (Manager)" });
  const section = page.getByRole("heading", { name: "Voyages and containers" }).locator("xpath=ancestor::section[1]");
  await referencesListed(page);
  await section.getByRole("button", { name: "Containers", exact: true }).click();
  await expect(section).toBeVisible();
  await select.selectOption({ label: "M3 East Terminal (Manager)" });
  // The server-side switch is asynchronous; assert the former tenant only after it has applied.
  await expect(page.getByText("Slug: m3-east")).toBeVisible();
  const orgs = (await (await page.request.get("/api/v1/me/organizations")).json()).organizations;
  const north = orgs.find(o => o.slug === "m3-north");
  const east = orgs.find(o => o.slug === "m3-east");
  expect((await page.request.get("/api/v1/organizations/" + north.id + "/containers")).status()).toBe(404);
  expect((await page.request.get("/api/v1/organizations/" + east.id + "/containers")).status()).toBe(200);
});

test("M4 Manager voyage progress and archive restoration", async ({ page }) => {
  test.skip(!enabled, "Disposable M4 fixtures required");
  test.setTimeout(120_000);
  await login(page, "m3-manager@example.test");
  await page.locator("#current-organization").selectOption({ label: "M3 North Terminal (Manager)" });
  const section = page.getByRole("heading", { name: "Voyages and containers" }).locator("xpath=ancestor::section[1]");
  await section.getByRole("button", { name: "Voyages", exact: true }).click();
  await section.getByRole("button", { name: "Add voyage" }).click();
  const code = "M4V-" + Math.random().toString(36).slice(2, 10).toUpperCase();
  await section.getByLabel("Reference code").fill(code);
  const vessel = section.getByLabel("Vessel", { exact: true });
  const origin = section.getByLabel("Origin port", { exact: true });
  const dest = section.getByLabel("Destination port", { exact: true });
  await vessel.selectOption({ index: 1 });
  await origin.selectOption({ index: 1 });
  await dest.selectOption({ index: 2 });
  await section.getByRole("button", { name: "Create record" }).click();
  await section.getByLabel("Search voyages").fill(code);
  await expect(section.getByText(code)).toBeVisible();
  await section.getByRole("button", { name: "View or edit" }).first().click();
  await section.getByLabel("Voyage progress").selectOption("Underway");
  await section.getByLabel("Actual departure UTC (ISO 8601)").fill("2026-11-01T21:00:00Z");
  await section.getByRole("button", { name: "Save changes" }).click();
  await expect(section.getByText("Underway")).toBeVisible();
  await section.getByRole("button", { name: "View or edit" }).first().click();
  await section.getByLabel("Voyage progress").selectOption("Arrived");
  await section.getByLabel("Actual arrival UTC (ISO 8601)").fill("2026-11-02T03:00:00Z");
  await section.getByRole("button", { name: "Save changes" }).click();
  await expect(section.getByText("Arrived")).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await section.getByRole("button", { name: "Archive" }).first().click();
  await expect(section.getByText(code)).toHaveCount(0);
  await section.getByLabel("Record status").selectOption("Archived");
  await expect(section.getByText(code)).toBeVisible();
  await section.getByRole("button", { name: "Restore" }).first().click();
  await section.getByLabel("Record status").selectOption("Active");
  await expect(section.getByText(code)).toBeVisible();
});
