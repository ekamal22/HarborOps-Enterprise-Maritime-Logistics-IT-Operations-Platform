import { expect, test } from "@playwright/test";
import { TURKISH } from "../../../web/src/i18n/messages.mjs";

const password = process.env.HARBOROPS_TEST_USER_PASSWORD;
const enabled = process.env.HARBOROPS_M14_FIXTURES === "1" && Boolean(password);
const locales = ["en", "tr-TR"];

function translator(locale) {
  return (key, values = {}) => Object.entries(values).reduce(
    (text, [name, value]) => text.replaceAll("{" + name + "}", String(value)),
    locale === "tr-TR" ? TURKISH[key] ?? key : key);
}

// Records every request of the page and every CSP violation for the offline and CSP checks.
// WebKit reports a style-src-attr violation of its own when it lays out a native select element,
// with or without the map (the unchanged application shows it too). Only that exact report, and the
// console sentence that accompanies it, are set aside, and only in WebKit. A violation raised by any
// other element or directive still fails, and the map is checked to carry no style attribute.
const webkitSelectNoise = text =>
  /^content security policy violation style-src-attr inline .* target=<select[ >]/s.test(text) ||
  text.startsWith("Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline'");

async function observe(page, locale) {
  const seen = { requests: [], violations: [] };
  const engine = page.context().browser().browserType().name();
  page.on("request", request => seen.requests.push(request.url()));
  page.on("console", message => {
    if (/content security policy|content-security-policy/i.test(message.text()) &&
      !(engine === "webkit" && webkitSelectNoise(message.text()))) seen.violations.push(message.text());
  });
  await page.addInitScript(value => {
    window.localStorage.setItem("harborops.language", value);
    document.addEventListener("securitypolicyviolation", event =>
      console.error("content security policy violation " + event.violatedDirective + " " + event.blockedURI +
        " source=" + event.sourceFile + ":" + event.lineNumber + " target=" + (event.target?.outerHTML ?? "").slice(0, 120) +
        " map=" + Boolean(document.querySelector("svg[data-testid='route-map']"))));
  }, locale);
  return seen;
}

function assertSameOriginOnly(seen, baseURL) {
  const origin = new URL(baseURL).origin;
  expect(seen.requests.length).toBeGreaterThan(3);
  expect(seen.requests.filter(url => !url.startsWith("data:") && new URL(url).origin !== origin)).toEqual([]);
  expect(seen.violations).toEqual([]);
}

