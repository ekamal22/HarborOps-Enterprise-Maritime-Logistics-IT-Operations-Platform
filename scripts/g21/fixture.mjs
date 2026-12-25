// Deterministic synthetic dataset and independent oracle for the G21 benchmarks.
// Nothing here reads the clock, the environment or a random source: the same workload definition always
// yields byte-identical COPY streams, so the fixture hash identifies the dataset.
// Expected search, export and event results are computed in this file from the generated rows. They never
// come from the database under test, so a fast wrong answer cannot agree with them.
import crypto from "node:crypto";
import fs from "node:fs";

export const workload = JSON.parse(fs.readFileSync(new URL("./workload.json", import.meta.url), "utf8"));

const DAY = 86_400_000, HOUR = 3_600_000;
const EPOCH = Date.UTC(2025, 0, 1);
const CREATED = Date.UTC(2026, 0, 15, 8);
const ASSIGNED_FROM = Date.UTC(2026, 9, 1);
const ASSIGNED_CLOSED = Date.UTC(2026, 9, 31);
const EVENT_BASE = Date.UTC(2026, 10, 1);
const RECEIVED_BASE = Date.UTC(2026, 11, 1);
const NAMES = ["Alpha", "Bravo", "Cargo", "Delta", "Echo", "Foxtrot"];
export const PROFILE = "tnt-2.2-harborops-v1";
export const POLICY = "m9-reference-v1";

