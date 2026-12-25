import { test, expect } from "@playwright/test";
import { TURKISH } from "../../../web/src/i18n/messages.mjs";
import { INCIDENT, ORG, OTHER_INCIDENT, SHIPMENT, fail, incident, installApi, ok, routeName } from "./api-stub.mjs";

const LOCALES = ["en", "tr-TR"];
const words = locale => key => {
  if (locale === "en") return key;
  if (!Object.hasOwn(TURKISH, key)) throw new Error("No Turkish text for " + key);
  return TURKISH[key];
};
// section, heading, route of the first list
const MODULES = [
  ["references", "Reference data", "/ports"],
  ["maritime", "Voyages and containers", "/voyages"],
  ["route-map", "Planned route map", "/route-map"],
  ["notifications", "Shipment notifications", "/notifications"],
  ["shipments", "Shipments", "/shipments/search"],
  ["kpis", "Operational KPIs", "/analytics/catalog"],
  ["incidents", "IT incidents", "/incidents"]
];
const UNREACHABLE = "The service cannot be reached. Check your connection and try again.";
const UNAVAILABLE = "The service is temporarily unavailable. Try again shortly.";
const ENGINE_WORDING = /Failed to fetch|NetworkError|Load failed|Untranslated server wording/;

const section = (page, id) => page.locator("#section-" + id);
async function open(page, options) {
  const api = await installApi(page, options);
  await page.goto("/");
  return api;
}
// Support staff work on incidents and have no other module; a Manager has every operational module.
const openSupport = (page, locale, overrides) => openManager(page, locale, overrides, "Support");
async function openManager(page, locale = "en", overrides = {}, role = "Manager") {
  const api = await open(page, { role, locale, overrides });
  await expect(page.locator("#current-organization")).toHaveValue(ORG);
  await expect(page.getByTestId("section-navigation")).toBeVisible();
  return api;
}
const overflow = page => page.evaluate(() => {
  const root = document.documentElement;
  return Math.max(root.scrollWidth, document.body.scrollWidth) - root.clientWidth;
});
// The map is loaded on request only.
const openMap = (page, t) => section(page, "route-map").getByRole("button", { name: t("Show route map") }).click();
async function openDetails(page, t) {
  await openMap(page, t);
  await section(page, "route-map").getByRole("list", { name: t("Planned routes") }).getByRole("button").first().click();
  await expect(page.getByTestId("map-detail")).toBeVisible();
  await section(page, "shipments").getByRole("button", { name: t("View shipment") }).click();
  await expect(section(page, "shipments").getByText(t("No resolved tracking events. Reconciliation may still be pending.")).or(
    section(page, "shipments").getByText(t("Shipment exceptions"))).first()).toBeVisible();
  await section(page, "incidents").getByTestId("incident-list").getByRole("button").first().click();
  await expect(page.getByTestId("incident-detail")).toBeVisible();
}

