#!/usr/bin/env node
// G21 performance and capacity run against a disposable compose stack (project ho-m21).
//   node scripts/g21/run.mjs --profile full|rehearsal --evidence <new directory on the evidence drive>
// "full" is the measurement: clean worktree, images built from HEAD, an idle machine. "rehearsal" checks
// that the harness works and never yields a performance verdict. --skip-build takes ready images from
// HARBOROPS_G21_{API,WORKER,POSTGRES}_IMAGE and is refused for the measurement.
// Every raw sample is written before it is judged. evaluate.mjs recomputes the verdict from the files.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import * as fx from "./fixture.mjs";
import { evaluate, markdown, readEvidence, T1_CLASSES } from "./evaluate.mjs";
import { claimPlans } from "./plans.mjs";
import { Pool } from "./pool.mjs";
import { API, PG, PROJECT, ROOT, WORKER, Session, busySince, copyRows, cpuTimes, docker, hashFile, holdLock, logsOf, one, rows, run, sealEvidence,
  sleep, sql, until } from "./stack.mjs";

const option = name => { const i = process.argv.indexOf("--" + name); return i < 0 ? undefined : process.argv[i + 1]; };
const profile = option("profile"), dir = option("evidence") && path.resolve(option("evidence"));
const plan = fx.workload.profiles[profile], skipBuild = process.argv.includes("--skip-build");
if (!plan || !dir) { console.error("Usage: node scripts/g21/run.mjs --profile full|rehearsal --evidence <new directory>"); process.exit(2); }
const measurement = plan.kind === "MEASUREMENT";
if (measurement && skipBuild) { console.error("The measurement builds its own images"); process.exit(2); }
if (fs.existsSync(dir)) { console.error("The evidence directory already exists; earlier attempts are kept"); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });

const limits = fx.workload.limits, model = fx.buildDataset(plan.dataset);
const eventTenants = fx.eventTags(plan.dataset);
const file = name => path.join(dir, name);
const append = name => record => fs.appendFileSync(file(name), JSON.stringify(record) + "\n");
const writeSample = append("samples.jsonl"), writeEvent = append("events.jsonl");
const save = (name, value) => fs.writeFileSync(file(name), typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n");
const say = text => { const line = `${new Date().toISOString()} ${text}`; console.log(line); fs.appendFileSync(file("run.log"), line + "\n"); };

// ---- secrets live in this process and the containers only
const secret = () => crypto.randomBytes(24).toString("base64url");
const revision = run("git", ["rev-parse", "HEAD"]);
const env = {
  HARBOROPS_SOURCE_SHA: revision, HARBOROPS_DB_PASSWORD: secret(), HARBOROPS_API_DB_PASSWORD: secret(),
  HARBOROPS_WORKER_DB_PASSWORD: secret(), HARBOROPS_G21_PROJECTOR_PASSWORD: secret(),
  HARBOROPS_M10_CORRECTION_PROOF_KEY: crypto.randomBytes(32).toString("base64"),
  HARBOROPS_M12_EXPORT_PROOF_KEY: crypto.randomBytes(32).toString("base64"),
  HARBOROPS_G21_PENDING_LIMIT: String(plan.pendingLimit)
};
const userPassword = "G21-" + secret();
const credentials = Object.fromEntries(Object.keys(model.tenants).map(tag => [tag, crypto.randomBytes(32)]));
const secretValues = () => [...Object.entries(env).filter(([k]) => /PASSWORD|KEY/.test(k)).map(([, v]) => v), userPassword,
  ...Object.values(credentials).map(b => b.toString("base64url"))];
const compose = (args, extra = {}, options = {}) => run("docker", ["compose", "-f", "compose.g21.verify.yaml", "--profile", "worker", ...args], { env: { ...env, ...extra }, ...options });

const facts = { idle: null, unexpectedRestarts: 0, oomKilled: 0, deadLetters: null, plans: {} };
const stages = [], started = Date.now();
let current = "start";
const status = state => save("status.json", { state, stage: current, pid: process.pid, profile, revision, startedAt: new Date(started).toISOString(),
  updatedAt: new Date().toISOString(), completed: stages.map(s => s.name) });
const saveRun = extra => save("run.json", { profile, revision, facts, stages, ...extra });
const database = () => one(`SELECT xact_commit,xact_rollback,blks_read,blks_hit,tup_returned,tup_fetched,temp_bytes,deadlocks FROM pg_stat_database WHERE datname='harborops'`);
async function stage(name, body) {
  current = name; status("running"); say("stage " + name);
  const before = database(), startedAt = Date.now();
  await body();
  const endedAt = Date.now(), after = database();
  stages.push({ name, startedAt, endedAt, seconds: (endedAt - startedAt) / 1000, database: Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]])) });
  saveRun(); status("running"); say(`stage ${name} finished in ${((endedAt - startedAt) / 1000).toFixed(1)} s`);
}

