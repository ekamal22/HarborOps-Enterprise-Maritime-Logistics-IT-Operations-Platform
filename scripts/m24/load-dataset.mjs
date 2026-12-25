#!/usr/bin/env node
// Loads the versioned demonstration dataset into a freshly initialised ho-m24 stack and verifies the result.
//   HARBOROPS_M24_ALLOW_DISPOSABLE_LOAD=1 HARBOROPS_M24_PROJECT=ho-m24 HARBOROPS_M24_COMPOSE=compose.m24.verify.yaml \
//   HARBOROPS_M24_BASE_URL=http://localhost:5224 HARBOROPS_M24_FIXTURE=E:/.../fixture.json \
//   HARBOROPS_M24_REPORT=E:/.../dataset-report.json node scripts/m24/load-dataset.mjs
//
// Accounts and organizations go through the product's restricted commands, everything else through the public API.
// The one exception is the simulated event source: its supported command only prints a new secret to an interactive
// terminal, and that protection is left alone. The source and a credential digest are inserted with SQL instead,
// as the existing browser fixtures do, and only after the guard has accepted the database.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ApiClient } from "./lib/client.mjs";
import { at, loadVerifiedDataset, sha256 } from "./lib/dataset.mjs";
import { assertDisposable } from "./lib/guard.mjs";
import { submit } from "./lib/simulator.mjs";
import { Stack } from "./lib/stack.mjs";
import { readState, stateDifferences, stateHash } from "./lib/state.mjs";

const env = name => process.env[name] ?? (() => { throw new Error(name + " is required"); })();
const started = Date.now();
const baseUrl = env("HARBOROPS_M24_BASE_URL"), fixtureFile = env("HARBOROPS_M24_FIXTURE"), reportFile = env("HARBOROPS_M24_REPORT");
for (const file of [fixtureFile, reportFile])
  if (!/^[Ee]:[\\/]/.test(file)) throw new Error("Fixture and report files must be on E:");
const { dataset, contentSha256 } = loadVerifiedDataset();
const stack = new Stack(env("HARBOROPS_M24_PROJECT"), env("HARBOROPS_M24_COMPOSE"));
assertDisposable(stack.facts(baseUrl));
if (fs.existsSync(fixtureFile)) throw new Error("Never overwrite an existing fixture file");

stack.psql(`INSERT INTO m24_fixture.dataset_loads(dataset_version,content_sha256,state) VALUES ('${dataset.version}','${contentSha256}','Started')`);
const anchor = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString().replace(".000Z", "Z");
const password = randomBytes(24).toString("base64url");
const ids = {}, organizations = {}, clients = {}, userIds = {};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

for (const user of dataset.users)
  stack.compose(["run", "--rm", "-T", "--no-deps", "-e", "HARBOROPS_ALLOW_ACCOUNT_CLI=true", "api",
    "--account-cli", "provision", user.email, user.displayName], password + "\n");
for (const org of dataset.organizations) {
  const administrator = dataset.users.find(x => x.key === org.administrator);
  stack.compose(["run", "--rm", "-T", "--no-deps", "-e", "HARBOROPS_ALLOW_ORGANIZATION_CLI=true", "api",
    "--organization-cli", "bootstrap", org.slug, org.displayName, administrator.email]);
}
for (const user of dataset.users) {
  const client = clients[user.key] = new ApiClient(baseUrl);
  userIds[user.key] = (await client.signIn(user.email, password)).user.id;
}
for (const org of dataset.organizations) {
  const administrator = clients[org.administrator];
  const own = (await administrator.request("GET", "/api/v1/me/organizations")).organizations;
  if (own.length !== 1 || own[0].slug !== org.slug) throw new Error("Unexpected organizations for " + org.administrator);
  organizations[org.key] = own[0].id;
  await administrator.select(own[0].id);
  for (const user of dataset.users.filter(x => x.organization === org.key && x.role !== "Administrator"))
    await administrator.request("PUT", `/api/v1/organizations/${own[0].id}/memberships/${userIds[user.key]}`,
      { role: user.role, status: "Active", expectedVersion: null });
  await clients[org.key + "Manager"].select(own[0].id);
}