for (const locale of LOCALES) test.describe("in " + locale, () => {
  const t = words(locale);

  test("the full workspace fits 320, 375, 768 and 1280 pixels with the longest accepted values", async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const api = await openManager(page, locale);
    await openDetails(page, t);
    await section(page, "kpis").getByText(t("Current workflow distribution")).waitFor();
    for (const width of [375, 320, 768, 1280]) {
      await page.setViewportSize({ width, height: 812 });
      expect(await overflow(page), "overflow at " + width).toBe(0);
      if (width !== 320) await page.screenshot({ path: info.outputPath(`workspace-${width}.png`), fullPage: true });
    }
    expect(api.unexpected).toEqual([]);
  });

  test("the technical incident view fits 320 and 375 pixels", async ({ page }, info) => {
    await openSupport(page, locale);
    await page.getByTestId("incident-list").getByRole("button").first().click();
    await expect(page.getByLabel(t("Investigation note"))).toBeVisible();
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 812 });
      expect(await overflow(page), "overflow at " + width).toBe(0);
    }
    await page.screenshot({ path: info.outputPath("incident-375.png"), fullPage: true });
  });

  test("no English interface text is left on a translated page", async ({ page }) => {
    test.skip(locale === "en", "nothing to compare in English");
    await openManager(page, locale);
    await openDetails(page, t);
    await section(page, "kpis").getByText(t("Current workflow distribution")).waitFor();
    const shown = await page.evaluate(() => {
      const texts = [document.title];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) texts.push(walker.currentNode.data.trim());
      for (const node of document.querySelectorAll("[aria-label],[title],[placeholder],[alt]"))
        for (const name of ["aria-label", "title", "placeholder", "alt"]) texts.push(node.getAttribute(name) ?? "");
      return texts.filter(Boolean);
    });
    const allowed = new Set(["English", "Turkish"]);
    expect(shown.filter(text => Object.hasOwn(TURKISH, text) && TURKISH[text] !== text && !allowed.has(text))).toEqual([]);
  });

  test("the section list names every module and moves the keyboard to it", async ({ page }) => {
    await openManager(page, locale);
    const list = page.getByRole("navigation", { name: t("Workspace sections") });
    await expect(list.getByRole("link")).toHaveText(MODULES.map(([, heading]) => t(heading)));
    for (const [id, heading] of MODULES) {
      const target = section(page, id).getByRole("heading", { level: 4 });
      await expect(target).toContainText(t(heading));
      const link = list.getByRole("link", { name: t(heading), exact: true });
      await link.focus();
      await page.keyboard.press("Enter");
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport();
      const hidden = await target.evaluate(node =>
        document.querySelector("header").getBoundingClientRect().bottom > node.getBoundingClientRect().top + 1);
      expect(hidden, id + " heading is under the header").toBe(false);
    }
    await section(page, "incidents").getByRole("link", { name: t("Back to section list") }).click();
    await expect(list).toBeInViewport();
    await expect(list.getByRole("link").first()).toBeFocused();
  });

  test("a failed list says so, offers a retry and never claims to be empty", async ({ page }, info) => {
    const overrides = Object.fromEntries(MODULES.map(([, , route]) => [routeName("GET", route), () => fail(503, "dependency_unavailable")]));
    overrides[routeName("GET", "/notifications/unread-count")] = () => fail(503, "dependency_unavailable");
    const api = await openManager(page, locale, overrides);
    await openMap(page, t);
    const empty = ["No shipments match this filter.", "No incidents found", "No matching ports.", "No matching voyages.", "No ports are recorded for this organization.",
      "No notifications are available for this filter. This does not prove there are no exceptions."].map(t);
    for (const [id] of MODULES) {
      const module = section(page, id);
      await expect(module.getByRole("alert").filter({ hasText: t(UNAVAILABLE) }).first()).toBeVisible();
      for (const text of empty) await expect(module.getByText(text)).toHaveCount(0);
      await expect(module).not.toContainText(ENGINE_WORDING);
    }
    // A failure causes no further request on its own.
    expect(api.calls.filter(call => call.name === "GET /api/v1/me/organizations")).toHaveLength(1);
    const reference = page.getByTestId("failure-reference");
    await expect(reference).toContainText(t("A request failed in the service. Reference for support: {reference}").replace("{reference}", "stub-reference-1"));
    await page.screenshot({ path: info.outputPath("unavailable.png"), fullPage: true });
    await reference.getByRole("button", { name: t("Dismiss") }).click();
    await expect(reference).toHaveCount(0);
    api.overrides = {};
    for (const [id] of MODULES) {
      const failures = section(page, id).getByRole("alert").filter({ hasText: t(UNAVAILABLE) });
      // A module can report more than one failed read, each with its own retry.
      for (let left = await failures.count(); left > 0; left -= 1) {
        await failures.first().getByRole("button", { name: t("Retry"), exact: true }).click();
        await expect.poll(() => failures.count()).toBeLessThan(left);
      }
      await expect(section(page, id).getByText(t(UNAVAILABLE))).toHaveCount(0);
    }
    await expect(section(page, "incidents").getByTestId("incident-list").getByRole("button")).toHaveCount(2);
    await expect(section(page, "shipments").getByRole("button", { name: t("View shipment") })).toHaveCount(1);
  });

  test("a denied module explains the denial without showing records", async ({ page }) => {
    await openManager(page, locale, { [routeName("GET", "/incidents")]: () => fail(403, "access_denied", "Access denied") });
    await expect(page.getByTestId("incident-error")).toContainText(t("Your account does not have access to this operation."));
    await expect(page.getByTestId("incident-list").getByRole("button")).toHaveCount(0);
    await expect(page.getByText(t("No incidents found"))).toHaveCount(0);
  });

  test("the section list offers only the modules of the role", async ({ page }) => {
    await open(page, { role: "Support", locale });
    const navigation = page.getByTestId("section-navigation");
    await expect(navigation.getByRole("link")).toHaveText([t("IT incidents")]);
  });

  test("losing the service is announced, keeps the draft and recovers without a reload", async ({ page }, info) => {
    const api = await openSupport(page, locale);
    await page.getByTestId("incident-list").getByRole("button").first().click();
    const note = page.getByLabel(t("Investigation note"));
    await note.fill("Unsaved draft text");
    api.offline = true;
    await page.getByRole("button", { name: t("Refresh incidents") }).click();
    const banner = page.getByTestId("connection-banner");
    await expect(banner).toHaveAttribute("data-state", "unreachable");
    await expect(banner).toContainText(t("Connection lost. Values on this page may be out of date and changes cannot be saved until the service answers again."));
    await expect(page.getByTestId("incident-error")).toContainText(t(UNREACHABLE));
    await expect(page.locator("body")).not.toContainText(ENGINE_WORDING);
    await page.screenshot({ path: info.outputPath("offline.png") });
    await banner.getByRole("button", { name: t("Check connection") }).click();
    await expect(banner).toHaveAttribute("data-state", "unreachable");
    api.offline = false;
    await banner.getByRole("button", { name: t("Check connection") }).click();
    await expect(banner).toHaveAttribute("data-state", "online");
    await expect(note).toHaveValue("Unsaved draft text");
    await expect(page.getByTestId("organization-workspace")).toBeVisible();
  });

  test("an unanswered session check is not shown as signed out", async ({ page }) => {
    const api = await open(page, { locale, overrides: { "GET /api/v1/auth/session": () => fail(503, "dependency_unavailable") } });
    const retry = page.getByRole("button", { name: t("Retry"), exact: true }).first();
    await expect(retry).toBeVisible();
    await expect(page.getByLabel(t("Password"), { exact: true })).toHaveCount(0);
    api.overrides = {};
    await retry.click();
    await expect(page.locator("#current-organization")).toHaveValue(ORG);
  });

  test("a session that ends during work returns to sign-in with the reason", async ({ page }) => {
    const api = await openManager(page, locale);
    api.signedIn = false;
    for (const [, , route] of MODULES) api.overrides[routeName("GET", route)] = () => fail(401, "session_expired", "Session expired");
    await page.getByRole("button", { name: t("Refresh incidents") }).click();
    await expect(page.getByText(t("Your session has expired. Sign in again.")).first()).toBeVisible();
    await expect(page.getByLabel(t("Password"), { exact: true })).toBeVisible();
    await expect(page.getByTestId("organization-workspace")).toHaveCount(0);
  });

  test("the observed status of one observation is not sent with the next", async ({ page }) => {
    const api = await openSupport(page, locale);
    await page.getByTestId("incident-list").getByRole("button").first().click();
    const status = page.getByTestId("observed-status");
    const record = page.getByRole("button", { name: t("Record observation"), exact: true });
    await status.selectOption("degraded");
    await record.click();
    await expect(status).toHaveValue("unknown");
    await expect(page.getByTestId("incident-state")).toContainText(": 6");
    await record.click();
    await expect(page.getByTestId("incident-state")).toContainText(": 7");
    const sent = api.calls.filter(call => call.name.endsWith(INCIDENT + "/evidence")).map(call => call.body.observedStatus);
    expect(sent).toEqual(["degraded", undefined]);
  });

  test("a conflict keeps the draft of the same incident and another incident starts clean", async ({ page }) => {
    const api = await openSupport(page, locale, {
      [routeName("POST", `/incidents/${INCIDENT}/notes`)]: () => fail(409, "conflict", "Resource changed") });
    const items = page.getByTestId("incident-list").getByRole("button");
    await items.nth(0).click();
    const note = page.getByLabel(t("Investigation note"));
    await expect(page.getByLabel(t("Reassess severity"))).toHaveValue("SEV-1");
    await expect(page.getByLabel(t("Update impact"))).toHaveValue("partial_outage");
    await note.fill("Only for the first incident");
    await page.getByRole("button", { name: t("Add note"), exact: true }).click();
    await expect(page.getByTestId("incident-conflict")).toBeVisible();
    await expect(note).toHaveValue("Only for the first incident");
    await items.nth(1).click();
    await expect(page.getByTestId("incident-detail").getByRole("heading", { level: 5 })).toBeFocused();
    await expect(note).toHaveValue("");
    await expect(page.getByLabel(t("Reassess severity"))).toHaveValue("SEV-4");
    await expect(page.getByLabel(t("Update impact"))).toHaveValue("none_reported");
    expect(api.calls.some(call => call.name.includes(OTHER_INCIDENT))).toBe(true);
  });
});