async function login(page, locale, email) {
  const t = translator(locale);
  const response = await page.goto("/");
  expect(response.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(response.headers()["content-security-policy"]).toContain("connect-src 'self'");
  await page.getByLabel(t("Email")).fill(email);
  await page.getByLabel(t("Password"), { exact: true }).fill(password);
  const result = page.waitForResponse(value => value.request().method() === "POST" &&
    new URL(value.url()).pathname === "/api/v1/auth/login");
  await page.getByRole("button", { name: t("Sign in") }).click();
  expect((await result).status()).toBe(200);
  await expect(page.getByRole("heading", { name: t("Organization workspace") })).toBeVisible();
}

async function api(page, baseURL, method, path, data) {
  const headers = { Origin: new URL(baseURL).origin };
  if (method !== "GET") {
    const csrf = await (await page.request.get("/api/v1/auth/csrf")).json();
    headers["X-HarborOps-CSRF"] = csrf.token;
  }
  const response = await page.request.fetch(path, { method, headers, ...(data ? { data } : {}) });
  expect(response.ok(), method + " " + path + " " + response.status()).toBe(true);
  return response.status() === 204 ? null : response.json();
}

async function openOrganization(page, slug) {
  const list = await (await page.request.get("/api/v1/me/organizations")).json();
  const organization = list.organizations.find(item => item.slug === slug);
  expect(organization, slug).toBeTruthy();
  await page.locator("#current-organization").selectOption(organization.id);
  return organization.id;
}

function mapSection(page, t) {
  return page.locator("section[aria-labelledby='route-map-heading']").filter({
    has: page.getByRole("heading", { name: t("Planned route map") }) });
}
// Chromium only: a touch swipe that starts on the drawing moves the page. The finger rests before it
// lifts and the page has to stop moving before and after, so that no momentum is mistaken for the
// swipe. The same swipe on a drawing that takes touch gestures must not move the page, which shows
// that this check can fail.
async function swipeScrollsPage(page, svg, soft) {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  const settledScrollY = async () => {
    let previous = await page.evaluate(() => window.scrollY);
    for (let still = 0, attempt = 0; still < 3 && attempt < 50; attempt++) {
      await page.waitForTimeout(100);
      const current = await page.evaluate(() => window.scrollY);
      still = current === previous ? still + 1 : 0;
      previous = current;
    }
    return previous;
  };
  const swipeDown = async () => {
    await svg.evaluate(element => element.scrollIntoView({ block: "center" }));
    const before = await settledScrollY();
    const box = await svg.boundingBox();
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    const touch = (type, offset) => devtools.send("Input.dispatchTouchEvent",
      { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y + offset }] });
    await touch("touchStart", 0);
    for (let step = 1; step <= 10; step++) await touch("touchMove", step * 20);
    await page.waitForTimeout(200);
    await touch("touchMove", 200);
    await touch("touchEnd", 0);
    return before - await settledScrollY();
  };
  soft(await swipeDown(), "a touch swipe on the drawing scrolls the page").toBeGreaterThan(0);
  await svg.evaluate(element => { element.style.touchAction = "none"; });
  soft(await swipeDown(), "the swipe check notices a drawing that takes touch gestures").toBe(0);
  await svg.evaluate(element => { element.style.touchAction = ""; });
  await devtools.send("Emulation.setTouchEmulationEnabled", { enabled: false });
}

const mapPath = organization => "/api/v1/organizations/" + organization + "/route-map";
const viewBoxOf = map => map.locator("svg[data-testid='route-map']").getAttribute("viewBox");