const post = async (row, collection, body) => {
  const created = await clients[row.organization + "Manager"].request("POST",
    `/api/v1/organizations/${organizations[row.organization]}/${collection}`, body);
  return ids[row.referenceCode] = created.id;
};
for (const x of dataset.ports)
  await post(x, "ports", { referenceCode: x.referenceCode, name: x.name, countryCode: x.countryCode, unLocode: x.unLocode });
for (const x of dataset.vessels)
  await post(x, "vessels", { referenceCode: x.referenceCode, name: x.name, flagCountryCode: x.flagCountryCode });
for (const x of dataset.voyages)
  await post(x, "voyages", { referenceCode: x.referenceCode, vesselId: ids[x.vessel], originPortId: ids[x.origin],
    destinationPortId: ids[x.destination], plannedDepartureAtUtc: at(anchor, x.plannedDepartureMinutes),
    plannedArrivalAtUtc: at(anchor, x.plannedArrivalMinutes) });
for (const x of dataset.containers)
  await post(x, "containers", { referenceCode: x.referenceCode, identifierKind: x.identifierKind,
    containerIdentifier: x.containerIdentifier, equipmentType: x.equipmentType });
for (const x of dataset.shipments) {
  const id = await post(x, "shipments", { referenceCode: x.referenceCode, displayName: x.displayName, originPortId: ids[x.origin],
    destinationPortId: ids[x.destination], plannedDepartureAtUtc: at(anchor, x.plannedDepartureMinutes),
    plannedArrivalAtUtc: at(anchor, x.plannedArrivalMinutes) });
  const manager = clients[x.organization + "Manager"];
  const url = `/api/v1/organizations/${organizations[x.organization]}/shipments/${id}`;
  const startsAtUtc = x.container || x.voyage ? at(anchor, x.assignmentStartMinutes) : null;
  if (x.container) await manager.request("POST", url + "/container-assignments", { containerId: ids[x.container], startsAtUtc });
  if (x.voyage) await manager.request("POST", url + "/voyage-assignments", { voyageId: ids[x.voyage], startsAtUtc });
  let version = (await manager.request("GET", url)).version;
  for (const workflowStatus of x.transitions)
    version = (await manager.request("PATCH", url, { workflowStatus, expectedVersion: version })).version;
  if (x.archived) await manager.request("DELETE", url, { expectedVersion: version });
}

