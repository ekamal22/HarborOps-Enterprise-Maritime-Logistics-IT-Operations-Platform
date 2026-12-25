import fs from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import { TURKISH } from "../../../web/src/i18n/messages.mjs";
import { buildPlan, submit } from "../../../scripts/m24/lib/simulator.mjs";
import { kpiValues } from "../../../scripts/m24/lib/state.mjs";

export const fixture = JSON.parse(fs.readFileSync(process.env.HARBOROPS_M24_FIXTURE, "utf8"));
export const LOCALES = [["en", "English"], ["tr-TR", "Turkish"]];
export const alpha = fixture.organizations.alpha, beta = fixture.organizations.beta;
export const baseUrl = process.env.HARBOROPS_BROWSER_BASE_URL;
// True only when the runner is told that the combined branch is under test; see scripts/m24/run-local.sh.
export const combined = process.env.HARBOROPS_M24_COMBINED === "1";
export const orgUrl = org => "/api/v1/organizations/" + org;

// A missing translation must fail the test instead of quietly matching English.
export const translator = locale => (key, values = {}) => {
  const value = locale === "en" ? key : TURKISH[key];
  if (value === undefined) throw new Error("No Turkish text for: " + key);
  return value.replace(/\{(\w+)\}/g, (_, name) => values[name]);
};
export const nonce = () => Math.random().toString(36).slice(2, 8).toUpperCase();
export const utc = value => new Date(value).toISOString().replace(/\.\d{3}Z$/, "Z");
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

export async function control(command, argument) {
  const dir = process.env.HARBOROPS_M24_CONTROL_DIR, id = nonce().toLowerCase() + "-" + Date.now();
  fs.writeFileSync(path.join(dir, `request-${id}.json.part`), JSON.stringify({ command, argument }));
  fs.renameSync(path.join(dir, `request-${id}.json.part`), path.join(dir, `request-${id}.json`));
  const reply = path.join(dir, `reply-${id}.json`);
  for (let attempt = 0; attempt < 300; attempt++) {
    if (fs.existsSync(reply)) {
      const result = JSON.parse(fs.readFileSync(reply, "utf8"));
      fs.unlinkSync(reply);
      if (!result.ok) throw new Error(`${command}: ${result.error}`);
      return result;
    }
    await sleep(200);
  }
  throw new Error(command + ": the host control process did not answer");
}

export class Actor {
  static async open(browser, user, locale = "en") {
    const context = await browser.newContext({ storageState: path.join(process.env.HARBOROPS_M24_STATE_DIR, user + ".json"),
      locale: locale === "en" ? "en-US" : "tr-TR" });
    await context.addInitScript(value => {
      try { if (!localStorage.getItem("harborops.language")) localStorage.setItem("harborops.language", value); } catch { /* unavailable */ }
    }, locale);
    return new Actor(context, user, locale);
  }
  constructor(context, user, locale) {
    Object.assign(this, { context, user, locale, t: translator(locale), org: fixture.organizations[fixture.users[user].organization] });
  }
  close() { return this.context.close(); }

  // Returns the raw response. Product rate limits are real, so a 429 waits for the next one minute window.
  async call(method, url, data, headers = {}) {
    for (let attempt = 0; ; attempt++) {
      const sent = { Origin: new URL(baseUrl).origin, ...headers };
      if (method !== "GET") sent["X-HarborOps-CSRF"] = (await (await this.context.request.get("/api/v1/auth/csrf")).json()).token;
      const response = await this.context.request.fetch(url, { method, headers: sent, ...(data === undefined ? {} : { data }) });
      if (response.status() !== 429 || attempt === 2) return response;
      await sleep(31_000);
    }
  }
  async ok(method, url, data, headers) {
    const response = await this.call(method, url, data, headers);
    if (!response.ok()) throw new Error(`${method} ${url}: HTTP ${response.status()} ${(await response.text()).slice(0, 200)}`);
    return response.json().catch(() => null);
  }
  shipmentUrl(id) { return `${orgUrl(this.org)}/shipments/${id}`; }

  async workspace() {
    await control("reset-reports");
    this.page = await this.context.newPage();
    await this.page.goto("/");
    await expect(this.page.locator("#current-organization")).toHaveValue(this.org, { timeout: 40_000 });
    return this.page;
  }
  get shipments() {
    return this.page.getByLabel(this.t("Search shipments"), { exact: true }).locator("xpath=ancestor::section[1]");
  }
  region(name) { return this.page.getByRole("region", { name: this.t(name), exact: true }); }

