// Host-only checks of the G21 fixture, oracle and evaluator. No container, no timing.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import * as fx from "./fixture.mjs";
import { evaluate, markdown, percentile, searchSamplesPerRound, summarize, T1_CLASSES } from "./evaluate.mjs";
import { CLAIM, CLAIM_INDEX, summarizePlan } from "./plans.mjs";
import { Pool } from "./pool.mjs";
import { parseStats } from "./stack.mjs";

const read = name => fs.readFileSync(new URL("../../" + name, import.meta.url), "utf8");
const flat = text => text.replace(/\s+/g, " ");
const rehearsal = fx.workload.profiles.rehearsal, model = fx.buildDataset(rehearsal.dataset);

// ---- fixture and oracle
test("the same workload always yields the same fixture, and a changed row changes its hash", () => {
  const first = fx.fixtureHash(model), second = fx.fixtureHash(fx.buildDataset(rehearsal.dataset));
  assert.equal(first.sha256, second.sha256);
  const other = fx.fixtureHash(fx.buildDataset({ ...rehearsal.dataset, historyEvents: rehearsal.dataset.historyEvents - 1 }));
  assert.notEqual(first.sha256, other.sha256);
  const total = Object.values(rehearsal.dataset.tenants).reduce((a, b) => a + b, 0) + (rehearsal.dataset.eventTenants + 1) * rehearsal.dataset.eventShipmentsPerTenant;
  assert.equal(first.tables.shipments.rows, total);
});

test("expected pages obey every filter, the id order, the page size and the next-page flag", () => {
  const tenant = model.tenants.T1;
  for (const q of fx.buildQueries(model, 3)) {
    const rows = model.tenants[q.tag].rows.filter(fx.matcher(q.tag, q.filter, model.dataset.voyages)).sort((a, b) => a.id < b.id ? -1 : 1);
    q.want.forEach((page, p) => assert.equal(page.rows, rows.slice(p * q.limit, (p + 1) * q.limit).length, q.cls));
  }
  const [a, b] = fx.expectedPages(model, "T1", { workflowStatus: "Booked" }, 25, 2);
  assert.notEqual(a.digest, b.digest);
  assert.ok(tenant.rows.some(s => s.recordStatus === "Archived"));
  assert.ok(!fx.matcher("T1", {}, 30)(tenant.rows.find(s => s.recordStatus === "Archived")), "archived rows need an explicit status");
});

test("a response digest changes with any field, order, missing row or next-page flag", () => {
  const filter = { workflowStatus: "Booked" }, want = fx.expectedPages(model, "T1", filter)[0];
  const rows = model.tenants.T1.sorted.filter(fx.matcher("T1", filter, 30)).slice(0, 25);
  const at = ms => ms === null ? null : new Date(ms).toISOString();
  const body = () => ({ nextCursor: "x", shipments: rows.map(s => ({ id: s.id, organizationId: fx.orgId("T1"), referenceCode: s.referenceCode, externalReference: s.externalReference,
    displayName: s.displayName, originPortId: s.originPortId, destinationPortId: s.destinationPortId, plannedDepartureAtUtc: at(s.depart), plannedArrivalAtUtc: at(s.arrive),
    workflowStatus: s.workflowStatus, recordStatus: s.recordStatus, sourceKind: "Synthetic", version: 1, createdAtUtc: at(s.created), updatedAtUtc: at(s.updated), archivedAtUtc: at(s.archived) })) });
  assert.equal(fx.responseDigest(body()), want.digest);
  for (const change of [b => { b.shipments[3].displayName += " "; }, b => { b.shipments.reverse(); }, b => { b.shipments.pop(); }, b => { b.nextCursor = null; },
    b => { b.shipments[0].organizationId = fx.orgId("T2"); }, b => { b.shipments[7].plannedDepartureAtUtc = at(0); }]) {
    const changed = body(); change(changed);
    assert.notEqual(fx.responseDigest(changed), want.digest);
  }
});

