import assert from "node:assert/strict";
import test from "node:test";
import { assertDisposable, guardProblems, MARKER } from "../lib/guard.mjs";

const good = () => ({
  optIn: "1", project: "ho-m24", baseUrl: "http://localhost:5224", publishedByProject: true,
  database: { project: "ho-m24", label: "disposable" },
  api: { project: "ho-m24", label: "disposable", databaseHost: "postgres", databaseName: "harborops" },
  volume: { project: "ho-m24", label: "disposable" }, marker: MARKER, loads: [], organizations: 0, users: 0, shipments: 0
});
test("a fresh labelled stack is accepted", () => assert.doesNotThrow(() => assertDisposable(good())));
for (const [name, change] of [
  ["no explicit opt-in", f => { delete f.optIn; }],
  ["the product project name", f => { f.project = "harborops"; }],
  ["another milestone's project", f => { f.project = "ho-m14"; }],
  ["a remote address", f => { f.baseUrl = "http://harborops.example.com"; }],
  ["a look-alike loopback address", f => { f.baseUrl = "http://localhost.example.com"; }],
  ["a web address served by something else", f => { f.publishedByProject = false; }],
  ["an unlabelled database container", f => { delete f.database.label; }],
  ["a database container of another project", f => { f.database.project = "harborops"; }],
  ["an API of another project", f => { f.api.project = "harborops"; }],
  ["an API using an external database", f => { f.api.databaseHost = "db.example.com"; }],
  ["an API using another database name", f => { f.api.databaseName = "production"; }],
  ["an unlabelled volume", f => { f.volume = {}; }],
  ["no marker in the database", f => { delete f.marker; }],
  ["an earlier load", f => { f.loads = ["1.0.0:Complete"]; }],
  ["an interrupted earlier load", f => { f.loads = ["1.0.0:Started"]; }],
  ["existing organizations", f => { f.organizations = 1; }],
  ["existing accounts", f => { f.users = 1; }],
  ["existing shipments", f => { f.shipments = 1; }],
  ["an unreadable database", f => { delete f.marker; delete f.loads; delete f.organizations; delete f.users; delete f.shipments; }]
]) test("the loader refuses " + name, () => {
  const facts = good(); change(facts);
  assert.ok(guardProblems(facts).length > 0);
  assert.throws(() => assertDisposable(facts), /Refusing to load/);
});