// ---- containers
function noteContainer(name) {
  const state = JSON.parse(docker("inspect", name, "--format", "{{json .}}"));
  facts.unexpectedRestarts += state.RestartCount;
  if (state.State.OOMKilled) facts.oomKilled++;
  fs.appendFileSync(file(name.replace(PROJECT + "-", "").replace(/-1$/, "") + ".log"), `--- ${current}\n${logsOf(name)}\n`);
}
async function startWorker(pollMs) {
  compose(["up", "-d", "--no-deps", "--force-recreate", "worker"], { HARBOROPS_G21_WORKER_POLL_MS: String(pollMs) }, { stdio: ["ignore", "pipe", "pipe"] });
  await until("the worker polls", () => logsOf(WORKER).includes("polling started"), 60000, 200);
}
function stopWorker() {
  if (docker("inspect", WORKER, "--format", "{{.State.Running}}") !== "true") facts.unexpectedRestarts++;
  compose(["stop", "worker"], {}, { stdio: ["ignore", "pipe", "pipe"] }); noteContainer(WORKER);
}
async function startApi(projector) {
  compose(["up", "-d", "--no-deps", "api"], { HARBOROPS_G21_PROJECTOR: String(projector) }, { stdio: ["ignore", "pipe", "pipe"] });
  const probe = new Session("probe");
  await until("the API is ready", async () => (await probe.request("GET", "/health/ready")).status === 200, 90000, 500);
}

// ---- sessions, paced below the login limit of 20 per five minutes and peer. Every session is a distinct user.
const logins = [], sessions = [], userCount = Object.values(plan.users).reduce((a, b) => a + b, 0);
const userEmail = n => `g21-user${n}@example.test`;
async function openSessions(count) {
  while (sessions.length < count) {
    const recent = logins.filter(t => Date.now() - t < 305000);
    if (recent.length >= limits.loginsPerPeerPerFiveMinutes - 2) { say("waiting for the login window"); await sleep(305000 - (Date.now() - recent[0])); continue; }
    const s = new Session("u" + (sessions.length + 1));
    logins.push(Date.now());
    await s.login(userEmail(sessions.length + 1), userPassword);
    sessions.push(s);
  }
}
const pool = list => new Pool(list, { budget: plan.queriesPerUserPerMinute, windowMs: 61000 });

// ---- search
const queries = Object.groupBy(fx.buildQueries(model, plan.search.variantsPerClass), q => q.cls);
const shuffled = (jobs, ...key) => jobs.map((job, i) => [fx.sha256([fx.workload.seed, ...key, i].join("|")), job]).sort((a, b) => a[0] < b[0] ? -1 : 1).map(x => x[1]);
const jobsFor = (classes, perClass, key, onePage = false) => shuffled(classes.flatMap(cls =>
  Array.from({ length: perClass }, (_, i) => ({ query: queries[cls][i % queries[cls].length], onePage }))), ...key);