test("the full export classes stay on the intended side of the 5,000 row limit", () => {
  // Counted from the generator's own rule instead of building 170,000 rows here.
  const count = predicate => { let n = 0; for (let i = 1; i <= fx.workload.profiles.full.dataset.tenants.T1; i++) if (predicate(i)) n++; return n; };
  assert.equal(count(i => i % 24 === 0), fx.workload.limits.exportRows);
  const medium = fx.expectedCsv(model, "T1", fx.EXPORT_CLASSES.medium.filter);
  assert.ok(medium.rows > 0 && medium.csv.startsWith('"Shipment ID","Reference Code"') && medium.csv.endsWith("\r\n"));
});

test("every batch names its one correct outcome and projections follow the latest event", () => {
  const list = fx.eventBatch(model, "default", "E01", 40);
  assert.equal(list.filter(e => e.want === "NeedsReconciliation||").length, 4);
  assert.equal(new Set(list.map(e => e.receipt)).size, 40);
  const e = list[0], projected = fx.expectedProjections(list), id = e.want.split("|")[2];
  const mine = list.filter(x => x.want.endsWith(id)), last = mine.reduce((a, b) => b.occurred > a.occurred ? b : a);
  assert.equal(projected.get(id), `${last.eventCode === "GTIN" ? "EquipmentIn" : "EquipmentOut"}|${mine.length}|1|${last.sourceEventId}`);
  assert.throws(() => fx.eventBatch(model, "unknown", "E01", 1), /Unknown event batch/);
});

// ---- statistics and helpers
test("percentiles are nearest rank over all samples", () => {
  const values = Array.from({ length: 200 }, (_, i) => 200 - i);
  assert.deepEqual([percentile(values, 0.5), percentile(values, 0.95), percentile(values, 0.99), percentile([], 0.95)], [100, 190, 198, null]);
  assert.equal(summarize([1, 2, 3, 1000]).max, 1000);
});

test("container statistics are parsed and an unreadable line is dropped", () => {
  const line = (mem, cpu) => JSON.stringify({ Name: "ho-m21-api-1", MemUsage: mem, CPUPerc: cpu, BlockIO: "0B / 0B" });
  const parsed = parseStats([line("1.5GiB / 7.6GiB", "12.5%"), line("-- / --", "--")].join("\n"));
  assert.deepEqual(parsed.map(p => [p.name, p.mib, p.cpu]), [["api", 1536, 12.5]]);
});

test("the user pool never exceeds a user's budget in any window or runs one user twice at once", async () => {
  let clock = 0; const sent = { a: [], b: [] };
  const pool = new Pool(["a", "b"], { budget: 5, windowMs: 100, now: () => clock, sleep: async ms => { clock += ms; } });
  await Promise.all(Array.from({ length: 6 }, async () => { for (let i = 0; i < 8; i++) {
    const m = await pool.take(i % 4 === 0 ? 2 : 1); assert.equal(m.running ?? false, false); m.running = true;
    for (let n = i % 4 === 0 ? 2 : 1; n > 0; n--) sent[m.session].push(clock);
    clock += 1; await null; m.running = false; pool.release(m);
  } }));
  assert.equal(sent.a.length + sent.b.length, 60);
  for (const times of Object.values(sent)) for (const from of times) assert.ok(times.filter(t => t >= from && t < from + 100).length <= 5);
  await assert.rejects(pool.reserve(11), /cannot send 11 requests/);
  await pool.reserve(10); assert.equal(pool.available(), 10);
});

test("the full plan has enough distinct users for every block inside the request limits", () => {
  const p = fx.workload.profiles.full, l = fx.workload.limits, total = Object.values(p.users).reduce((a, b) => a + b, 0);
  assert.ok(p.queriesPerUserPerMinute < l.shipmentQueriesPerUserPerMinute && p.queriesPerUserPerMinute < l.apiPerUserPerMinute);
  for (const [tag, users] of Object.entries(p.users)) {
    const requests = Object.values(fx.SEARCH_CLASSES).filter(d => d[0] === tag).reduce((n, d) => n + (d[3] ?? 1), 0) * p.search.perClassPerRound;
    assert.ok(requests <= users * p.queriesPerUserPerMinute, tag);
  }
  assert.ok(Math.max(p.ladder.requestsPerLevel, 900) <= total * p.queriesPerUserPerMinute);
  assert.ok(total >= Math.max(...p.ladder.levels) && total >= p.export.users);
});

