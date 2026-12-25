// Dataset reading, canonical hashing and structural validation. No I/O beyond reading the tracked file.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const DATASET_PATH = fileURLToPath(new URL("../dataset/v1.json", import.meta.url));
// The tracked content hash. Any change to the dataset must come with a new version and a new hash.
export const DATASET_SHA256 = "f9b063a225b1b9da9524520c04072615e4e1aa129f29c20b41b299b921cefcf6";

// Key order and whitespace never change the hash; any value change does.
export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  if (value === undefined) throw new Error("undefined cannot be hashed");
  return JSON.stringify(value);
}

export const sha256 = value => createHash("sha256").update(canonical(value)).digest("hex");

export function readDataset(file = DATASET_PATH) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function loadVerifiedDataset(file = DATASET_PATH, expected = DATASET_SHA256) {
  const dataset = readDataset(file);
  const actual = sha256(dataset);
  if (actual !== expected)
    throw new Error(`Dataset content hash ${actual} does not match the tracked hash ${expected}`);
  const problems = datasetProblems(dataset);
  if (problems.length) throw new Error("Dataset is inconsistent: " + problems.join("; "));
  return { dataset, contentSha256: actual };
}

export function datasetProblems(d) {
  const problems = [];
  const unique = (label, values) => {
    if (new Set(values).size !== values.length) problems.push(label + " are not unique");
  };
  const orgs = new Set(d.organizations.map(x => x.key));
  const users = new Map(d.users.map(x => [x.key, x]));
  unique("user keys", d.users.map(x => x.key));
  unique("user emails", d.users.map(x => x.email));
  for (const user of d.users)
    if (!user.email.endsWith("@example.test")) problems.push(user.key + " must use the reserved example.test domain");
  for (const org of d.organizations) {
    if (users.get(org.administrator)?.role !== "Administrator") problems.push(org.key + " needs its own administrator");
    const roles = d.users.filter(x => x.organization === org.key).map(x => x.role).sort().join();
    if (roles !== "Administrator,Analyst,Auditor,Manager,Support") problems.push(org.key + " needs exactly one user per role");
  }
  const refs = {};
  for (const kind of ["ports", "vessels", "voyages", "containers", "shipments"]) {
    unique(kind, d[kind].map(x => x.referenceCode));
    refs[kind] = new Map(d[kind].map(x => [x.referenceCode, x]));
    for (const row of d[kind]) if (!orgs.has(row.organization)) problems.push(row.referenceCode + " has an unknown organization");
  }
  const owned = (row, kind, code) => {
    if (refs[kind].get(code)?.organization !== row.organization)
      problems.push(`${row.referenceCode} refers to ${code} outside its organization`);
  };
  for (const row of [...d.voyages, ...d.shipments]) {
    owned(row, "ports", row.origin); owned(row, "ports", row.destination);
    if (row.plannedDepartureMinutes >= row.plannedArrivalMinutes) problems.push(row.referenceCode + " arrives before it departs");
  }
  for (const row of d.voyages) owned(row, "vessels", row.vessel);
  for (const row of d.shipments) {
    if (row.container) owned(row, "containers", row.container);
    if (row.voyage) owned(row, "voyages", row.voyage);
  }
  for (const event of d.events) if (!event.id.startsWith("SIM-")) problems.push(event.id + " is not labelled simulated");
  for (const org of orgs) {
    const listed = d.shipments.filter(x => x.organization === org).map(x => x.referenceCode).sort().join();
    if (Object.keys(d.expected[org].shipments).sort().join() !== listed) problems.push(org + " expected shipments differ from the dataset");
  }
  return problems;
}

export const at = (anchor, minutes) =>
  new Date(Date.parse(anchor) + minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
export const minutesFrom = (anchor, instant) => Math.round((Date.parse(instant) - Date.parse(anchor)) / 60_000);

// Whole UTC days around the anchor, so a load that crosses midnight still falls inside the window.
export function kpiWindow(anchor) {
  const day = Date.parse(anchor.slice(0, 10) + "T00:00:00Z");
  const iso = value => new Date(value).toISOString().replace(".000Z", "Z");
  return { fromUtc: iso(day), beforeUtc: iso(day + 2 * 86_400_000) };
}