const requestsOf = jobs => jobs.reduce((n, j) => n + (j.onePage ? 1 : j.query.pages), 0);
// A fixed number of slots works through one shuffled queue. Each slot borrows an idle user of the job's
// tenant who still has request budget. The budget for the whole block is reserved first, so the block
// never pauses. Bodies are judged after the last request, so checking never slows a timed request.
async function search(pools, jobs, concurrency, label) {
  for (const [tag, p] of Object.entries(pools)) await p.reserve(requestsOf(jobs.filter(j => j.query.tag === tag)));
  const taken = [], queue = [...jobs], delay = monitorEventLoopDelay({ resolution: 10 }); delay.enable();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (let job; (job = queue.shift());) {
      const { query, onePage } = job, pages = onePage ? 1 : query.pages, member = await pools[query.tag].take(pages); let cursor;
      for (let page = 0; page < pages; page++) {
        const text = fx.queryString({ ...query.filter, limit: query.limit, ...(cursor ? { cursor } : {}) });
        const r = await member.session.request("GET", `/api/v1/organizations/${fx.orgId(query.tag)}/shipments/search?${text}`);
        taken.push({ query, page, session: member.session.name, r });
        if (page + 1 < pages && r.status === 200) cursor = JSON.parse(r.body).nextCursor;
      }
      pools[query.tag].release(member);
    }
  }));
  delay.disable();
  facts.harnessLoopDelayP99Ms = Math.max(facts.harnessLoopDelayP99Ms ?? 0, delay.percentile(99) / 1e6);
  for (const { query, page, session, r } of taken) {
    let got = "HTTP " + r.status;
    if (r.status === 200) try { got = fx.responseDigest(JSON.parse(r.body)); } catch { got = "unreadable"; }
    writeSample({ stage: label.stage, warmup: label.warmup, round: label.round, cls: query.cls, variant: query.variant, page, session,
      status: r.status, wantStatus: 200, got, want: query.want[page].digest, ms: r.ms, t0: r.t0, bytes: r.body.length });
  }
}

// ---- events
const known = new Map();
const remember = list => { for (const e of list) known.set(e.sourceEventId, e); return list; };
const loadEvents = list => copyRows(fx.pendingRows(remember(list)));
const perTenant = (batch, count) => eventTenants.flatMap(tag => fx.eventBatch(model, batch, tag, count));
const orgList = tags => tags.map(t => `'${fx.orgId(t)}'`).join(",");
const unfinished = tags => Number(sql(`SELECT count(*) FROM tracking_inbox_work_items WHERE organization_id IN (${orgList(tags)}) AND state IN ('Pending','Leased','RetryWaiting')`));
const finished = tags => Number(sql(`SELECT count(*) FROM tracking_inbox_work_items WHERE organization_id IN (${orgList(tags)}) AND state NOT IN ('Pending','Leased','RetryWaiting')`));
const drain = (tags, seconds) => until("the backlog is empty", () => unfinished(tags) === 0, seconds * 1000, 1000);
const databaseEvents = batch => rows(`
  SELECT r.source_event_id AS id, w.state || '|' || COALESCE(fx.container_id::text,'') || '|' || COALESCE(fx.shipment_id::text,'') AS got,
    (SELECT count(*) FROM tracking_processing_effects x WHERE x.receipt_id=r.id) AS effects,
    (SELECT count(*) FROM shipment_tracking_timeline_entries x WHERE x.receipt_id=r.id) AS timeline,
    count(a.id) FILTER (WHERE a.event_kind='LeaseRecovered') AS recoveries, w.attempt_count AS attempts,
    extract(epoch FROM max(a.occurred_at_utc) FILTER (WHERE a.event_kind IN ('Claimed','LeaseRecovered')))*1000 AS claimed,
    extract(epoch FROM max(a.occurred_at_utc) FILTER (WHERE a.event_kind IN ('Processed','ReconciliationRequired')))*1000 AS finished,
    extract(epoch FROM r.received_at_utc)*1000 AS received
  FROM tracking_inbox_receipts r JOIN tracking_inbox_work_items w ON w.receipt_id=r.id
  LEFT JOIN tracking_processing_effects fx ON fx.receipt_id=r.id
  LEFT JOIN tracking_work_attempt_events a ON a.organization_id=r.organization_id AND a.receipt_id=r.id
  WHERE r.source_event_id LIKE 'g21:${batch}:%' GROUP BY r.id,w.receipt_id,fx.receipt_id`);
function recordEvents(batch) {
  const found = databaseEvents(batch);
  for (const r of found) {
    const e = known.get(r.id);
    writeEvent({ batch, id: r.id, tag: e?.tag ?? "unknown", n: e?.i ?? 0, got: r.got, want: e?.want ?? "", effects: r.effects, timeline: r.timeline,
      recoveries: r.recoveries, attempts: r.attempts, claimedAt: r.claimed, finishedAt: r.finished, receivedAt: r.received });
  }
  return found;
}

const connector = new Session("connector");
const submit = (e, session = connector) => session.request("POST", "/integrations/v1/tracking-events", { body: fx.wirePayload(e), headers: {
  Authorization: `Bearer hop_v1_${fx.credentialId(e.tag).replaceAll("-", "")}_${credentials[e.tag].toString("base64url")}`,
  "X-HarborOps-Tracking-Profile": fx.PROFILE } });
