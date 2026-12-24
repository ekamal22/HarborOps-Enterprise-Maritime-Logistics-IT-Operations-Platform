// Q3 historical snapshot applicability (G18-S24-A01), derived from the read-only retained inventory.
// NOT_APPLICABLE only when no retained database volume and no database dump exists to copy. If any candidate
// exists this exits non-zero: a person has to decide whether it is representative.
// Usage: node scripts/g18-q3-disposition.mjs --inventory <retained-inventory.json> --out <q3-disposition.json>
import { readFileSync, writeFileSync } from "node:fs";

const arg = name => process.argv[process.argv.indexOf(name) + 1];
const inventory = JSON.parse(readFileSync(arg("--inventory"), "utf8"));
const candidates = [...inventory.volumes.map(v => "volume:" + v.name), ...inventory.dumps.map(d => "dump:" + d)];
const disposition = candidates.length === 0 ? "NOT_APPLICABLE" : "NEEDS_DECISION";
const reason = candidates.length === 0
  ? "No retained database volume exists on the container engine and the dumps directory is empty, so there is no representative historical snapshot to copy. This is not migration proof for older production data."
  : "Retained candidates exist: " + candidates.join(", ");
writeFileSync(arg("--out"), JSON.stringify({ disposition, reason, candidates, inventory_digest: inventory.digest }, null, 2));
console.log(disposition + ": " + reason);
process.exit(candidates.length ? 1 : 0);
