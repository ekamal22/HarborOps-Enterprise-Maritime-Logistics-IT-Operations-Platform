import assert from "node:assert/strict";
import test from "node:test";
import { DATASET_SHA256, canonical, datasetProblems, kpiWindow, loadVerifiedDataset, readDataset, sha256 } from "../lib/dataset.mjs";
import { kpiValues, stateDifferences } from "../lib/state.mjs";

test("the tracked dataset matches its tracked hash and is consistent", () => {
  assert.equal(loadVerifiedDataset().contentSha256, DATASET_SHA256);
});
test("the hash ignores key order and sees any value change", () => {
  assert.equal(sha256({ a: 1, b: [2, 3] }), sha256({ b: [2, 3], a: 1 }));
  assert.notEqual(sha256({ a: [2, 3] }), sha256({ a: [3, 2] }));
  assert.throws(() => canonical({ a: undefined }));
  const changed = readDataset();
  changed.shipments[0].plannedArrivalMinutes += 1;
  assert.notEqual(sha256(changed), DATASET_SHA256);
});
test("a wrong hash is refused", () => {
  assert.throws(() => loadVerifiedDataset(undefined, "0".repeat(64)), /does not match the tracked hash/);
});
for (const [name, change, message] of [
  ["a real mail domain", d => { d.users[0].email = "someone@company.invalid"; }, /example\.test/],
  ["a missing role", d => { d.users.pop(); }, /one user per role/],
  ["a duplicate reference", d => { d.shipments[1].referenceCode = d.shipments[0].referenceCode; }, /not unique/],
  ["a reference into the other organization", d => { d.shipments[0].origin = "BETA-ISTANBUL"; }, /outside its organization/],
  ["an unlabelled event", d => { d.events[0].id = "REAL-1"; }, /not labelled simulated/],
  ["a reversed schedule", d => { d.voyages[0].plannedArrivalMinutes = -9000; }, /arrives before/],
  ["a missing expected shipment", d => { delete d.expected.alpha.shipments["ALPHA-LATE"]; }, /expected shipments differ/]
]) test("the dataset check rejects " + name, () => {
  const d = readDataset(); change(d);
  assert.match(datasetProblems(d).join("; "), message);
});
test("the KPI window covers a load that crosses midnight", () => {
  assert.deepEqual(kpiWindow("2026-12-25T23:59:00Z"), { fromUtc: "2026-12-25T00:00:00Z", beforeUtc: "2026-12-27T00:00:00Z" });
});
test("KPI buckets are summed and absent metrics read as zero", () => {
  const values = kpiValues([{ metricCode: "K12", dimension: "RecordedArrivalLate", count: 1 },
    { metricCode: "K12", dimension: "RecordedArrivalLate", count: 2 }, { metricCode: "K01", dimension: "", count: 4 }]);
  assert.equal(values["K12:RecordedArrivalLate"], 3);
  assert.equal(values.K01, 4);
  assert.equal(values.K14, 0);
});
test("state comparison names missing, extra and changed values", () => {
  assert.deepEqual(stateDifferences({ a: 1, c: 3 }, { a: 2, b: 1 }),
    ["/a: expected 2, found 1", "/b: expected 1, found undefined", "/c: expected undefined, found 3"]);
});
