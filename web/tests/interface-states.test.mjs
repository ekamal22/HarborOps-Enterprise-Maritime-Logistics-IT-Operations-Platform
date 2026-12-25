import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { ENGLISH, TURKISH } from "../src/i18n/messages.mjs";
import { translate } from "../src/i18n/i18n.mjs";
import { CODE_TEXT, SESSION_EXPIRED_TEXT, UNAVAILABLE_TEXT, clientErrorText, requestErrorText,
  transientStatus } from "../src/lib/requestErrors.mjs";
import { UNREACHABLE_TEXT, ServiceUnreachableError, apiFetch, connectionState, dismissFailure,
  failureReference, reportConnection, subscribeConnection, subscribeFailure } from "../src/lib/connection.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = path => readFileSync(join(root, path), "utf8");
const tree = (directory, pattern) => readdirSync(join(root, directory), { recursive: true })
  .map(name => directory + "/" + String(name).replaceAll("\\", "/"))
  .filter(name => pattern.test(name) && !/\/(?:obj|bin)\//.test(name));
const sources = tree("web/src", /\.tsx?$/).map(name => [name, read(name)]);
const components = sources.filter(([name]) => name.endsWith(".tsx"));
const component = name => components.find(([path]) => path.endsWith("/" + name + ".tsx"))[1];

const catalogued = (text, where) =>
  assert.ok(Object.hasOwn(TURKISH, text), where + ": no Turkish text for \"" + text + "\"");

test("every message a component can show has a Turkish text", () => {
  // Text reaches the page through t(), through state that is translated when shown, and through
  // the properties of the shared components.
  const patterns = [
    /\bt\("([^"\n]+)"/g,
    /\bt\([^()"\n]*\?\s*"([^"\n]+)"/g, /\bt\([^()\n]*\?\s*"[^"\n]+"\s*:\s*"([^"\n]+)"/g,
    /\bset(?:Error|FormError|ExportError|Conflict|Stale|Message|Notice|Saved|CheckError|AccountError)\("([^"\n]+)"\)/g,
    /\bsetConflict\("([^"\n]+)"\)/g,
    /\?\s*"([A-Z][^"\n]+\.)"/g, /:\s*"([A-Z][^"\n]+\.)"/g,
    /\blabel: "([^"\n]+)"/g, /\bretryLabel ?= ?"([^"\n]+)"/g
  ];
  let checked = 0;
  for (const [name, source] of components) for (const pattern of patterns)
    for (const match of source.matchAll(pattern)) { catalogued(match[1], name); checked += 1; }
  assert.ok(checked >= 450, "expected the whole interface, found " + checked);
});

test("both languages use the same placeholders", () => {
  const names = text => [...text.matchAll(/\{([A-Za-z]\w*)\}/g)].map(match => match[1]).sort();
  for (const [key, turkish] of Object.entries(TURKISH))
    assert.deepEqual(names(turkish), names(ENGLISH[key] ?? key), key);
});

test("no English server wording without a translation reaches the page", () => {
  const pairs = [];
  for (const name of tree("src/HarborOps.Api", /\.cs$/)) {
    const source = read(name);
    for (const match of source.matchAll(/"([a-z]+(?:_[a-z0-9]+)+|conflict)"\s*,\s*"([A-Z][^"]{4,})"/g))
      pairs.push([match[1], match[2]]);
    for (const match of source.matchAll(/Fail\(ctx, \d{3}, "([a-z_]+)"\)/g))
      pairs.push([match[1], "Request could not be completed"]);
  }
  assert.ok(pairs.length >= 80, "server messages were not found");
  for (const [code, message] of pairs) for (const status of [400, 403, 404, 409, 413, 415, 422, 429, 500, 502, 503, 504]) {
    const text = requestErrorText(status, code, message);
    catalogued(text, code + " " + status);
    assert.notEqual(translate(text, "tr-TR"), translate(text, "en"), code + ": the Turkish text is English");
  }
  for (const status of [400, 401, 403, 404, 409, 418, 429, 500, 503])
    catalogued(requestErrorText(status, "a_code_from_the_future", "Wording from the future"), String(status));
  for (const text of Object.values(CODE_TEXT)) catalogued(text, "CODE_TEXT");
});

test("every label the server sends for display has a Turkish text", () => {
  const policy = read("src/HarborOps.Domain/Reporting/OperationalKpiPolicy.cs");
  const definitions = [...policy.matchAll(/new\("K\d\d", "([^"]+)", "[A-Z_]+", (?:"D\d\d"|null), "([^"]+)"\)/g)];
  assert.ok(definitions.length >= 12, "KPI definitions were not found");
  for (const [, label, description] of definitions) { catalogued(label, "KPI"); catalogued(description, "KPI"); }
  const text = read("src/HarborOps.Infrastructure/Notifications/NotificationStore.cs");
  const start = text.indexOf("class NotificationText");
  const labels = [...text.slice(start, text.indexOf("\n}", start)).matchAll(/=> "([A-Z][^"]+)"/g)];
  assert.ok(labels.length >= 6, "notification texts were not found");
  for (const [, label] of labels) catalogued(label, "notification");
});

test("a failed request says what the status means, not that something went wrong", () => {
  assert.equal(requestErrorText(401, "anything"), SESSION_EXPIRED_TEXT);
  assert.equal(requestErrorText(503, "dependency_unavailable", "Database temporarily unavailable"), UNAVAILABLE_TEXT);
  assert.equal(requestErrorText(502), UNAVAILABLE_TEXT);
  assert.notEqual(requestErrorText(500), UNAVAILABLE_TEXT);
  assert.match(requestErrorText(429), /Too many requests/);
  // A specific catalogued server message is kept.
  assert.equal(requestErrorText(429, "report_in_progress", "A report is already being built"), "A report is already being built");
  assert.equal(requestErrorText(409, "last_administrator", "Assign another active administrator before disabling this account"),
    "Assign another active administrator before disabling this account");
  assert.deepEqual([401, 403, 404, 409, 429, 500, 502, 503, 504].filter(transientStatus), [502, 503, 504]);
});

test("a transport failure is catalogued text in every engine and marks the service unreachable", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; reportConnection("online"); });
  const seen = [];
  const stop = subscribeConnection(() => seen.push(connectionState()));
  for (const wording of ["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"]) {
    globalThis.fetch = async () => { throw new TypeError(wording); };
    await assert.rejects(apiFetch("/x"), cause => {
      assert.ok(cause instanceof ServiceUnreachableError);
      assert.equal(clientErrorText(cause), UNREACHABLE_TEXT);
      return true;
    });
  }
  catalogued(UNREACHABLE_TEXT, "connection");
  assert.equal(clientErrorText(new TypeError("Failed to fetch")), "The request could not be completed.");
  // Any answer proves the service is there, including an error status.
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  assert.equal((await apiFetch("/x")).status, 503);
  assert.deepEqual(seen, ["unreachable", "online"]);
  stop();
  reportConnection("unreachable");
  assert.equal(seen.length, 2);
});

test("a cancelled request is not reported as a lost connection", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  reportConnection("online");
  const controller = new AbortController();
  controller.abort();
  globalThis.fetch = async () => { throw new DOMException("aborted", "AbortError"); };
  await assert.rejects(apiFetch("/x", { signal: controller.signal }), { name: "AbortError" });
  assert.equal(connectionState(), "online");
});