// ---- product drift: the harness must measure what the product ships
test("the explained claim statement, index and limits match the product source", () => {
  assert.ok(flat(read("src/HarborOps.Infrastructure/Integrations/TrackingWorkStore.cs")).includes(flat(CLAIM)));
  assert.ok(read("src/HarborOps.Infrastructure/Persistence/Migrations/20261225130000_M21TrackingClaimOrder.cs").includes(`CREATE INDEX ${CLAIM_INDEX} ON tracking_inbox_work_items`));
  const compose = read("compose.g21.verify.yaml"), l = fx.workload.limits;
  for (const [key, value] of Object.entries({ TrackingWorker__BatchSize: l.workerBatch, TrackingWorker__Concurrency: l.workerConcurrency, TrackingWorker__LeaseSeconds: 60, TrackingWorker__MaxAttempts: 5 }))
    assert.ok(compose.includes(`${key}: "${value}"`), key);
  assert.ok(compose.includes(`HARBOROPS_G21_WORKER_POLL_MS:-${l.workerPollDefaultMs}`));
  const full = fx.workload.profiles.full;
  assert.equal(full.pendingLimit, l.unresolvedPerTenant);
  assert.ok(60000 / full.export.tickMs < l.exportPerUserPerMinute);
  assert.ok(full.intake.perMinute < l.intakePerPeerPerMinute && full.intake.perMinute / full.dataset.eventTenants < l.intakePerSourcePerMinute);
});

test("a plan summary reports buffers and every node", () => {
  const plan = [{ "Execution Time": 2, Plan: { "Node Type": "Limit", "Shared Hit Blocks": 3, "Shared Read Blocks": 1, Plans: [{ "Node Type": "Index Scan", "Index Name": "i" }] } }];
  assert.deepEqual(summarizePlan(plan), { buffers: 4, executionMs: 2, nodes: ["Limit", "Index Scan i"] });
});

// ---- evaluator: a complete good run passes, each single defect fails its own criterion
function goodRun(profile) {
  const plan = fx.workload.profiles[profile], samples = [], events = [], resources = [], T = 1_000_000;
  const classes = Object.entries(fx.SEARCH_CLASSES).map(([cls, d]) => [cls, d[3] ?? 1]);
  const sample = (stage, cls, extra = {}) => samples.push({ stage, warmup: false, round: 1, cls, status: 200, wantStatus: 200, got: "d", want: "d", ms: 40, t0: T + samples.length * 5, bytes: 10, ...extra });
  const s = plan.search;
  for (const [cls, pages] of classes) {
    for (let i = 0; i < s.warmupPerClass * pages; i++) sample("search", cls, { warmup: true, round: 0 });
    for (let r = 1; r <= s.rounds; r++) for (let i = 0; i < s.perClassPerRound * pages; i++) sample("search", cls, { round: r });
  }
  for (const level of plan.ladder.levels) for (let i = 0; i < plan.ladder.requestsPerLevel; i++) sample("ladder", T1_CLASSES[i % T1_CLASSES.length], { round: level });
  for (const [cls, pages] of classes.filter(([c]) => T1_CLASSES.includes(c))) for (let i = 0; i < plan.mixed.searchPerClass * pages; i++) sample("mixed", cls);
  for (let i = 0; i < plan.export.users * plan.export.ticks; i++) {
    const cls = plan.export.pattern[i % 5];
    sample("export", cls, cls === "over" ? { status: 413, wantStatus: 413, got: "export_row_limit", want: "export_row_limit" } : {});
  }
  for (let i = 0; i < plan.intake.newEvents; i++) sample("intake", "new", { status: 202, wantStatus: 202 });
  for (let i = 0; i < plan.intake.replays; i++) sample("intake", "replay", { status: 202, wantStatus: 202 });
  const n = plan.dataset.eventTenants;
  const batch = (name, count, tags, step) => { for (let i = 0; i < count; i++) { const at = T + Math.floor(i / tags) * step;
    events.push({ batch: name, tag: "E" + i % tags, got: "Processed|c|s", want: "Processed|c|s", effects: 1, timeline: 1, recoveries: name === "crash" && i < 4 ? 1 : 0, claimedAt: at + i % tags, finishedAt: at + i % tags + 20, receivedAt: T - 1000 }); } };
  batch("default", plan.drainDefault.eventsPerTenant * n, n, 2000); batch("fast", plan.drainFast.eventsPerTenant * n, n, 250);
  batch("crash", plan.crash.eventsPerTenant * n, n, 250); batch("mixed", plan.mixed.events, 1, 120); batch("intake", plan.intake.newEvents, n, 2000);
  batch("deep", plan.deep.process, 1, 130);
  for (const name of ["postgres", "api", "worker"]) for (let i = 0; i < 6; i++) resources.push({ name, at: T + i * 5000, mib: 200, cpu: 30 });
  return { profile, samples, events, resources, stages: [{ name: "search", startedAt: T, endedAt: T + 25000, seconds: 25 }],
    facts: { idle: { pass: true }, mixedPendingAtEnd: 5, exportAuditRows: samples.filter(x => x.stage === "export" && x.status === 200).length, deepOrderViolations: 0,
      capacity: { unresolved: plan.pendingLimit, status: 503, code: "intake_capacity_exceeded", stored: 0, afterStatus: 202 }, leasedAtKill: 4, deadLetters: 0,
      projection: { shipments: plan.projection.minimumShipments, wrong: 0, seconds: plan.projection.minimumShipments / 3 },
      plans: { claim: { before: { buffers: 900 }, after: { buffers: 5, nodes: ["Limit", "LockRows", "Index Scan " + CLAIM_INDEX] } } }, unexpectedRestarts: 0, oomKilled: 0 } };
}