const jsonBody = r => { try { return JSON.parse(r.body); } catch { return {}; } };

// ---------------------------------------------------------------- run
async function preflight() {
  const windows = process.platform === "win32";
  const power = windows ? run("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Battery | Select-Object -First 1).BatteryStatus; powercfg /getactivescheme"]) : "not recorded";
  const foreign = docker("ps", "--format", "{{.Names}}").split("\n").filter(n => n && !n.startsWith(PROJECT + "-"));
  const before = cpuTimes(); await sleep(measurement ? 60000 : 2000);
  const cpu = busySince(before), freeGiB = os.freemem() / 2 ** 30, dirty = run("git", ["status", "--porcelain"]);
  const onBattery = windows && /^1\b/.test(power);
  const reasons = [foreign.length && "other containers run: " + foreign.join(","), cpu >= 10 && `CPU ${cpu.toFixed(1)}% busy before the start`,
    freeGiB < 2 && `only ${freeGiB.toFixed(1)} GiB free`, onBattery && "on battery", dirty && "worktree not clean"].filter(Boolean);
  facts.idle = { pass: reasons.length === 0, reasons, cpuBusyPct: cpu, freeGiB, foreign };
  save("environment.json", { revision, tree: run("git", ["rev-parse", "HEAD^{tree}"]), dirty, node: process.version, platform: os.version(), cpu: os.cpus()[0].model,
    threads: os.cpus().length, memoryGiB: os.totalmem() / 2 ** 30, power, docker: JSON.parse(docker("version", "--format", "{{json .Server}}")),
    engine: JSON.parse(docker("info", "--format", '{"cpus":{{.NCPU}},"memoryBytes":{{.MemTotal}},"os":{{json .OperatingSystem}}}')),
    files: Object.fromEntries(["compose.g21.verify.yaml", ...fs.readdirSync(path.join(ROOT, "scripts/g21")).map(f => "scripts/g21/" + f)].map(f => [f, hashFile(path.join(ROOT, f))])) });
  say(facts.idle.pass ? "the machine is idle" : "not idle: " + reasons.join("; "));
  if (measurement && !facts.idle.pass) throw new Error("The measurement needs an idle machine and a clean worktree");
}

function images() {
  if (!skipBuild) compose(["build"], {}, { stdio: ["ignore", "inherit", "inherit"] });
  const names = { api: process.env.HARBOROPS_G21_API_IMAGE ?? PROJECT + "-api:local",
    worker: process.env.HARBOROPS_G21_WORKER_IMAGE ?? PROJECT + "-worker:local", postgres: process.env.HARBOROPS_G21_POSTGRES_IMAGE ?? PROJECT + "-postgres:local" };
  const found = Object.fromEntries(Object.entries(names).map(([k, name]) => { const i = JSON.parse(docker("image", "inspect", name))[0];
    return [k, { name, id: i.Id, revision: i.Config.Labels?.["org.opencontainers.image.revision"] ?? null }]; }));
  save("images.json", found);
  if (measurement && Object.values(found).some(i => i.revision !== revision)) throw new Error("An image was not built from HEAD");
}

async function load() {
  const hash = fx.fixtureHash(model);
  save("fixture.json", { ...hash, profile, workload: plan });
  say("fixture " + hash.sha256);
  await copyRows(fx.referenceRows(model), { bypassTriggers: true });
  const day = 86400000, at = ms => new Date(Date.now() + ms).toISOString();
  sql(Object.keys(model.tenants).map(tag => `INSERT INTO integration_credentials (id,organization_id,source_id,secret_digest,key_version,not_before_utc,expires_at_utc,created_at_utc)
    VALUES ('${fx.credentialId(tag)}','${fx.orgId(tag)}','${fx.sourceId(tag)}','\\x${fx.sha256(credentials[tag])}','v1','${at(-40 * day)}','${at(20 * day)}','${at(-40 * day)}');`).join("\n"));
  await copyRows(fx.historyRows(model), { bypassTriggers: true });
  sql("VACUUM ANALYZE;");
  // The database must hold exactly the rows of the hashed fixture.
  for (const [table, { rows: want }] of Object.entries(hash.tables)) {
    const got = Number(sql(`SELECT count(*) FROM ${table}`));
    if (got !== want) throw new Error(`${table} holds ${got} rows, expected ${want}`);
  }
  save("indexes.json", rows("SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND (tablename='shipments' OR tablename LIKE 'tracking_%' OR tablename LIKE 'shipment_tracking_%') ORDER BY 1,2"));
  save("postgres-settings.json", rows("SELECT name,setting,unit,source FROM pg_settings WHERE name IN ('shared_buffers','work_mem','effective_cache_size','random_page_cost','max_connections','max_parallel_workers_per_gather','jit','fsync','synchronous_commit','server_version') ORDER BY 1"));
}