test("a service failure keeps the reference that the structured log carries", async t => {
  const original = globalThis.fetch;
  let connections = 0, failures = 0;
  const stops = [subscribeConnection(() => { connections += 1; }), subscribeFailure(() => { failures += 1; })];
  t.after(() => { globalThis.fetch = original; dismissFailure(); for (const stop of stops) stop(); });
  const answer = (status, value) => async () => ({ status, headers: new Headers(value ? { "X-Correlation-ID": value } : {}) });
  globalThis.fetch = answer(404, "not-a-service-failure"); await apiFetch("/x");
  assert.equal(failureReference(), "");
  globalThis.fetch = answer(503, "0af7651916cd43dd"); await apiFetch("/x");
  assert.equal(failureReference(), "0af7651916cd43dd");
  // A later success does not take the reference away before it could be read.
  globalThis.fetch = answer(200, "later-success"); await apiFetch("/x");
  assert.equal(failureReference(), "0af7651916cd43dd");
  globalThis.fetch = answer(500, "bad value with spaces"); await apiFetch("/x");
  assert.equal(failureReference(), "0af7651916cd43dd");
  dismissFailure();
  assert.equal(failureReference(), "");
  assert.equal(failures, 2);
  // Reconnect handlers send requests, so a failure must never trigger them.
  assert.equal(connections, 0);
});

test("every request goes through the wrapper that detects a lost connection", () => {
  for (const [name, source] of sources)
    assert.doesNotMatch(source, /(?<![\w.])fetch\(/, name + " calls fetch directly");
});

test("an empty result is never stated for a list that failed to load", () => {
  const guards = {
    IncidentWorkspace: /!loading&&!listFailed&&items\.length===0/,
    ShipmentWorkspace: /!loading && !listFailed && items\.length === 0/,
    ShipmentExceptionPanel: /!loading && !listFailed && rows\.length === 0/,
    ShipmentAssignmentsPanel: /items\.length === 0 && !loading && !listFailed/,
    ReferenceDataWorkspace: /!loading && !items\.length && !listFailed/,
    MaritimeWorkspace: /!loading && !listFailed && !items\.length/,
    NotificationCenter: /!loading && items\.length === 0 && !error/,
    KpiGrantPanel: /!loading && !listError && grants\.length === 0/,
    OrganizationWorkspace: /!loading && listed && organizations\.length === 0/
  };
  for (const [name, guard] of Object.entries(guards)) assert.match(component(name), guard, name);
});

test("a recorded observation does not leave its status selected for the next one", () => {
  const source = component("IncidentWorkspace");
  const record = source.slice(source.indexOf("async function recordObservation"), source.indexOf("async function updateImpact"));
  assert.match(record, /execute\("evidence"[\s\S]*?,\s*\(\)=>\{[^}]*setObservedStatus\("unknown"\)/);
});

test("a page of incidents is only added to the list its cursor came from", () => {
  const source = component("IncidentWorkspace");
  const more = source.slice(source.indexOf("async function loadMore"), source.indexOf("async function open"));
  assert.match(more, /const list=sequence\.current;[\s\S]*await listIncidents\(organizationId,cursor\);\s*if\(!active\.current \|\| list!==sequence\.current\)return;/);
});

test("controls and modules use the shared visual vocabulary", () => {
  for (const [name, source] of components) {
    if (/\/ui\/|LanguageSwitcher|App\.tsx/.test(name)) continue;
    assert.doesNotMatch(source, /className="[^"]*\bbg-cyan-300\b/, name + ": primary control outside ui.primary");
    for (const match of source.matchAll(/<(?:input|select|textarea)\b[\s\S]*?className=(\{[^}]*\}|"[^"]*")/g))
      assert.match(match[1], /ui\.input|inputClass/, name + ": field outside ui.input");
    assert.doesNotMatch(source, /text-slate-500/, name + ": text colour below the documented contrast");
  }
});
