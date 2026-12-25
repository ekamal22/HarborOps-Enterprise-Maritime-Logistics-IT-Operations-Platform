#!/usr/bin/env node
// Signs in to a running API and compares its state with the tracked expected state. Used on an untouched load and on
// the restored database of D06. Usage: node scripts/m24/verify-state.mjs FIXTURE BASE_URL REPORT
import fs from "node:fs";
import { ApiClient } from "./lib/client.mjs";
import { loadVerifiedDataset, sha256 } from "./lib/dataset.mjs";
import { readState, stateDifferences, stateHash } from "./lib/state.mjs";

const [fixtureFile, baseUrl, reportFile] = process.argv.slice(2);
const { dataset } = loadVerifiedDataset();
const fixture = JSON.parse(fs.readFileSync(fixtureFile, "utf8")), state = {};
for (const org of dataset.organizations) {
  const client = new ApiClient(baseUrl);
  await client.signIn(fixture.users[org.key + "Manager"].email, fixture.password);
  await client.select(fixture.organizations[org.key]);
  state[org.key] = await readState(client, fixture.organizations[org.key], fixture.anchorUtc, Object.keys(dataset.expected[org.key].tracking));
}
const differences = stateDifferences(state, dataset.expected);
const report = { baseUrl, stateSha256: stateHash(state), expectedStateSha256: sha256(dataset.expected), matchesExpected: !differences.length, differences };
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
process.exit(differences.length ? 1 : 0);