async function users() {
  for (let n = 1; n <= userCount; n++) {
    compose(["run", "--rm", "--no-deps", "-T", "migrator", "--account-cli", "provision", userEmail(n), "G21 User " + n], {}, { input: userPassword + "\n", stdio: ["pipe", "pipe", "pipe"] });
    sql(["T1", "T2", "T3"].map(tag => `INSERT INTO organization_memberships (id,organization_id,user_id,granted_by_user_id,role,status,version,created_at_utc,updated_at_utc)
      SELECT gen_random_uuid(),'${fx.orgId(tag)}',id,id,'Manager','Active',1,clock_timestamp(),clock_timestamp() FROM users WHERE email='${userEmail(n)}';`).join("\n"));
  }
}

let everyone;
async function searchStages() {
  const s = plan.search;
  await openSessions(userCount);
  const pools = {}; let next = 0;
  for (const [tag, count] of Object.entries(plan.users)) {
    const list = sessions.slice(next, next += count);
    for (const session of list) await session.select(fx.orgId(tag));
    pools[tag] = pool(list);
  }
  await stage("search", async () => {
    await search(pools, jobsFor(Object.keys(queries), s.warmupPerClass, ["warm"]), s.concurrency, { stage: "search", warmup: true, round: 0 });
    for (let round = 1; round <= s.rounds; round++) await search(pools, jobsFor(Object.keys(queries), s.perClassPerRound, ["round", round]), s.concurrency, { stage: "search", warmup: false, round });
  });
  // The next stages use the largest tenant with every user. Their last requests may still count on the server.
  for (const session of sessions) await session.select(fx.orgId("T1"));
  await sleep(61000);
  everyone = { T1: pool(sessions) };
  await stage("ladder", async () => {
    for (const level of plan.ladder.levels)
      await search(everyone, jobsFor(T1_CLASSES, plan.ladder.requestsPerLevel / T1_CLASSES.length, ["ladder", level], true), level, { stage: "ladder", warmup: false, round: level });
  });
}

async function mixed() {
  const jobs = jobsFor(T1_CLASSES, plan.mixed.searchPerClass, ["mixed"]);
  await everyone.T1.reserve(requestsOf(jobs)); // before the worker starts, so the search overlaps the events
  await loadEvents(fx.eventBatch(model, "mixed", "T1", plan.mixed.events));
  const settled = finished(["T1"]);
  await stage("mixed", async () => {
    await startWorker(limits.workerPollMinimumMs);
    await until("the first event is processed", () => finished(["T1"]) > settled, 30000, 100);
    await search(everyone, jobs, plan.search.concurrency, { stage: "mixed", warmup: false, round: 1 });
    facts.mixedPendingAtEnd = unfinished(["T1"]);
    await drain(["T1"], 900); stopWorker();
  });
  recordEvents("mixed");
}

async function exportsStage() {
  const x = plan.export, wanted = Object.fromEntries(Object.entries(fx.EXPORT_CLASSES).map(([cls, c]) =>
    [cls, c.refused ? { status: 413, got: c.refused } : { status: 200, got: fx.expectedCsv(model, "T1", c.filter).sha256 }]));
  const auditRows = () => Number(sql(`SELECT count(*) FROM audit_entries WHERE event_type='shipment.export_prepared'`)), before = auditRows();
  await stage("export", async () => {
    const start = Date.now();
    await Promise.all(sessions.slice(0, x.users).map(async (session, u) => {
      for (let tick = 0; tick < x.ticks; tick++) {
        await sleep(Math.max(0, start + tick * x.tickMs - Date.now()));
        const cls = x.pattern[(tick + u) % x.pattern.length], text = fx.queryString(fx.EXPORT_CLASSES[cls].filter);
        const r = await session.request("GET", `/api/v1/organizations/${fx.orgId("T1")}/exports/shipments?${text}`);
        writeSample({ stage: "export", warmup: false, round: tick, cls, session: session.name, status: r.status, wantStatus: wanted[cls].status,
          got: r.status === 200 ? fx.sha256(r.body) : jsonBody(r).code ?? "HTTP " + r.status, want: wanted[cls].got, ms: r.ms, t0: r.t0, bytes: r.body.length });
      }
    }));
  });
  facts.exportAuditRows = auditRows() - before;
}