const sources = {}, uuid = /^[0-9a-f-]{36}$/;
for (const x of dataset.sources) {
  const id = randomUUID(), credentialId = randomUUID(), secret = randomBytes(32), org = organizations[x.organization];
  if (!uuid.test(org) || !/^[a-z0-9_]+$/.test(x.sourceCode) || x.displayName.includes("'")) throw new Error("Unsafe source definition");
  stack.psql(`BEGIN;
    INSERT INTO integration_sources (id,organization_id,source_code,display_name,status,capability,version,created_at_utc,updated_at_utc)
    VALUES ('${id}','${org}','${x.sourceCode}','${x.displayName}','Active','tracking_event_validate',1,now(),now());
    INSERT INTO integration_credentials (id,organization_id,source_id,secret_digest,key_version,not_before_utc,expires_at_utc,created_at_utc)
    VALUES ('${credentialId}','${org}','${id}',decode('${createHash("sha256").update(secret).digest("hex")}','hex'),'v1',now(),now()+interval '2 days',now());
    COMMIT;`);
  sources[x.key] = { id, bearer: "hop_v1_" + credentialId.replaceAll("-", "") + "_" + secret.toString("base64url") };
}
const receipts = {};
for (const key of Object.keys(sources)) {
  const rows = dataset.events.filter(x => x.source === key);
  if (!rows.length) continue;
  const events = rows.map(x => ({ sourceEventId: x.id, eventFamily: x.eventFamily, eventCode: x.eventCode, classifier: "ACT",
    occurredAtUtc: at(anchor, x.occurredMinutes),
    ...(x.equipment ? { equipmentReference: x.equipment } : { transportReference: x.transport }), externalSchemaVersion: "2.2.0" }));
  for (const [index, receipt] of (await submit({ baseUrl, bearer: sources[key].bearer, events })).entries()) {
    if (receipt.duplicate !== Boolean(rows[index].expectDuplicate)) throw new Error("Unexpected replay result for " + receipt.sourceEventId);
    if (receipt.duplicate && receipts[receipt.sourceEventId] !== receipt.receiptId) throw new Error("A replay returned a different receipt");
    receipts[receipt.sourceEventId] = receipt.receiptId;
  }
}
// The separate worker resolves the events. Nothing here processes them on its behalf.
for (const org of Object.keys(organizations)) {
  const url = `/api/v1/organizations/${organizations[org]}/tracking-work`;
  for (let attempt = 0; ; attempt++) {
    const rows = await clients[org + "Manager"].all(url, "items");
    if (rows.every(x => x.state === "Processed" || x.state === "NeedsReconciliation")) break;
    if (attempt === 60) throw new Error("The worker did not settle the simulated events within two minutes");
    await sleep(2_000);
  }
}
for (const x of dataset.corrections) {
  const row = dataset.shipments.find(s => s.referenceCode === x.shipment);
  const url = `/api/v1/organizations/${organizations[row.organization]}/shipments/${ids[x.shipment]}`;
  const manager = clients[row.organization + "Manager"];
  const { correctionGeneration } = await manager.request("GET", url + "/tracking-projection");
  await manager.request("POST", url + "/tracking-corrections", { targetReceiptId: receipts[x.target],
    replacementReceiptId: receipts[x.replacement], expectedGeneration: correctionGeneration, reason: x.reason },
  { "Idempotency-Key": randomUUID() });
  await manager.request("POST", url + "/tracking-projection/rebuild", undefined, { "Idempotency-Key": randomUUID() });
}
// Automatic evaluation is off by default, so every eligible shipment is evaluated exactly once here.
for (const x of dataset.shipments.filter(s => !s.archived && s.transitions.length && s.transitions.at(-1) !== "Cancelled"))
  await clients[x.organization + "Manager"].request("POST",
    `/api/v1/organizations/${organizations[x.organization]}/shipments/${ids[x.referenceCode]}/exceptions/evaluate`);

const state = {};
for (const org of dataset.organizations)
  state[org.key] = await readState(clients[org.key + "Manager"], organizations[org.key], anchor, Object.keys(dataset.expected[org.key].tracking));
const differences = stateDifferences(state, dataset.expected);
const report = { datasetVersion: dataset.version, contentSha256, anchorUtc: anchor, stateSha256: stateHash(state),
  expectedStateSha256: sha256(dataset.expected), matchesExpected: differences.length === 0, differences,
  counts: Object.fromEntries(["organizations", "users", "ports", "vessels", "voyages", "containers", "shipments", "events"]
    .map(k => [k, dataset[k].length])), seconds: Math.round((Date.now() - started) / 1000) };
fs.mkdirSync(path.dirname(reportFile), { recursive: true });
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (differences.length) throw new Error("The loaded state differs from the tracked expected state");
stack.psql(`UPDATE m24_fixture.dataset_loads SET state='Complete',completed_at_utc=now() WHERE dataset_version='${dataset.version}'`);
// Disposable credentials: private folder only, never evidence or repository content.
fs.mkdirSync(path.dirname(fixtureFile), { recursive: true });
fs.writeFileSync(fixtureFile, JSON.stringify({ baseUrl, anchorUtc: anchor, datasetVersion: dataset.version, contentSha256, password,
  organizations, ids, receipts, sources,
  users: Object.fromEntries(dataset.users.map(x => [x.key, { email: x.email, id: userIds[x.key], role: x.role, organization: x.organization }]))
}, null, 2), { mode: 0o600, flag: "wx" });