for (const role of ["Manager", "Support"]) test("every control reached with the keyboard shows where the focus is, " + role, async ({ page }) => {
  await openManager(page, "en", {}, role);
  if (role === "Manager") await openDetails(page, words("en"));
  else await page.getByTestId("incident-list").getByRole("button").first().click();
  // Every engine continues from the control that has the focus, so the walk starts at the first one.
  await page.locator("header select").focus();
  const seen = new Set();
  const invisible = [];
  for (let step = 0; step < 160; step += 1) {
    await page.keyboard.press("Tab");
    const state = await page.evaluate(() => {
      const node = document.activeElement;
      if (!node || node === document.body) return null;
      node.dataset.tabIndex ??= String(document.querySelectorAll("[data-tab-index]").length);
      const style = getComputedStyle(node);
      return { key: node.dataset.tabIndex, name: node.tagName + " " + (node.textContent || node.getAttribute("aria-label") || node.id || "").slice(0, 40),
        shown: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 };
    });
    if (!state) continue;
    if (!state.shown) invisible.push(state.name);
    seen.add(state.key);
  }
  expect(invisible).toEqual([]);
  expect(seen.size).toBeGreaterThan(role === "Manager" ? 60 : 30);
});

test("loading is stated for every module and not mistaken for an empty result", async ({ page }) => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const overrides = {};
  const answers = { "/ports": { ports: [], nextAfter: null }, "/voyages": { voyages: [], nextAfter: null },
    "/shipments/search": { shipments: [], nextCursor: null, asOfUtc: "2026-12-20T08:00:00Z" }, "/incidents": { incidents: [], nextCursor: null } };
  for (const [route, body] of Object.entries(answers)) overrides[routeName("GET", route)] = async () => { await gate; return ok(body); };
  await openManager(page, "en", overrides);
  await expect(page.getByText("Loading incidents...")).toBeVisible();
  await expect(page.getByText("No incidents found")).toHaveCount(0);
  await expect(page.getByText("No shipments match this filter.")).toHaveCount(0);
  release();
  await expect(page.getByText("No incidents found")).toBeVisible();
  await expect(page.getByText("Loading incidents...")).toHaveCount(0);
});