async function drains() {
  await loadEvents(perTenant("default", plan.drainDefault.eventsPerTenant));
  await stage("drain-default", async () => { await startWorker(limits.workerPollDefaultMs); await drain(eventTenants, 60 + plan.drainDefault.eventsPerTenant * 6); stopWorker(); });
  recordEvents("default");
  await loadEvents(perTenant("fast", plan.drainFast.eventsPerTenant));
  await stage("drain-fast", async () => { await startWorker(limits.workerPollMinimumMs); await drain(eventTenants, 120 + plan.drainFast.eventsPerTenant * 3); stopWorker(); });
  recordEvents("fast");
}

async function deep() {
  const d = plan.deep, org = fx.orgId("D1"), list = fx.eventBatch(model, "deep", "D1", d.backlog);
  await loadEvents(list);
  sql("ANALYZE tracking_inbox_work_items;");
  const plans = claimPlans(org);
  save("claim-plans.json", plans.raw); facts.plans.claim = plans.summary;
  const claimed = () => Number(sql(`SELECT count(*) FROM tracking_inbox_work_items WHERE organization_id='${org}' AND state<>'Pending'`));
  await stage("deep-backlog", async () => { await startWorker(limits.workerPollMinimumMs); await until("the deep backlog advances", () => claimed() >= d.process, 60000 + d.process * 3000, 500); stopWorker(); });
  const found = recordEvents("deep").filter(r => r.claimed).sort((a, b) => a.claimed - b.claimed);
  facts.deepOrderViolations = found.filter((r, i) => known.get(r.id)?.i !== i + 1).length;

  // Fill to the cap exactly, prove the refusal, then free capacity and submit the same event again.
  const unresolved = () => Number(sql(`SELECT count(*) FROM tracking_inbox_work_items WHERE organization_id='${org}' AND state IN ('Pending','Leased','RetryWaiting','NeedsReconciliation')`));
  await loadEvents(fx.eventBatch(model, "topup", "D1", plan.pendingLimit - unresolved()));
  const extra = fx.eventBatch(model, "topup", "D1", 1, 900001)[0], capacity = { unresolved: unresolved() };
  await stage("capacity", async () => {
    const refused = await submit(extra);
    Object.assign(capacity, { status: refused.status, code: jsonBody(refused).code, stored: Number(sql(`SELECT count(*) FROM tracking_inbox_receipts WHERE source_event_id='${extra.sourceEventId}'`)) });
    await startWorker(limits.workerPollMinimumMs);
    await until("the cap has room", () => unresolved() < plan.pendingLimit, 60000, 200);
    capacity.afterStatus = (await submit(remember([extra])[0])).status;
    stopWorker();
  });
  facts.capacity = capacity;
}

async function crash() {
  const c = plan.crash, total = c.eventsPerTenant * eventTenants.length;
  await loadEvents(perTenant("crash", c.eventsPerTenant));
  const base = finished(eventTenants), leased = () => Number(sql(`SELECT count(*) FROM tracking_inbox_work_items WHERE organization_id IN (${orgList(eventTenants)}) AND state='Leased'`));
  await stage("crash", async () => {
    await startWorker(limits.workerPollMinimumMs);
    await until("part of the backlog is processed", () => finished(eventTenants) - base >= total * c.killAfterFraction, 300000, 100);
    // Effects cannot be written while this lock is held, so the worker owns leases when it dies.
    const release = await holdLock("LOCK TABLE tracking_processing_effects IN SHARE MODE");
    await until("the worker owns leases", () => leased() > 0, 20000, 100);
    await sleep(1500);
    facts.leasedAtKill = leased();
    docker("kill", "--signal", "KILL", WORKER);
    await release();
    docker("start", WORKER);
    await drain(eventTenants, 180 + c.eventsPerTenant * 3); stopWorker();
  });
  recordEvents("crash");
}