  async openShipment(reference) {
    const search = this.page.getByLabel(this.t("Search shipments"), { exact: true });
    await search.fill(reference);
    const row = this.shipments.getByRole("listitem").filter({ has: this.page.getByText(reference, { exact: true }) });
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: this.t("View shipment"), exact: true }).click();
    await expect(this.page.getByLabel(this.t("Shipment reference code"), { exact: true })).toHaveValue(reference);
    return row;
  }
  // Saves one workflow step through the form, then opens the shipment again.
  async moveTo(reference, status) {
    await this.page.getByLabel(this.t("Shipment workflow"), { exact: true }).selectOption(status);
    await this.page.getByRole("button", { name: this.t("Save shipment changes"), exact: true }).click();
    await expect(this.page.getByLabel(this.t("Shipment workflow"), { exact: true })).toHaveCount(0);
    const row = await this.openShipment(reference);
    await expect(row).toContainText(this.t(status));
  }

  async createContainer(code) {
    const identifier = "SYN-BOX-" + code.replaceAll("-", "").slice(-12);
    const { id } = await this.ok("POST", orgUrl(this.org) + "/containers",
      { referenceCode: code, identifierKind: "Synthetic", containerIdentifier: identifier, equipmentType: "Dry20" });
    return { id, identifier };
  }
  async createShipment(reference, departure, arrival, transitions = []) {
    const { id } = await this.ok("POST", orgUrl(this.org) + "/shipments", { referenceCode: reference, displayName: "Demonstration " + reference,
      originPortId: fixture.ids["ALPHA-ISTANBUL"], destinationPortId: fixture.ids["ALPHA-ROTTERDAM"],
      plannedDepartureAtUtc: utc(departure), plannedArrivalAtUtc: utc(arrival) });
    for (const workflowStatus of transitions) await this.patchShipment(id, { workflowStatus });
    return id;
  }
  async patchShipment(id, change) {
    const { version } = await this.ok("GET", this.shipmentUrl(id));
    return this.ok("PATCH", this.shipmentUrl(id), { ...change, expectedVersion: version });
  }
  async events(id) { return (await this.ok("GET", this.shipmentUrl(id) + "/events")).items; }
  projection(id) { return this.ok("GET", this.shipmentUrl(id) + "/tracking-projection"); }
  async exceptions(id) { return (await this.ok("GET", this.shipmentUrl(id) + "/exceptions")).items; }
  work(receiptId) { return this.ok("GET", `${orgUrl(this.org)}/tracking-work/${receiptId}`); }
  async waitForWork(receiptId, state) {
    await expect.poll(async () => (await this.work(receiptId)).state, { timeout: 90_000, intervals: [1_000] }).toBe(state);
  }
  async kpis(window) {
    await control("reset-reports");
    const report = await this.ok("GET", `${orgUrl(this.org)}/analytics/overview?fromUtc=${window.fromUtc}&beforeUtc=${window.beforeUtc}&bucket=day`);
    await control("reset-reports");
    return kpiValues(report.counts);
  }
  // Reads the figures a person sees after applying the same window.
  async applyKpiWindow(window) {
    const dashboard = this.region("Operational KPI dashboard");
    await expect(dashboard.getByText(this.t("Period:"), { exact: false }).first()).toBeVisible({ timeout: 40_000 });
    await dashboard.getByLabel(this.t("From (UTC, inclusive)")).fill(window.fromUtc.slice(0, 10));
    await dashboard.getByLabel(this.t("Before (UTC, exclusive)")).fill(window.beforeUtc.slice(0, 10));
    await control("reset-reports");
    await dashboard.getByRole("button", { name: this.t("Apply filters"), exact: true }).click();
  }
  async refreshKpis() {
    await control("reset-reports");
    await this.region("Operational KPI dashboard").getByRole("button", { name: this.t("Refresh report"), exact: true }).click();
  }
  async expectKpi(label, value) {
    const tile = this.region("Operational KPI dashboard").getByRole("button")
      .filter({ has: this.page.getByText(this.t(label), { exact: true }) });
    await expect(tile.locator("span").nth(1)).toHaveText(String(value));
  }
}

export const simulate = ({ scenario, seed, startUtc, equipment, transport, source = "alphaSimulator" }) =>
  submit({ baseUrl, bearer: fixture.sources[source].bearer, events: buildPlan({ scenario, seed, startUtc, equipment, transport }) });

export function todayWindow() {
  const day = Math.floor(Date.now() / DAY) * DAY;
  return { fromUtc: utc(day), beforeUtc: utc(day + 2 * DAY) };
}