test("a complete, correct and fast run passes; a rehearsal never reports a performance pass", () => {
  const full = evaluate(goodRun("full"));
  assert.deepEqual([full.result, full.failed], ["PASS", []]);
  assert.equal(full.report.ladderCeiling, 32);
  assert.match(markdown(full), /# G21 full run: PASS/);
  const small = evaluate(goodRun("rehearsal"));
  assert.equal(small.result, "REHEARSAL_FUNCTIONAL_PASS");
  assert.match(markdown(small), /No number below is a performance result/);
});

const first = (run, stage, cls) => run.samples.find(s => s.stage === stage && !s.warmup && (!cls || s.cls === cls));
const drop = (run, item, list = "samples") => run[list].splice(run[list].indexOf(item), 1);
const DEFECTS = [
  ["a missing measured search sample", ["S1", "S2"], r => drop(r, first(r, "search"))],
  ["one failed search request", ["S3"], r => { first(r, "search").status = 503; }],
  ["one failed warm-up request", ["S3"], r => { r.samples.find(s => s.warmup).status = 500; }],
  ["one fast wrong search page", ["S4"], r => { Object.assign(first(r, "search"), { got: "other", ms: 1 }); }],
  ["a sample without an expected value", ["S4"], r => { Object.assign(first(r, "search"), { got: undefined, want: undefined }); }],
  ["a slow single class", ["S7"], r => { for (const s of r.samples) if (s.stage === "search" && s.cls === "text-miss") s.ms = 600; }],
  ["a slow single round", ["S6"], r => { let n = 0; for (const s of r.samples) if (s.stage === "search" && s.round === 2 && n++ % 12 === 0) s.ms = 700; }],
  ["a p95 of exactly the limit", ["S5"], r => { for (const s of r.samples) if (s.stage === "search") s.ms = 500; }],
  ["one rate limited search request", ["S3", "S8"], r => { first(r, "search").status = 429; }],
  ["one rate limited ladder request", ["S8"], r => { first(r, "ladder").status = 429; }],
  ["one rate limited export", ["X1", "S8"], r => { first(r, "export", "max").status = 429; }],
  ["a wrong ladder page", ["L1"], r => { first(r, "ladder").got = "other"; }],
  ["search that outlasts the events beside it", ["M1"], r => { r.facts.mixedPendingAtEnd = 0; }],
  ["a missing export", ["X1"], r => drop(r, first(r, "export", "over"))],
  ["an export with one wrong byte", ["X2"], r => { first(r, "export", "max").got = "other"; }],
  ["an oversize export that is served", ["X1"], r => { Object.assign(first(r, "export", "over"), { status: 200 }); }],
  ["a slow maximum export", ["X3"], r => { for (const s of r.samples) if (s.stage === "export" && s.cls === "max") s.ms = 6000; }],
  ["an export without its audit record", ["X5"], r => { r.facts.exportAuditRows--; }],
  ["a lost event", ["E-fast1"], r => drop(r, r.events.find(e => e.batch === "fast"), "events")],
  ["an event resolved to the wrong shipment", ["E-default1"], r => { r.events.find(e => e.batch === "default").got = "Processed|c|other"; }],
  ["a duplicate effect", ["E-crash2"], r => { r.events.find(e => e.batch === "crash").effects = 2; }],
  ["a missing timeline entry", ["E-intake2"], r => { r.events.find(e => e.batch === "intake").timeline = 0; }],
  ["slow event processing", ["E1"], r => { for (const e of r.events) if (e.batch === "fast") e.finishedAt = e.claimedAt + 1500; }],
  ["a skipped backlog item", ["E4"], r => { r.facts.deepOrderViolations = 1; }],
  ["a cap that is not enforced", ["E6"], r => { r.facts.capacity.status = 202; }],
  ["a refused event that was stored", ["E6"], r => { r.facts.capacity.stored = 1; }],
  ["a lease that was never recovered", ["E7"], r => { r.events.find(e => e.batch === "crash" && e.recoveries).recoveries = 0; }],
  ["a kill that hit no lease", ["E7"], r => { r.facts.leasedAtKill = 0; }],
  ["a dead letter", ["E8"], r => { r.facts.deadLetters = 1; }],
  ["a refused intake request", ["I1"], r => { first(r, "intake", "new").status = 429; }],
  ["a redelivery with a new receipt", ["I2"], r => { first(r, "intake", "replay").got = "other"; }],
  ["a wrong projection", ["P1"], r => { r.facts.projection.wrong = 1; }],
  ["an index that does not help", ["Q1"], r => { r.facts.plans.claim.after.buffers = 900; }],
  ["an index that is read but still sorted", ["Q1"], r => { r.facts.plans.claim.after.nodes.push("Sort"); }],
  ["missing claim plans", ["Q1"], r => { r.facts.plans = {}; }],
  ["missing resource samples", ["R1"], r => { r.resources = r.resources.filter(x => x.name !== "postgres" || x.at > 1e9).concat({ name: "postgres", at: 1, mib: 1, cpu: 1 }); }],
  ["memory above its limit", ["R-worker"], r => { r.resources.find(x => x.name === "worker").mib = 600; }],
  ["a container killed for memory", ["R2"], r => { r.facts.oomKilled = 1; }]
];
for (const [name, ids, spoil] of DEFECTS) test("fails on " + name, () => {
  const run = goodRun("full"); spoil(run);
  const verdict = evaluate(run);
  assert.equal(verdict.result, "FAIL");
  for (const id of ids) assert.ok(verdict.failed.includes(id), `${id} not in ${verdict.failed}`);
});

test("a machine that was not idle cannot pass, and a functional defect fails a rehearsal too", () => {
  const busy = goodRun("full"); busy.facts.idle.pass = false;
  assert.equal(evaluate(busy).result, "FAIL");
  const broken = goodRun("rehearsal"); first(broken, "search").got = "other";
  assert.equal(evaluate(broken).result, "REHEARSAL_FAILED");
  const slow = goodRun("rehearsal"); for (const s of slow.samples) s.ms = 900;
  assert.equal(evaluate(slow).result, "REHEARSAL_FUNCTIONAL_PASS");
  assert.equal(searchSamplesPerRound(1), 19);
});