async function intake() {
  const p = plan.intake, spacing = 60000 / p.perMinute, schedule = [], receipts = new Map(), sent = [];
  const list = remember(Array.from({ length: p.newEvents }, (_, i) => fx.eventBatch(model, "intake", eventTenants[i % eventTenants.length], 1, 1 + Math.floor(i / eventTenants.length))[0]));
  for (let i = 0, placed = 0; i < list.length; i++) {
    schedule.push({ cls: "new", e: list[i] });
    while (placed < Math.floor((i + 1) * p.replays / p.newEvents)) { schedule.push({ cls: "replay", e: list[Math.max(0, i - 3)] }); placed++; }
  }
  const connections = Array.from({ length: 4 }, (_, i) => new Session("connector" + i));
  await stage("intake", async () => {
    await startWorker(limits.workerPollDefaultMs);
    const start = Date.now();
    for (let i = 0; i < schedule.length; i++) {
      const due = start + i * spacing, { cls, e } = schedule[i];
      await sleep(Math.max(0, due - Date.now()));
      sent.push((async () => {
        if (cls === "replay") await receipts.get(e.sourceEventId);
        const reply = submit(e, connections[i % connections.length]);
        if (cls === "new") receipts.set(e.sourceEventId, reply.then(r => jsonBody(r).receiptId));
        const r = await reply, body = jsonBody(r);
        writeSample({ stage: "intake", warmup: false, round: i, cls, session: "connector" + i % 4, status: r.status, wantStatus: 202,
          got: `${cls === "new" ? "new" : body.receiptId}|${body.duplicate}`, want: cls === "new" ? "new|false" : `${await receipts.get(e.sourceEventId)}|true`, ms: r.ms, t0: r.t0, lateMs: r.t0 - due, bytes: r.body.length });
      })());
    }
    await Promise.all(sent);
    await drain(eventTenants, 300); stopWorker();
  });
  recordEvents("intake");
}

async function projection() {
  const processed = rows(`SELECT r.source_event_id AS id FROM tracking_processing_effects x JOIN tracking_inbox_receipts r ON r.id=x.receipt_id WHERE r.source_event_id NOT LIKE 'g21:history:%'`);
  const want = fx.expectedProjections(processed.map(r => known.get(r.id)));
  const dirty = () => Number(sql(`SELECT count(*) FROM shipment_tracking_input_versions v LEFT JOIN shipment_tracking_projections p ON p.organization_id=v.organization_id AND p.shipment_id=v.shipment_id
    WHERE p.shipment_id IS NULL OR p.input_revision<>v.input_revision`));
  await stage("projection", async () => {
    noteContainer(API);
    sql("ALTER ROLE harborops_api SET session_preload_libraries='auto_explain'; ALTER ROLE harborops_api SET auto_explain.log_min_duration=0; ALTER ROLE harborops_api SET auto_explain.log_analyze=on; ALTER ROLE harborops_api SET auto_explain.log_buffers=on; ALTER ROLE harborops_api SET auto_explain.log_parameter_max_length=0;");
    const start = Date.now();
    await startApi(true);
    await until("every shipment is projected", () => dirty() === 0, 120000 + want.size * 1000, 1000);
    const last = one(`SELECT extract(epoch FROM max(refreshed_at_utc))*1000 AS at FROM shipment_tracking_projections`).at;
    const found = rows(`SELECT p.shipment_id AS id, p.observed_state || '|' || p.event_count || '|' || p.container_count || '|' || t.source_event_id AS got
      FROM shipment_tracking_projections p LEFT JOIN shipment_tracking_timeline_entries t ON t.event_id=p.last_event_id`);
    const wrong = found.filter(p => p.got !== want.get(p.id)).length + [...want.keys()].filter(id => !found.some(p => p.id === id)).length;
    facts.projection = { shipments: found.length, expected: want.size, wrong, seconds: (last - start) / 1000 };
  });
}