export const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
export function uuid(...parts) {
  const h = crypto.createHash("sha256").update([workload.seed, ...parts].join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
// Deterministic pick in [0, n), independent of evaluation order.
export const pick = (n, ...parts) =>
  Number(BigInt("0x" + sha256([workload.seed, "pick", ...parts].join("|")).slice(0, 12)) % BigInt(n));

const iso = ms => ms === null ? null : new Date(ms).toISOString();
const pad = (value, width) => String(value).padStart(width, "0");
// .NET round-trip formats used by the CSV export and by the M8 canonical payload.
const dotnetOffset = ms => ms === null ? null : iso(ms).replace("Z", "0000+00:00");
const dotnetUtc = ms => iso(ms).replace("Z", "0000Z");

export const orgId = tag => uuid("org", tag);
export const fixtureUser = uuid("user", "fixture");
export const portId = (tag, p) => uuid("port", tag, p);
export const voyageId = (tag, v) => uuid("voyage", tag, v);
export const sourceId = tag => uuid("source", tag);
export const credentialId = tag => uuid("credential", tag);
export const containerId = (tag, n) => uuid("container", tag, n);
export const containerCode = (tag, n) => `SYN-BOX-${tag}${pad(n, 6)}`;

export function shipment(tag, n, ports) {
  const h = n % 100;
  const depart = EPOCH + ((n * 7919) % 730) * DAY + ((n * 31) % 24) * HOUR;
  const from = (n * 13) % ports;
  const referenceCode = `G21-${tag}-${pad(n, 7)}`;
  const externalReference = n % 2 === 0 ? `EXT/${tag}/${n}` : null;
  const displayName = `${NAMES[n % 6]} consignment ${n}${n % 24 === 0 ? " zephyr5k" : ""}`;
  return {
    id: uuid("shipment", tag, n), n, referenceCode, externalReference, displayName,
    text: `${referenceCode}\n${externalReference ?? ""}\n${displayName}`.toLowerCase(),
    originPortId: portId(tag, 1 + from),
    destinationPortId: portId(tag, 1 + (from + 1 + n % (ports - 2)) % ports),
    depart, arrive: depart + (2 + n % 28) * DAY,
    workflowStatus: h < 30 ? "Draft" : h < 60 ? "Booked" : h < 80 ? "InTransit" :
      h < 90 ? "Arrived" : h < 97 ? "Completed" : "Cancelled",
    recordStatus: h >= 92 ? "Archived" : "Active",
    created: CREATED + n * 1000, updated: CREATED + n * 1000 + 250,
    archived: h >= 92 ? CREATED + n * 1000 + 250 : null
  };
}

export function eventTags(dataset) {
  return Array.from({ length: dataset.eventTenants }, (_, i) => "E" + pad(i + 1, 2));
}

export function buildDataset(dataset) {
  const tenants = {};
  const add = (tag, count) => {
    const rows = [];
    for (let n = 1; n <= count; n++) rows.push(shipment(tag, n, dataset.ports));
    tenants[tag] = { tag, org: orgId(tag), rows, sorted: [...rows].sort((a, b) => a.id < b.id ? -1 : 1) };
  };
  for (const [tag, count] of Object.entries(dataset.tenants)) add(tag, count);
  for (const tag of [...eventTags(dataset), "D1"]) add(tag, dataset.eventShipmentsPerTenant);
  return { dataset, tenants };
}

// Containers with a current assignment, in shipment order. Cancelled or archived shipments have none, so
// an event resolves only against an Active shipment.
export function trackedShipments(model, tag) {
  const limit = tag === "T1" ? model.dataset.trackedShipmentsT1 : model.dataset.eventShipmentsPerTenant;
  const tenant = model.tenants[tag];
  return tenant.tracked ??= tenant.rows.filter(s => s.recordStatus === "Active").slice(0, limit);
}

const copyValue = v => v === null || v === undefined ? "\\N" : String(v);
const line = values => values.map(copyValue).join("\t") + "\n";
export const COPY = {
  users: "id,email,normalized_email,display_name,status,security_version,created_at_utc",
  organizations: "id,slug,display_name,status,version,created_at_utc,updated_at_utc",
  ports: "id,organization_id,reference_code,name,country_code,status,source_kind,version,created_at_utc,updated_at_utc",
  vessels: "id,organization_id,reference_code,name,status,source_kind,version,created_at_utc,updated_at_utc",
  voyages: "id,organization_id,reference_code,vessel_id,origin_port_id,destination_port_id,voyage_status,record_status,source_kind,version,created_at_utc,updated_at_utc",
  shipments: "id,organization_id,reference_code,external_reference,display_name,origin_port_id,destination_port_id,planned_departure_at_utc,planned_arrival_at_utc,workflow_status,record_status,source_kind,version,created_at_utc,updated_at_utc,archived_at_utc,changed_by_user_id",
  shipment_voyage_assignments: "id,organization_id,shipment_id,voyage_id,starts_at_utc,ends_at_utc,version,created_at_utc,updated_at_utc,created_by_user_id,closed_by_user_id",
  containers: "id,organization_id,reference_code,identifier_kind,container_identifier,equipment_type,record_status,source_kind,version,created_at_utc,updated_at_utc",
  shipment_container_assignments: "id,organization_id,shipment_id,container_id,starts_at_utc,version,created_at_utc,updated_at_utc,created_by_user_id",
  integration_sources: "id,organization_id,source_code,display_name,status,capability,version,created_at_utc,updated_at_utc",
  tracking_inbox_receipts: "id,organization_id,source_id,credential_id,profile,source_event_id,canonical_digest,canonical_payload_utf8,received_at_utc,correlation_id",
  tracking_accepted_events: "id,receipt_id,organization_id,source_id,event_family,event_code,classifier,external_schema_version,occurred_at_utc,equipment_reference,raw_payload_utf8,canonical_payload",
  tracking_inbox_work_items: "receipt_id,organization_id,source_id,state,attempt_count,created_at_utc,updated_at_utc,lease_epoch,available_at_utc,completed_at_utc,resolution_kind",
  tracking_processing_effects: "receipt_id,organization_id,source_id,resolution_kind,resolution_policy,container_id,shipment_id,resolved_at_utc",
  tracking_work_attempt_events: "id,receipt_id,organization_id,source_id,generation,attempt_count,lease_epoch,event_kind,occurred_at_utc"
};

// Voyage assignment rule: two in five shipments sit on an open assignment, one in five on a closed one.
export const openVoyage = (tag, s, voyages) => s.n % 5 < 2 ? voyageOf(tag, s, voyages) : null;
const voyageOf = (tag, s, voyages) => voyageId(tag, 1 + Math.floor(s.n / 5) % voyages);

export function* referenceRows(model) {
  const { dataset, tenants } = model;
  const at = iso(CREATED);
  yield ["users", line([fixtureUser, "g21-fixture@example.test", "G21-FIXTURE@EXAMPLE.TEST", "G21 Fixture", "Active", 1, at])];
  for (const { tag, org } of Object.values(tenants))
    yield ["organizations", line([org, "g21-" + tag.toLowerCase(), "G21 Tenant " + tag, "Active", 1, at, at])];
  for (const { tag, org } of Object.values(tenants)) {
    for (let p = 1; p <= dataset.ports; p++)
      yield ["ports", line([portId(tag, p), org, `G21P-${tag}-${pad(p, 3)}`, "Benchmark port " + p, "US", "Active", "Synthetic", 1, at, at])];
    yield ["vessels", line([uuid("vessel", tag), org, "G21V-" + tag, "Benchmark vessel", "Active", "Synthetic", 1, at, at])];
    yield ["integration_sources", line([sourceId(tag), org, "g21_source", "Benchmark source " + tag, "Active", "tracking_event_validate", 1, at, at])];
  }
  for (const tag of Object.keys(dataset.tenants)) {
    const org = tenants[tag].org;
    for (let v = 1; v <= dataset.voyages; v++)
      yield ["voyages", line([voyageId(tag, v), org, `G21Y-${tag}-${pad(v, 4)}`, uuid("vessel", tag),
        portId(tag, 1 + v % dataset.ports), portId(tag, 1 + (v + 7) % dataset.ports), "Planned", "Active", "Synthetic", 1, at, at])];
  }
  for (const { tag, org, rows } of Object.values(tenants))
    for (const s of rows)
      yield ["shipments", line([s.id, org, s.referenceCode, s.externalReference, s.displayName, s.originPortId,
        s.destinationPortId, iso(s.depart), iso(s.arrive), s.workflowStatus, s.recordStatus, "Synthetic", 1,
        iso(s.created), iso(s.updated), iso(s.archived), fixtureUser])];
  for (const tag of Object.keys(dataset.tenants))
    for (const s of tenants[tag].rows) {
      if (s.n % 5 > 2) continue;
      const closed = s.n % 5 === 2;
      yield ["shipment_voyage_assignments", line([uuid("va", tag, s.n), tenants[tag].org, s.id,
        voyageOf(tag, s, dataset.voyages), iso(ASSIGNED_FROM), closed ? iso(ASSIGNED_CLOSED) : null,
        1, at, at, fixtureUser, closed ? fixtureUser : null])];
    }
  for (const tag of ["T1", ...eventTags(dataset), "D1"])
    for (const s of trackedShipments(model, tag)) {
      yield ["containers", line([containerId(tag, s.n), tenants[tag].org, `G21C-${tag}-${pad(s.n, 6)}`, "Synthetic",
        containerCode(tag, s.n), "Dry20", "Active", "Synthetic", 1, at, at])];
      yield ["shipment_container_assignments", line([uuid("ca", tag, s.n), tenants[tag].org, s.id, containerId(tag, s.n),
        iso(ASSIGNED_FROM), 1, at, at, fixtureUser])];
    }
}

export const COPY_ORDER = ["users", "organizations", "ports", "vessels", "integration_sources", "voyages", "shipments",
  "shipment_voyage_assignments", "containers", "shipment_container_assignments", "tracking_inbox_receipts",
  "tracking_accepted_events", "tracking_inbox_work_items", "tracking_processing_effects", "tracking_work_attempt_events"];

export function canonicalPayload(e) {
  return JSON.stringify({ canonicalVersion: "m8-canonical-v1", profile: PROFILE, sourceEventId: e.sourceEventId,
    eventFamily: "Equipment", eventCode: e.eventCode, classifier: "ACT", occurredAtUtc: dotnetUtc(e.occurred),
    equipmentReference: e.equipment, transportReference: null, externalSchemaVersion: "2.2.0" });
}
export const wirePayload = e => JSON.stringify({ sourceEventId: e.sourceEventId, eventFamily: "Equipment",
  eventCode: e.eventCode, classifier: "ACT", occurredAtUtc: iso(e.occurred).replace(".000Z", "Z"),
  equipmentReference: e.equipment, externalSchemaVersion: "2.2.0" });

// Equipment events for one tenant and one batch. Every unresolvedEvery-th event names a container that
// does not exist, so its only correct outcome is NeedsReconciliation.
export function eventBatch(model, batch, tag, count, first = 1) {
  const tracked = trackedShipments(model, tag);
  const every = model.dataset.unresolvedEvery;
  return Array.from({ length: count }, (_, offset) => {
    const i = first + offset;
    const unresolved = i % every === 0;
    const s = tracked[i % tracked.length];
    return {
      tag, batch, i, org: orgId(tag), source: sourceId(tag),
      receipt: uuid("receipt", batch, tag, i), event: uuid("event", batch, tag, i),
      sourceEventId: `g21:${batch}:${tag}:${i}`, eventCode: i % 2 ? "GTIN" : "GTOT",
      occurred: EVENT_BASE + batchNumber(batch) * DAY + i * 1000, received: RECEIVED_BASE + batchNumber(batch) * HOUR + i,
      equipment: unresolved ? containerCode("NONE" + tag, i) : containerCode(tag, s.n),
      want: unresolved ? "NeedsReconciliation||" : `Processed|${containerId(tag, s.n)}|${s.id}`
    };
  });
}
const BATCHES = ["history", "default", "fast", "deep", "topup", "crash", "mixed", "intake"];
export function batchNumber(batch) {
  const index = BATCHES.indexOf(batch);
  if (index < 0) throw new Error("Unknown event batch " + batch);
  return index;
}

const hex = text => "\\\\x" + Buffer.from(text).toString("hex");
function intakeRows(e) {
  const canonical = canonicalPayload(e);
  return [
    ["tracking_inbox_receipts", line([e.receipt, e.org, e.source, credentialId(e.tag), PROFILE, e.sourceEventId,
      "\\\\x" + sha256(canonical), hex(canonical), iso(e.received), sha256(e.receipt).slice(0, 32)])],
    ["tracking_accepted_events", line([e.event, e.receipt, e.org, e.source, "Equipment", e.eventCode, "ACT", "2.2.0",
      iso(e.occurred), e.equipment, hex(wirePayload(e)), canonical])]
  ];
}
export function* pendingRows(events) {
  for (const e of events) {
    yield* intakeRows(e);
    yield ["tracking_inbox_work_items", line([e.receipt, e.org, e.source, "Pending", 0, iso(e.received), iso(e.received),
      0, iso(e.received), null, null])];
  }
}
// Settled history gives the inbox, work and attempt tables a realistic size before any stage runs. Its
// shipments are never the tracked ones, so the projection stage counts only events a stage processed.
export function* historyRows(model) {
  const { historyEvents, historyShipments } = model.dataset;
  const active = model.tenants.T1.rows.filter(s => s.recordStatus === "Active");
  const tracked = trackedShipments(model, "T1");
  for (let i = 1; i <= historyEvents; i++) {
    const s = tracked[i % tracked.length], target = active[tracked.length + i % Math.min(historyShipments, active.length - tracked.length)];
    const e = { ...eventBatch(model, "history", "T1", 1, i)[0], equipment: containerCode("T1", s.n) };
    yield* intakeRows(e);
    const claimed = iso(e.received + 100), done = iso(e.received + 120);
    yield ["tracking_inbox_work_items", line([e.receipt, e.org, e.source, "Processed", 1, iso(e.received), done, 1,
      iso(e.received), done, "ReferenceResolved"])];
    yield ["tracking_processing_effects", line([e.receipt, e.org, e.source, "ReferenceResolved", POLICY,
      containerId("T1", s.n), target.id, done])];
    yield ["tracking_work_attempt_events", line([uuid("attempt", "claim", i), e.receipt, e.org, e.source, 0, 1, 1, "Claimed", claimed])];
    yield ["tracking_work_attempt_events", line([uuid("attempt", "done", i), e.receipt, e.org, e.source, 0, 1, 1, "Processed", done])];
  }
}

// Hashes every generated stream without keeping it. The combined value is the fixture hash.
export function fixtureHash(model) {
  const hashes = {}, rows = {};
  const take = ([table, text]) => {
    (hashes[table] ??= crypto.createHash("sha256")).update(text);
    rows[table] = (rows[table] ?? 0) + 1;
  };
  for (const row of referenceRows(model)) take(row);
  for (const row of historyRows(model)) take(row);
  const tables = Object.fromEntries(Object.keys(hashes).sort().map(table =>
    [table, { rows: rows[table], sha256: hashes[table].digest("hex") }]));
  return { version: workload.version, tables, sha256: sha256(JSON.stringify(tables)) };
}

// ---------------------------------------------------------------- oracle

// Compiles one filter into a predicate over generated rows.
export function matcher(tag, f, voyages) {
  const status = f.recordStatus ?? "Active", q = f.q?.toLowerCase();
  const range = (from, before) => from ? [Date.parse(from), Date.parse(before)] : null;
  const depart = range(f.plannedDepartureFromUtc, f.plannedDepartureBeforeUtc);
  const arrive = range(f.plannedArrivalFromUtc, f.plannedArrivalBeforeUtc);
  return s => (status === "All" || s.recordStatus === status) &&
    (!f.workflowStatus || s.workflowStatus === f.workflowStatus) &&
    (!f.originPortId || s.originPortId === f.originPortId) &&
    (!f.destinationPortId || s.destinationPortId === f.destinationPortId) &&
    (!depart || (s.depart >= depart[0] && s.depart < depart[1])) &&
    (!arrive || (s.arrive >= arrive[0] && s.arrive < arrive[1])) &&
    (!f.voyageId || openVoyage(tag, s, voyages) === f.voyageId) &&
    (!q || s.text.includes(q));
}
const tuple = (org, s) => [s.id, org, s.referenceCode, s.externalReference, s.displayName, s.originPortId,
  s.destinationPortId, s.depart, s.arrive, s.workflowStatus, s.recordStatus, "Synthetic", 1, s.created, s.updated, s.archived];
export const pageDigest = (tuples, more) => sha256(JSON.stringify([tuples, more]));

export function expectedPages(model, tag, filter, limit = 25, pages = 1) {
  const tenant = model.tenants[tag];
  const found = [], accepts = matcher(tag, filter, model.dataset.voyages);
  for (const s of tenant.sorted) {
    if (accepts(s)) found.push(s);
    if (found.length > limit * pages) break;
  }
  return Array.from({ length: pages }, (_, p) => {
    const rows = found.slice(p * limit, (p + 1) * limit);
    return { rows: rows.length, digest: pageDigest(rows.map(s => tuple(tenant.org, s)), found.length > (p + 1) * limit) };
  });
}
const time = value => value === null || value === undefined ? null : Date.parse(value);
export function responseDigest(json) {
  return pageDigest(json.shipments.map(s => [s.id, s.organizationId, s.referenceCode, s.externalReference, s.displayName,
    s.originPortId, s.destinationPortId, time(s.plannedDepartureAtUtc), time(s.plannedArrivalAtUtc), s.workflowStatus,
    s.recordStatus, s.sourceKind, s.version, time(s.createdAtUtc), time(s.updatedAtUtc), time(s.archivedAtUtc)]),
  typeof json.nextCursor === "string" && json.nextCursor.length > 0);
}

const CSV_HEAD = ["Shipment ID", "Reference Code", "External Reference", "Display Name", "Workflow Status", "Record Status",
  "Origin Port ID", "Destination Port ID", "Planned Departure UTC", "Planned Arrival UTC", "Created UTC", "Updated UTC"];
const cell = value => `"${(value ?? "").replaceAll('"', '""')}"`;
export function expectedCsv(model, tag, filter) {
  const rows = model.tenants[tag].sorted.filter(matcher(tag, filter, model.dataset.voyages));
  const body = [CSV_HEAD, ...rows.map(s => [s.id, s.referenceCode, s.externalReference, s.displayName, s.workflowStatus,
    s.recordStatus, s.originPortId, s.destinationPortId, dotnetOffset(s.depart), dotnetOffset(s.arrive),
    dotnetOffset(s.created), dotnetOffset(s.updated)])].map(r => r.map(cell).join(",") + "\r\n").join("");
  return { rows: rows.length, csv: body, sha256: sha256(body), bytes: Buffer.byteLength(body) };
}

// ---------------------------------------------------------------- queries

const windowFilter = (field, start, days) => ({
  [`planned${field}FromUtc`]: iso(start).replace(".000Z", "Z"),
  [`planned${field}BeforeUtc`]: iso(start + days * DAY).replace(".000Z", "Z")
});
const STATUSES = ["Draft", "Booked", "InTransit", "Arrived", "Completed"];
const some = (model, tag, cls, v) => {
  const rows = model.tenants[tag].rows;
  return rows[pick(rows.length, cls, tag, v)];
};
// FR-011 filters: identifiers, status, voyage, port and date, plus the adverse full-tenant text miss.
export const SEARCH_CLASSES = {
  "reference-exact": ["T1", (m, v) => { const s = some(m, "T1", "ref", v); return { q: v % 2 ? s.referenceCode.toLowerCase() : s.referenceCode, recordStatus: "All" }; }],
  "external-partial": ["T1", (m, v) => ({ q: "ext/t1/" + (10 + pick(80, "ext", v)) })],
  "text-broad": ["T1", (m, v) => ({ q: NAMES[v % 6] })],
  "text-selective": ["T1", (m, v) => ({ q: "zephyr5k", workflowStatus: STATUSES[v % 5] })],
  "text-miss": ["T1", (m, v) => ({ q: `nomatch${v}qzx` })],
  "workflow-status": ["T1", (m, v) => ({ workflowStatus: STATUSES[v % 5] })],
  "archived": ["T1", (m, v) => ({ recordStatus: "Archived", ...(v % 2 ? { workflowStatus: "Completed" } : {}) })],
  "all-limit-100": ["T1", (m, v) => ({ recordStatus: "All", ...(v % 2 ? { originPortId: portId("T1", 1 + pick(m.dataset.ports, "all", v)) } : {}) }), 100],
  "route": ["T1", (m, v) => { const s = some(m, "T1", "route", v); return { originPortId: s.originPortId, destinationPortId: s.destinationPortId }; }],
  "voyage": ["T1", (m, v) => ({ voyageId: voyageId("T1", 1 + pick(m.dataset.voyages, "voyage", v)) })],
  "departure-window": ["T1", (m, v) => windowFilter("Departure", EPOCH + pick(700, "dep", v) * DAY, 30)],
  "arrival-window": ["T1", (m, v) => windowFilter("Arrival", EPOCH + pick(700, "arr", v) * DAY, 7)],
  "combined": ["T1", (m, v) => ({ workflowStatus: "Booked", originPortId: some(m, "T1", "comb", v).originPortId, ...windowFilter("Departure", EPOCH + pick(700, "comb", v) * DAY, 30) })],
  "keyset": ["T1", (m, v) => ({ workflowStatus: STATUSES[v % 5] }), 25, 2],
  "t2-status": ["T2", (m, v) => ({ workflowStatus: STATUSES[v % 5] })],
  "t2-text-miss": ["T2", (m, v) => ({ q: `nomatch${v}qzx` })],
  "t3-text": ["T3", (m, v) => ({ q: NAMES[v % 6] })],
  "t3-route": ["T3", (m, v) => { const s = some(m, "T3", "route", v); return { originPortId: s.originPortId, destinationPortId: s.destinationPortId }; }]
};
export function buildQueries(model, variants) {
  const out = [];
  for (const [cls, [tag, make, limit = 25, pages = 1]] of Object.entries(SEARCH_CLASSES))
    for (let v = 0; v < variants; v++) {
      const filter = make(model, v);
      out.push({ cls, tag, variant: v, limit, pages, filter, want: expectedPages(model, tag, filter, limit, pages) });
    }
  return out;
}
export const EXPORT_CLASSES = {
  max: { filter: { q: "zephyr5k", recordStatus: "All" } },
  medium: { filter: { workflowStatus: "Booked", ...windowFilter("Departure", Date.UTC(2026, 2, 1), 30) } },
  over: { filter: { recordStatus: "All" }, refused: "export_row_limit" }
};
export const queryString = filter => new URLSearchParams(Object.entries(filter)).toString();

// ---------------------------------------------------------------- projections

// The projection each shipment must reach once the given events are processed. One container per shipment,
// so the state is the direction of the latest event.
export function expectedProjections(events) {
  const out = new Map();
  for (const e of events) {
    const [state, , shipmentId] = e.want.split("|");
    if (state !== "Processed") continue;
    const p = out.get(shipmentId) ?? { count: 0, occurred: -1 };
    p.count++;
    if (e.occurred > p.occurred) Object.assign(p, { occurred: e.occurred, last: e.sourceEventId, state: e.eventCode === "GTIN" ? "EquipmentIn" : "EquipmentOut" });
    out.set(shipmentId, p);
  }
  return new Map([...out].map(([id, p]) => [id, `${p.state}|${p.count}|1|${p.last}`]));
}
