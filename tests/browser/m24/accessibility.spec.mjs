import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { inspectPage, keyboardFindings, reflowFindings, summarise } from "./a11y-checks.mjs";
import { Actor, alpha, combined, control, DAY, fixture, LOCALES, nonce, orgUrl, translator, utc } from "./support.mjs";

// Automated part of M24-04: every signed-in role, module and main state in both languages. A finding is reported per
// state and fails the test at the end, so one defect never hides the next.
class Audit {
  constructor(page, locale, info) { Object.assign(this, { page, locale, info, states: {} }); }
  add(state, findings) { (this.states[state] ??= []).push(...findings); }
  async state(name) { this.add(name, await this.page.evaluate(inspectPage, this.locale)); }
  async layout(name) { this.add(name, await reflowFindings(this.page)); }
  async keyboard(name) { this.add(name, await keyboardFindings(this.page)); }
  finish() {
    const dir = process.env.HARBOROPS_M24_A11Y_DIR;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, this.info.title.replace(/[^A-Za-z]+/g, "-") + ".json"),
      JSON.stringify({ title: this.info.title, engine: this.info.project.name, states: this.states }, null, 2));
    for (const [state, findings] of Object.entries(this.states)) expect.soft(summarise(findings), state).toEqual([]);
  }
}
async function tabTo(page, locator) {
  await expect(locator).toBeVisible();
  for (let press = 0; press < 400; press++) {
    if (await locator.evaluate(el => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("The control was not reached with the Tab key");
}
const typeInto = async (page, locator, value) => { await tabTo(page, locator); await page.keyboard.type(value); };
const activate = async (page, locator, key = "Enter") => { await tabTo(page, locator); await page.keyboard.press(key); };
// Keyboard selection differs per platform, so the value is typed and the result is asserted.
async function chooseByKeyboard(page, select, label) {
  await tabTo(page, select);
  for (let step = 0; step < 60 && !(await select.evaluate(el => el.selectedOptions[0]?.textContent.trim())).startsWith(label); step++)
    await page.keyboard.press("ArrowDown");
  await expect(select.locator("option:checked")).toContainText(label);
}
const dashboardReady = async actor => {
  const dashboard = actor.region("Operational KPI dashboard");
  await expect(dashboard.getByText(actor.t("Period:"), { exact: false }).first()).toBeVisible({ timeout: 40_000 });
  return dashboard;
};

for (const [locale, language] of LOCALES) {
  test.describe(`accessibility in ${language}`, () => {
    test(`signed-out, failed sign-in and outage states (${language})`, async ({ browser }, info) => {
      const t = translator(locale), context = await browser.newContext({ locale: locale === "en" ? "en-US" : "tr-TR" });
      const page = await context.newPage(), audit = new Audit(page, locale, info);
      await page.goto("/");
      await expect(page.getByRole("button", { name: t("Sign in"), exact: true })).toBeVisible();
      await audit.state("signed out"); await audit.layout("signed out"); await audit.keyboard("signed out");
      // A keyboard user is told about a refused sign-in and can correct it without a pointer.
      await typeInto(page, page.getByLabel(t("Email"), { exact: true }), fixture.users.alphaAuditor.email);
      await typeInto(page, page.getByLabel(t("Password"), { exact: true }), "not-the-password-at-all");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("alert")).toBeVisible();
      await audit.state("refused sign-in");
      const password = page.getByLabel(t("Password"), { exact: true });
      await password.focus();
      await password.fill(fixture.password);
      await page.keyboard.press("Enter");
      await expect(page.getByText(t("Signed in as"))).toBeVisible();
      await audit.state("signed in without a selected organization");
      await page.route("**/api/v1/system/baseline", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
      await activate(page, page.getByRole("button", { name: t("Refresh status"), exact: true }));
      await expect(page.getByRole("alert")).toContainText("503");
      await audit.state("service unavailable");
      audit.finish();
      await context.close();
    });

    test(`Manager workspace (${language})`, async ({ browser }, info) => {
      const actor = await Actor.open(browser, "alphaManager", locale), { t } = actor;
      const page = await actor.workspace(), audit = new Audit(page, locale, info);
      const dashboard = await dashboardReady(actor);
      await expect(actor.region("In-app shipment notifications").getByRole("listitem").first()).toBeVisible();
      await audit.state("overview"); await audit.layout("overview");
      if (combined) await expect(page.getByRole("region", { name: t("Planned route map") })).toBeVisible();
      await dashboard.getByRole("button").filter({ has: page.getByText(t("Active shipments"), { exact: true }) }).click();
      await expect(actor.region("KPI report members").getByRole("table")).toBeVisible();
      await audit.state("KPI members"); await audit.layout("KPI members");
      await page.getByText(t("Advanced shipment search"), { exact: true }).click();
      await actor.shipments.getByRole("button", { name: t("Create shipment"), exact: true }).click();
      await page.getByRole("button", { name: t("Add port"), exact: true }).click();
      await page.getByRole("button", { name: t("Add voyage"), exact: true }).click();
      await audit.state("create forms and advanced search"); await audit.layout("create forms and advanced search");
      await page.getByRole("button", { name: t("Vessels"), exact: true }).click();
      await page.getByRole("button", { name: t("Containers"), exact: true }).click();
      await page.getByRole("button", { name: t("Add container"), exact: true }).click();
      await audit.state("vessels and container form");
      await page.getByRole("button", { name: t("Close detail"), exact: true }).click();
      await actor.openShipment("ALPHA-TRACKED");
      await expect(page.getByText(t("Resolved event timeline"))).toBeVisible();
      await expect(page.getByText("SIM-DATASET-OUT")).toBeVisible();
      await audit.state("shipment with assignments and timeline"); await audit.layout("shipment with assignments and timeline");
      await actor.openShipment("ALPHA-LATE");
      const exceptions = actor.region("Shipment exceptions");
      await exceptions.getByRole("button", { name: t("View history"), exact: true }).first().click();
      await expect(exceptions.getByRole("button", { name: t("Close"), exact: true })).toBeVisible();
      await audit.state("exception history"); await audit.layout("exception history");
      await page.getByLabel(t("Search shipments"), { exact: true }).fill("NOTHING-MATCHES-THIS");
      await expect(page.getByText(t("No shipments match this filter."))).toBeVisible();
      await audit.state("empty shipment list");
      await audit.keyboard("keyboard traversal with an open shipment");
      audit.finish();
      await actor.close();
    });

    test(`conflict and denied states (${language})`, async ({ browser }, info) => {
      const actor = await Actor.open(browser, "alphaAnalyst", locale), { t } = actor, ref = "A11Y-" + nonce();
      const id = await actor.createShipment(ref, Date.now() + DAY, Date.now() + 5 * DAY);
      const page = await actor.workspace(), audit = new Audit(page, locale, info);
      await dashboardReady(actor);
      await actor.openShipment(ref);
      await page.getByLabel(t("Shipment display name"), { exact: true }).fill("Edited here");
      await actor.patchShipment(id, { displayName: "Edited elsewhere" });
      await page.getByRole("button", { name: t("Save shipment changes"), exact: true }).click();
      await expect(page.getByRole("button", { name: t("Load current version"), exact: true })).toBeVisible();
      await audit.state("version conflict"); await audit.layout("version conflict");
      await page.route("**/api/v1/organizations/*/notifications?**", route => route.fulfill({ status: 403, contentType: "application/json",
        body: JSON.stringify({ code: "access_denied", message: "Access denied" }) }));
      await actor.region("In-app shipment notifications").getByRole("button", { name: t("Refresh notifications"), exact: true }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
      await audit.state("denied request");
      audit.finish();
      await actor.close();
    });

    for (const [user, role] of [["alphaAnalyst", "Analyst"], ["alphaAuditor", "Auditor"]])
      test(`${role} workspace (${language})`, async ({ browser }, info) => {
        const actor = await Actor.open(browser, user, locale), { t } = actor;
        const page = await actor.workspace(), audit = new Audit(page, locale, info);
        if (role === "Analyst") await dashboardReady(actor);
        else await expect(page.getByText(t("Dashboard access requires an active explicit read-only grant for an Auditor."))).toBeVisible();
        await expect(actor.shipments.getByRole("button", { name: t("View shipment"), exact: true }).first()).toBeVisible();
        await audit.state("overview"); await audit.layout("overview");
        await actor.openShipment("ALPHA-TRACKED");
        await expect(page.getByText("SIM-DATASET-OUT")).toBeVisible();
        await audit.state("shipment detail"); await audit.layout("shipment detail");
        await audit.keyboard("keyboard traversal");
        audit.finish();
        await actor.close();
      });

    test(`Support incident workspace (${language})`, async ({ browser }, info) => {
      const actor = await Actor.open(browser, "alphaSupport", locale), { t } = actor;
      const page = await actor.workspace(), audit = new Audit(page, locale, info);
      const form = page.getByTestId("incident-create"), title = "Accessibility check " + nonce();
      await audit.state("incident queue");
      // The whole report is made with the keyboard.
      await typeInto(page, form.getByLabel(t("Incident title")), title);
      await activate(page, form.getByRole("button", { name: t("Create incident"), exact: true }));
      await expect(page.getByTestId("incident-detail")).toContainText(title);
      await activate(page, page.getByTestId("move-Triage"));
      await expect(page.getByTestId("incident-state")).toContainText(t("Triage"));
      await audit.state("incident detail"); await audit.layout("incident detail"); await audit.keyboard("incident detail");
      audit.finish();
      await actor.close();
    });

    test(`Administrator workspace (${language})`, async ({ browser }, info) => {
      const actor = await Actor.open(browser, "alphaAdministrator", locale), { t } = actor;
      const page = await actor.workspace(), audit = new Audit(page, locale, info);
      await expect(page.getByLabel(t("Role for ") + "Alpha Manager (simulated)")).toBeVisible();
      await audit.state("memberships, grants and incidents"); await audit.layout("memberships, grants and incidents");
      await audit.keyboard("memberships, grants and incidents");
      audit.finish();
      await actor.close();
    });

    test(`shipment registration and exception review with the keyboard only (${language})`, async ({ browser }) => {
      const actor = await Actor.open(browser, "alphaManager", locale), { t } = actor, ref = "KEYS-" + nonce();
      const page = await actor.workspace();
      await dashboardReady(actor);
      await activate(page, actor.shipments.getByRole("button", { name: t("Create shipment"), exact: true }), "Space");
      const form = page.getByRole("button", { name: t("Save new shipment"), exact: true }).locator("xpath=ancestor::form[1]");
      await typeInto(page, form.getByLabel(t("Shipment reference code"), { exact: true }), ref);
      await chooseByKeyboard(page, form.getByLabel(t("Origin port"), { exact: true }), "ALPHA-ISTANBUL");
      await chooseByKeyboard(page, form.getByLabel(t("Destination port"), { exact: true }), "ALPHA-ROTTERDAM");
      await typeInto(page, form.getByLabel(t("Planned departure UTC (ISO 8601)"), { exact: true }), utc(Date.now() - 5 * DAY));
      await typeInto(page, form.getByLabel(t("Planned arrival UTC (ISO 8601)"), { exact: true }), utc(Date.now() - DAY));
      await activate(page, form.getByRole("button", { name: t("Save new shipment"), exact: true }));
      await expect(form).toHaveCount(0);
      const { id } = (await actor.ok("GET", `${orgUrl(alpha)}/shipments?q=${ref}`)).shipments[0];
      for (const workflowStatus of ["Booked", "InTransit"]) await actor.patchShipment(id, { workflowStatus });
      const search = page.getByLabel(t("Search shipments"), { exact: true });
      await typeInto(page, search, ref);
      const row = actor.shipments.getByRole("listitem").filter({ has: page.getByText(ref, { exact: true }) });
      await expect(row).toHaveCount(1);
      await activate(page, row.getByRole("button", { name: t("View shipment"), exact: true }));
      const panel = actor.region("Shipment exceptions");
      await activate(page, panel.getByRole("button", { name: t("Reevaluate rules"), exact: true }));
      await expect(panel.getByLabel(t("Disposition reason"), { exact: true })).toBeVisible();
      await typeInto(page, panel.getByLabel(t("Disposition reason"), { exact: true }), "Reviewed with the keyboard");
      await activate(page, panel.getByRole("button", { name: t("Acknowledge"), exact: true }));
      await expect(panel.getByRole("status")).toContainText(t("Exception disposition saved."));
      expect((await actor.exceptions(id))[0]).toMatchObject({ ruleCode: "ArrivalScheduleOverdue", state: "Acknowledged" });
      await actor.close();
    });

    test(`language change with the keyboard only (${language})`, async ({ browser }) => {
      const actor = await Actor.open(browser, "alphaAuditor", locale), page = await actor.workspace();
      const target = locale === "en" ? ["Türkçe", "tr-TR"] : ["English", "en"];
      const select = page.getByRole("banner").getByRole("combobox");
      await tabTo(page, select);
      await page.keyboard.press(locale === "en" ? "ArrowDown" : "ArrowUp");
      await expect(select).toHaveValue(target[1]);
      await expect(page.locator("html")).toHaveAttribute("lang", target[1]);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(translator(target[1])("Maritime operations overview"));
      await actor.close();
    });
  });
}
test.afterAll(async () => { await control("reset-reports"); });