// Real plans of the product's own search statements, taken after every timed stage. The API connections
// opened since the projection restart log them; no timed request ran with that logging on.
async function searchPlans() {
  sessions.length = 0;
  await openSessions(1);
  const [session] = sessions, out = {};
  for (const [cls, [query]] of Object.entries(queries)) {
    await session.select(fx.orgId(query.tag));
    const since = new Date().toISOString();
    const r = await session.request("GET", `/api/v1/organizations/${fx.orgId(query.tag)}/shipments/search?${fx.queryString({ ...query.filter, limit: query.limit })}`);
    await sleep(300);
    out[cls] = { status: r.status, log: logsOf(PG, since).split(/\n(?=\d{4}-\d\d-\d\d )/).filter(p => p.includes("plan:") && /shipments/i.test(p)) };
  }
  save("search-plans.json", out);
  facts.plans.searchClassesCaptured = Object.values(out).filter(o => o.log.length).length;
}

function teardown() {
  for (const name of [API, PG]) try { noteContainer(name); } catch { /* it never started */ }
  try { compose(["down", "-v", "--timeout", "20"], {}, { stdio: ["ignore", "pipe", "pipe"] }); } catch (error) { say("teardown failed: " + error.message.slice(0, 200)); }
}

let sampler, failure;
const startSampling = () => {
  const child = spawn(process.execPath, [path.join(ROOT, "scripts/g21/sampler.mjs"), file("resources.jsonl")], { stdio: ["pipe", "pipe", "inherit"] });
  let out = ""; child.stdout.on("data", d => { out += d; });
  const closed = new Promise(resolve => child.on("close", resolve));
  return { state: null, async stop() { child.stdin.end(); await closed; this.state = JSON.parse(out); } };
};
process.on("SIGINT", () => { say("interrupted"); teardown(); process.exit(130); });
try {
  current = "preflight"; status("running");
  await preflight();
  current = "images"; status("running"); images();
  current = "stack"; status("running");
  compose(["down", "-v", "--timeout", "10"], {}, { stdio: ["ignore", "pipe", "pipe"] });
  compose(["up", "-d", "--wait", "postgres"], {}, { stdio: ["ignore", "pipe", "pipe"] });
  compose(["run", "--rm", "-T", "migrator"], {}, { stdio: ["ignore", "pipe", "pipe"] });
  sql(fs.readFileSync(path.join(ROOT, "scripts/configure-m10-projector-db.sql"), "utf8") + `\nALTER ROLE harborops_projector PASSWORD '${env.HARBOROPS_G21_PROJECTOR_PASSWORD}';`);
  sampler = startSampling();
  await until("resource sampling works", () => fs.existsSync(file("resources.jsonl")) && fs.readFileSync(file("resources.jsonl"), "utf8").includes('"postgres"'), 60000);
  await stage("load", load);
  await stage("accounts", users);
  await startApi(false);
  await searchStages();
  await mixed();
  await exportsStage();
  await drains();
  await deep();
  await crash();
  await intake();
  await projection();
  await searchPlans();
  facts.deadLetters = Number(sql("SELECT count(*) FROM tracking_inbox_work_items WHERE state='DeadLetter'"));
} catch (error) {
  failure = error; say(`failed in ${current}: ${String(error.stderr ?? "").slice(0, 1500)} ${error.stack}`);
} finally {
  if (sampler) await sampler.stop();
  teardown();
}
facts.foreignContainers = [...(sampler?.state?.foreign ?? [])];
facts.samplerFailures = sampler?.state?.failures ?? null;
if (facts.idle && facts.foreignContainers.length) { facts.idle.pass = false; facts.idle.reasons.push("other containers ran during the measurement"); }
saveRun(failure ? { error: String(failure.message).slice(0, 400) } : {});
let result = "ERROR";
if (!failure) {
  const verdict = evaluate(readEvidence(dir));
  save("verdict.json", verdict); save("report.md", markdown(verdict));
  for (const c of verdict.criteria) say(`${c.result} ${c.id} ${c.title}: ${c.observed} (required ${c.required})`);
  result = verdict.result;
}
say(`G21 ${result} after ${((Date.now() - started) / 60000).toFixed(1)} min`);
current = "done"; status(result);
const leaked = fs.readdirSync(dir).filter(f => { const text = fs.readFileSync(file(f), "utf8"); return secretValues().some(v => text.includes(v)); });
if (leaked.length) { console.error("A secret reached the evidence; not sealed: " + leaked.join(",")); process.exit(1); }
const sealed = sealEvidence(dir);
console.log(`${sealed.sha256}  ${sealed.archive}`);
process.exit(["PASS", "REHEARSAL_FUNCTIONAL_PASS"].includes(result) ? 0 : 1);