for (const locale of locales) {
  const t = translator(locale);

  test(`[${locale}] Manager records coordinates, explores the map and drills into a shipment`, async ({ page, baseURL }) => {
    test.skip(!enabled, "Isolated M14 fixtures required");
    test.setTimeout(150_000);
    const seen = await observe(page, locale);
    await login(page, locale, "m3-manager@example.test");
    const organization = await openOrganization(page, "m14-map");
    const root = "/api/v1/organizations/" + organization;
    const nonce = Math.random().toString(36).slice(2, 8).toUpperCase();
    const north = "N-" + nonce, south = "S-" + nonce, nowhere = "U-" + nonce;

    // The first port is recorded through the form, including its rejected partial input.
    const reference = page.getByRole("heading", { name: t("Reference data") }).locator("xpath=ancestor::section[1]");
    await reference.getByRole("button", { name: t("Add port") }).click();
    await reference.getByLabel(t("Reference code")).fill(north);
    await reference.getByLabel(t("Name"), { exact: true }).fill("Synthetic North " + nonce);
    await reference.getByLabel(t("Country code")).fill("TR");
    await reference.getByLabel(t("Latitude (optional)")).fill("41,015");
    await reference.getByRole("button", { name: t("Create reference") }).click();
    await expect(reference.getByRole("alert")).toHaveText(
      t("Enter latitude and longitude together in decimal degrees, or leave both empty."));
    await reference.getByLabel(t("Longitude (optional)")).fill("28,979");
    const created = page.waitForResponse(value => value.request().method() === "POST" &&
      new URL(value.url()).pathname === root + "/ports");
    await reference.getByRole("button", { name: t("Create reference") }).click();
    const northPort = await (await created).json();
    expect([northPort.latitude, northPort.longitude]).toEqual([41.015, 28.979]);

    const southPort = await api(page, baseURL, "POST", root + "/ports", { referenceCode: south,
      name: "Synthetic South " + nonce, countryCode: "US", latitude: -33.5, longitude: 151.25 });
    const unknownPort = await api(page, baseURL, "POST", root + "/ports",
      { referenceCode: nowhere, name: "Synthetic Unplaced " + nonce, countryCode: "US" });
    const vessel = await api(page, baseURL, "POST", root + "/vessels",
      { referenceCode: "V-" + nonce, name: "Synthetic Vessel " + nonce });
    const voyage = await api(page, baseURL, "POST", root + "/voyages", { referenceCode: "VOY-" + nonce,
      vesselId: vessel.id, originPortId: northPort.id, destinationPortId: southPort.id,
      plannedDepartureAtUtc: "2026-01-10T08:00:00Z", plannedArrivalAtUtc: "2027-02-01T08:00:00Z" });
    await api(page, baseURL, "PATCH", root + "/voyages/" + voyage.id, { voyageStatus: "Underway",
      actualDepartureAtUtc: "2026-01-11T08:00:00Z", expectedVersion: voyage.version });
    await api(page, baseURL, "POST", root + "/shipments", { referenceCode: "SHP-" + nonce,
      originPortId: northPort.id, destinationPortId: southPort.id });
    await api(page, baseURL, "POST", root + "/shipments", { referenceCode: "SHU-" + nonce,
      originPortId: northPort.id, destinationPortId: unknownPort.id });

    // Loading state, then the ready map with its notice, attribution and local geography.
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route("**" + mapPath(organization), async route => { await held; await route.continue(); });
    const map = mapSection(page, t);
    await map.getByRole("button", { name: t("Show route map") }).click();
    await expect(map.getByText(t("Loading route map..."))).toBeVisible();
    release();
    const svg = map.locator("svg[data-testid='route-map']");
    await expect(svg).toBeVisible();
    await page.unroute("**" + mapPath(organization));
    await expect(svg).toHaveAttribute("data-land", "loaded", { timeout: 20_000 });
    await expect(map.getByTestId("map-land")).toHaveCount(1);
    await expect(map.locator("[style]")).toHaveCount(0);
    await expect(map.getByTestId("map-notice")).toContainText(t("Schematic, simulated view. Lines connect recorded origin and destination ports and are not navigational routes. Voyage and shipment statuses are the values recorded in this application, not live transport status. No vessel positions or arrival estimates are shown. Cancelled and archived voyages and shipments are not drawn."));
    await expect(map.getByTestId("map-attribution")).toHaveText(
      t("Geography: Natural Earth (public domain), distributed with the world-atlas package."));

    const notices = await page.request.get("/third-party-notices.txt");
    expect(notices.headers()["content-type"]).toContain("text/plain");
    expect(await notices.text()).toContain("Permission to use, copy, modify");

    // Markers sit exactly at the recorded coordinates; the unplaced port has no marker.
    const marker = svg.locator(`[data-port='${north}']`);
    await expect(marker).toHaveAttribute("data-x", "208.979");
    await expect(marker).toHaveAttribute("data-y", "48.985");
    await expect(svg.locator(`[data-port='${south}']`)).toHaveAttribute("data-x", "331.25");
    await expect(svg.locator(`[data-port='${nowhere}']`)).toHaveCount(0);
    await expect(map.getByRole("list", { name: t("Ports with unknown position") })
      .getByRole("button", { name: new RegExp(nowhere) })).toBeVisible();
    await expect(svg.locator(`[data-route='${north} → ${south}']`)).toHaveCount(1);
    await expect(svg.locator(`[data-route='${north} → ${nowhere}']`)).toHaveCount(0);
    await expect(map.getByRole("list", { name: t("Planned routes") })
      .getByRole("button", { name: new RegExp(north + " → " + nowhere) }))
      .toContainText(t("Not drawn: a port position is unknown"));

    // The drawing is one tab stop and each list is one, however many records there are.
    const soft = expect.configure({ soft: true });
    const tabStops = () => map.evaluate(section => [...section.querySelectorAll("button, [tabindex], a[href]")]
      .filter(element => element.tabIndex >= 0 && !element.disabled).length);
    // Refresh and hide, seven view controls, the drawing and three lists.
    await soft.poll(tabStops).toBe(13);
    const routeButtons = map.getByRole("list", { name: t("Planned routes") }).getByRole("button");
    expect(await routeButtons.count()).toBeGreaterThan(1);
    await routeButtons.first().focus();
    await page.keyboard.press("ArrowDown");
    await soft(routeButtons.nth(1)).toBeFocused();
    await page.keyboard.press("Home");
    await soft(routeButtons.first()).toBeFocused();
    await page.keyboard.press("Tab");
    await soft(map.getByRole("list", { name: t("Ports on the map") }).locator("button:focus")).toHaveCount(1);

    // Buttons, keyboard, wheel and drag all change the view.
    await map.getByRole("button", { name: t("Show whole world") }).click();
    await expect(svg).toHaveAttribute("viewBox", "0 0 360 180");
    await map.getByRole("button", { name: t("Zoom in") }).click();
    await expect(svg).toHaveAttribute("viewBox", "36 18 288 144");
    await map.getByRole("button", { name: t("Pan east") }).click();
    await expect(svg).toHaveAttribute("viewBox", "72 18 288 144");
    await map.getByRole("button", { name: t("Zoom out") }).click();
    await expect(svg).toHaveAttribute("viewBox", "0 0 360 180");
    await svg.focus();
    await page.keyboard.press("+");
    await expect(svg).toHaveAttribute("viewBox", "36 18 288 144");
    await page.keyboard.press("ArrowLeft");
    await expect(svg).toHaveAttribute("viewBox", "7.2 18 288 144");
    await page.keyboard.press("ArrowDown");
    await expect(svg).toHaveAttribute("viewBox", "7.2 36 288 144");
    await page.keyboard.press("-");
    await page.keyboard.press("0");
    await expect(svg).toHaveAttribute("viewBox", "0 0 360 180");
    // The plain wheel scrolls the page across the map and leaves the view alone.
    const scrollY = () => page.evaluate(() => window.scrollY);
    await svg.evaluate(element => element.scrollIntoView({ block: "center" }));
    let box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    let scrolled = await scrollY();
    await page.mouse.wheel(0, -200);
    await soft.poll(scrollY).toBeLessThan(scrolled);
    await soft(svg).toHaveAttribute("viewBox", "0 0 360 180");
    // Touch keeps vertical page scrolling too.
    await soft(svg).toHaveClass(/(^| )touch-pan-y( |$)/);
    if (page.context().browser().browserType().name() === "chromium") await swipeScrollsPage(page, svg, soft);

    // With Ctrl the wheel zooms the map.
    await map.getByRole("button", { name: t("Show whole world") }).click();
    await svg.evaluate(element => element.scrollIntoView({ block: "center" }));
    box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -120);
    await page.keyboard.up("Control");
    await expect.poll(() => viewBoxOf(map)).not.toBe("0 0 360 180");
    const zoomed = await viewBoxOf(map);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.45, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => viewBoxOf(map)).not.toBe(zoomed);
    expect((await viewBoxOf(map)).split(" ")[2]).toBe(zoomed.split(" ")[2]);
    await map.getByRole("button", { name: t("Show whole world") }).click();

    // Keyboard selection of a marker, then port, route and shipment drill-through.
    await marker.focus();
    await page.keyboard.press("Enter");
    await expect(marker).toHaveAttribute("aria-pressed", "true");
    const detail = map.getByTestId("map-detail");
    await expect(detail).toContainText("Synthetic North " + nonce);
    await expect(detail).toContainText(t("User-provided record"));
    await detail.getByRole("button", { name: t("Open route {route}", { route: north + " → " + south }) }).click();
    await expect(detail).toContainText("VOY-" + nonce);
    await expect(detail).toContainText(t("The line is a planned, schematic and simulated connection. Statuses below are recorded values, not part of the plan and not live."));
    await expect(detail).toContainText(t("Recorded status") + ": " + t("Underway"));
    await expect(detail).not.toContainText("SHU-" + nonce);
    await map.getByRole("list", { name: t("Planned routes") })
      .getByRole("button", { name: new RegExp(north + " → " + nowhere) }).click();
    await expect(detail).toContainText("SHU-" + nonce);
    await expect(detail).toContainText(t("Position unknown"));
    const line = svg.locator(`[data-route='${north} → ${south}']`);
    await line.focus();
    await page.keyboard.press(" ");
    await expect(line).toHaveAttribute("aria-pressed", "true");
    const open = detail.getByRole("button", { name: t("Open shipment {reference}", { reference: "SHP-" + nonce }) });
    await open.focus();
    await page.keyboard.press("Enter");
    const heading = page.getByRole("heading", { name: "SHP-" + nonce, exact: true });
    await expect(heading).toBeVisible();
    await expect(heading).toBeFocused();
    assertSameOriginOnly(seen, baseURL);
  });

  test(`[${locale}] Analyst sees the map; empty, error, denied and revoked states fail closed`, async ({ page, baseURL }) => {
    test.skip(!enabled, "Isolated M14 fixtures required");
    test.setTimeout(120_000);
    const seen = await observe(page, locale);
    await login(page, locale, "m3-analyst@example.test");
    const empty = await openOrganization(page, "m14-empty");
    const map = mapSection(page, t);
    await map.getByRole("button", { name: t("Show route map") }).click();
    await expect(map.getByText(t("No ports are recorded for this organization."))).toBeVisible();
    await expect(map.getByText(t("No planned voyages or shipments are recorded."))).toBeVisible();
    await expect(map.locator("[data-port]")).toHaveCount(0);

    await page.route("**" + mapPath(empty), route => route.abort());
    await map.getByRole("button", { name: t("Refresh map") }).click();
    await expect(map.getByRole("alert")).toContainText(t("The route map could not be loaded."));
    await expect(map.locator("svg[data-testid='route-map']")).toHaveCount(0);
    await page.unroute("**" + mapPath(empty));
    await map.getByRole("button", { name: t("Retry") }).click();
    await expect(map.locator("svg[data-testid='route-map']")).toBeVisible();

    await page.route("**" + mapPath(empty), route => route.fulfill({ status: 403,
      contentType: "application/json", body: JSON.stringify({ code: "access_denied", message: "Access denied" }) }));
    await map.getByRole("button", { name: t("Refresh map") }).click();
    await expect(map.getByRole("alert")).toHaveText(t("Your role does not allow viewing the route map."));
    await expect(map.locator("svg[data-testid='route-map']")).toHaveCount(0);
    await page.unroute("**" + mapPath(empty));
    await map.getByRole("button", { name: t("Hide route map") }).click();

    // Switching organization drops the previous map; then a lost session clears all data.
    await openOrganization(page, "m14-map");
    await expect(map.getByRole("button", { name: t("Show route map") })).toBeVisible();
    await map.getByRole("button", { name: t("Show route map") }).click();
    await expect(map.locator("svg[data-testid='route-map']")).toBeVisible();
    await expect(map.locator("[data-port]").first()).toBeVisible();
    await page.context().clearCookies();
    await map.getByRole("button", { name: t("Refresh map") }).click();
    await expect(page.locator("svg[data-testid='route-map']")).toHaveCount(0);
    await expect(page.locator("[data-port]")).toHaveCount(0);
    assertSameOriginOnly(seen, baseURL);
  });

  test(`[${locale}] Auditor is offered no map and the server refuses one`, async ({ page }) => {
    test.skip(!enabled, "Isolated M14 fixtures required");
    await observe(page, locale);
    await login(page, locale, "m4-auditor@example.test");
    const organization = await openOrganization(page, "m14-map");
    await expect(page.getByRole("heading", { name: t("Shipments"), exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: t("Show route map") })).toHaveCount(0);
    const response = await page.request.get(mapPath(organization));
    expect(response.status()).toBe(403);
    expect((await response.json()).code).toBe("access_denied");
  });
}