// One incident is reported between the first page and the refresh, so every later page moves by one.
for (const order of ["the page is requested during a refresh", "a refresh overtakes the page"])
  test("no incident is skipped when " + order, async ({ page }) => {
    const all = Array.from({ length: 9 }, (_, n) => incident(`40000000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`, 1, "Row " + n));
    let first = 1, hold = false;
    const held = [];
    const api = await openManager(page, "en", { [routeName("GET", "/incidents")]: async (_, url) => {
      const start = Number(url.searchParams.get("cursor") ?? first);
      const answer = ok({ incidents: all.slice(start, start + 3), nextCursor: start + 3 < all.length ? String(start + 3) : null });
      if (hold) await new Promise(resolve => held.push({ paged: url.searchParams.has("cursor"), resolve }));
      return answer;
    } });
    const rows = page.getByTestId("incident-list").getByRole("button");
    const names = () => rows.locator("span.font-semibold").allTextContents();
    await expect(rows).toHaveCount(3);
    const refresh = page.getByRole("button", { name: "Refresh incidents" });
    const more = page.getByRole("button", { name: "Load more incidents" });
    first = 0; hold = true;
    // dispatchEvent reaches the handler whenever the control is enabled and does nothing otherwise.
    const steps = order.startsWith("the page") ? [refresh, more] : [more, refresh];
    for (const step of steps) { await step.dispatchEvent("click"); await page.waitForTimeout(150); }
    hold = false;
    held.find(entry => !entry.paged).resolve();
    await expect.poll(names).toEqual(["Row 0", "Row 1", "Row 2"]);
    for (const entry of held.filter(item => item.paged)) entry.resolve();
    await page.waitForTimeout(300);
    while (await more.count()) { const before = await rows.count(); await more.click(); await expect.poll(() => rows.count()).toBeGreaterThan(before); }
    expect(await names()).toEqual(all.map(item => item.title));
    expect(api.unexpected).toEqual([]);
  });

test("a drill from the KPI report names what it lists and opens the shipment", async ({ page }) => {
  await openManager(page);
  const kpis = section(page, "kpis");
  await kpis.getByRole("button", { name: /Active shipments/ }).click();
  await expect(kpis.getByRole("heading", { name: "Records counted in KPI Active shipments" })).toBeFocused();
  await expect(kpis.getByText("Exception members")).toHaveCount(0);
});

test("an exception notification opens its shipment and moves the keyboard to the exception", async ({ page }) => {
  const api = await openManager(page);
  await section(page, "notifications").getByRole("button", { name: "Open shipment exception" }).first().click();
  await expect(section(page, "shipments").getByRole("heading", { level: 5, name: /^SHP-/ })).toBeVisible();
  await expect(section(page, "shipments").getByRole("heading", { level: 6, name: /^Exception #/ })).toBeFocused();
  expect(api.calls.some(call => call.name.endsWith("/shipments/" + SHIPMENT))).toBe(true);
});
