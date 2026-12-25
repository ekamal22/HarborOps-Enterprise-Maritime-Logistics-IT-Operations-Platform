// Turns the retained raw samples of one G21 run into percentiles and a verdict. Pure: it reads only the
// files of the evidence directory, so a verdict can be recomputed by anyone from the raw evidence.
//   node scripts/g21/evaluate.mjs <evidence-directory>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SEARCH_CLASSES, workload } from "./fixture.mjs";
import { CLAIM_INDEX } from "./plans.mjs";

// Nearest-rank percentile over the raw samples. No interpolation, no outlier removal.
export function percentile(values, p) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.max(0, Math.ceil(ordered.length * p) - 1)];
}
const round = value => value === null ? null : Math.round(value * 100) / 100;
export function summarize(values) {
  return { n: values.length, p50: round(percentile(values, 0.5)), p95: round(percentile(values, 0.95)),
    p99: round(percentile(values, 0.99)), max: round(percentile(values, 1)),
    mean: values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null };
}
const group = (rows, key) => rows.reduce((map, row) => {
  const k = key(row); (map[k] ??= []).push(row); return map;
}, {});
const span = rows => rows.length ? (Math.max(...rows.map(r => r.t0 + r.ms)) - Math.min(...rows.map(r => r.t0))) / 1000 : 0;
const rate = (n, seconds) => seconds > 0 ? round(n / seconds) : null;

const PAGES = Object.fromEntries(Object.entries(SEARCH_CLASSES).map(([cls, d]) => [cls, d[3] ?? 1]));
export const searchSamplesPerRound = perClass => Object.values(PAGES).reduce((sum, pages) => sum + pages * perClass, 0);
// Ladder and mixed stages use the largest tenant only.
export const T1_CLASSES = Object.entries(SEARCH_CLASSES).filter(([, d]) => d[0] === "T1").map(([cls]) => cls);

export function evaluate({ profile, samples, events, resources, stages, facts }) {
  const plan = workload.profiles[profile], t = workload.targets, criteria = [];
  const check = (id, source, title, pass, observed, required) =>
    criteria.push({ id, source, title, result: pass ? "PASS" : "FAIL", observed, required });
  const stageRows = name => samples.filter(s => s.stage === name && !s.warmup);
  const bad = rows => rows.filter(s => s.status !== s.wantStatus);
  const wrong = rows => rows.filter(s => s.got !== s.want || !s.want);
  const report = { search: {}, ladder: [], export: {}, events: {}, intake: {}, resources: {} };

  // ---- shipment search
  const search = stageRows("search"), q = plan.search;
  const everySearch = samples.filter(s => s.stage === "search");
  const want = searchSamplesPerRound(q.perClassPerRound) * q.rounds, wantWarm = searchSamplesPerRound(q.warmupPerClass);
  check("S1", "protocol", "every scheduled search sample was recorded", search.length === want && everySearch.length === want + wantWarm,
    `${search.length} measured, ${everySearch.length - search.length} warm-up`, `${want} measured, ${wantWarm} warm-up`);
  const classes = group(search, s => s.cls);
  const uneven = Object.keys(SEARCH_CLASSES).filter(cls => classes[cls]?.length !== q.perClassPerRound * q.rounds * PAGES[cls]);
  check("S2", "protocol", "every search class has its full sample count", uneven.length === 0, uneven.join(",") || "complete", "complete");
  check("S3", "protocol", "no search request failed, warm-up included", bad(everySearch).length === 0, bad(everySearch).length, 0);
  check("S4", "FR-011", "every search page equals the independently computed page", wrong(everySearch).length === 0, wrong(everySearch).length, 0);
  const fill = samples.filter(s => s.stage === "search-fill");
  check("S8", "protocol", "requests that only keep the concurrency up are correct too (not timed)", !bad(fill).length && !wrong(fill).length, `${fill.length} sent, ${bad(fill).length + wrong(fill).length} wrong`, "0 wrong");
  const all = summarize(search.map(s => s.ms));
  const rounds = Object.entries(group(search, s => s.round)).map(([r, rows]) => ({ round: Number(r), ...summarize(rows.map(s => s.ms)), throughput: rate(rows.length, span(rows)) }));
  const byClass = Object.fromEntries(Object.entries(classes).map(([cls, rows]) => [cls, summarize(rows.map(s => s.ms))]));
  report.search = { concurrency: q.concurrency, all, rounds, classes: byClass };
  const within = value => value !== null && value !== undefined && value < t.searchP95Ms;
  check("S5", "NFR-010", "pooled p95 of all measured search requests", within(all.p95), all.p95, `< ${t.searchP95Ms} ms`);
  const slowRounds = rounds.filter(r => !within(r.p95));
  check("S6", "NFR-010", "p95 of every measured round", rounds.length === q.rounds && !slowRounds.length, rounds.map(r => r.p95).join(", "), `< ${t.searchP95Ms} ms in each of ${q.rounds}`);
  const slowClasses = Object.keys(SEARCH_CLASSES).filter(cls => !within(byClass[cls]?.p95));
  check("S7", "NFR-010", "pooled p95 of every search class, adverse classes included", !slowClasses.length,
    slowClasses.map(c => `${c}=${byClass[c]?.p95}`).join(", ") || "all within", `< ${t.searchP95Ms} ms`);

  // ---- concurrency ladder: records the ceiling, only wrong contents or missing samples fail it
  const ladder = stageRows("ladder");
  for (const level of plan.ladder.levels) {
    const rows = ladder.filter(s => s.round === level);
    report.ladder.push({ concurrency: level, ...summarize(rows.map(s => s.ms)), throughput: rate(rows.length, span(rows)), refused: bad(rows).length });
  }
  const answered = ladder.filter(s => s.status === 200);
  check("L1", "protocol", "ladder samples complete and every answered page correct",
    ladder.length === plan.ladder.levels.length * plan.ladder.requestsPerLevel && wrong(answered).length === 0,
    `${ladder.length} samples, ${wrong(answered).length} wrong`, `${plan.ladder.levels.length * plan.ladder.requestsPerLevel} samples, 0 wrong`);
  const good = report.ladder.filter(r => within(r.p95) && r.refused === 0).map(r => r.concurrency);
  report.ladderCeiling = good.length ? Math.max(...good) : null;

  const mixed = stageRows("mixed");
  const wantMixed = T1_CLASSES.reduce((sum, cls) => sum + PAGES[cls] * plan.mixed.searchPerClass, 0);
  report.search.whileProcessingEvents = summarize(mixed.map(s => s.ms));
  check("M1", "protocol", "search beside event processing in the same tenant: complete, no error, correct",
    mixed.length === wantMixed && !bad(mixed).length && !wrong(mixed).length && facts.mixedPendingAtEnd > 0,
    `${mixed.length} samples, ${bad(mixed).length} errors, ${wrong(mixed).length} wrong, ${facts.mixedPendingAtEnd} events still pending`, `${wantMixed} samples, 0, 0, >= 1`);

  // ---- exports
  const x = plan.export, exported = samples.filter(s => s.stage === "export");
  const wantExports = x.users * x.ticks, okExports = exported.filter(s => s.status === 200);
  check("X1", "protocol", "every scheduled export recorded with its expected status", exported.length === wantExports && !bad(exported).length,
    `${exported.length} samples, ${bad(exported).length} unexpected`, `${wantExports} samples, 0`);
  check("X2", "FR-013", "every export is byte-identical to the independently built file, oversize refused by name",
    exported.length > 0 && wrong(exported).length === 0, wrong(exported).length, 0);
  report.export = Object.fromEntries(Object.entries(group(exported, s => s.cls)).map(([cls, rows]) =>
    [cls, { ...summarize(rows.map(s => s.ms)), bytes: Math.max(...rows.map(s => s.bytes)) }]));
  check("X3", "engineering target", "p95 of a maximum-size export", (report.export.max?.p95 ?? Infinity) < t.exportMaxP95Ms, report.export.max?.p95 ?? null, `< ${t.exportMaxP95Ms} ms`);
  const slowest = exported.length ? Math.max(...exported.map(s => s.ms)) : Infinity;
  check("X4", "M12 budget", "no export reached the 25 second product budget", slowest < t.exportBudgetMs, round(slowest), `< ${t.exportBudgetMs} ms`);
  check("X5", "FR-014", "one audit record per successful export", okExports.length > 0 && facts.exportAuditRows === okExports.length, facts.exportAuditRows, okExports.length);

  // ---- event processing. One row per receipt, taken from the immutable attempt and effect tables.
  const eventsPlan = { default: plan.drainDefault.eventsPerTenant * plan.dataset.eventTenants, fast: plan.drainFast.eventsPerTenant * plan.dataset.eventTenants,
    crash: plan.crash.eventsPerTenant * plan.dataset.eventTenants, mixed: plan.mixed.events, intake: plan.intake.newEvents };
  const service = rows => rows.filter(e => e.claimedAt && e.finishedAt).map(e => e.finishedAt - e.claimedAt);
  for (const [batch, count] of Object.entries(eventsPlan)) {
    const rows = events.filter(e => e.batch === batch), id = "E-" + batch;
    const off = rows.filter(e => e.got !== e.want), effects = rows.filter(e => e.effects !== (e.want.startsWith("Processed") ? 1 : 0) || e.timeline !== e.effects);
    check(id + "1", "FR-008", `${batch}: every event recorded and in its one correct final state`, rows.length === count && !off.length, `${rows.length} events, ${off.length} wrong`, `${count} events, 0 wrong`);
    check(id + "2", "NFR-004", `${batch}: exactly one effect per resolvable event, none otherwise`, rows.length > 0 && !effects.length, effects.length, 0);
    const claims = rows.map(e => e.claimedAt).filter(Boolean), ends = rows.map(e => e.finishedAt).filter(Boolean);
    const seconds = claims.length && ends.length ? (Math.max(...ends) - Math.min(...claims)) / 1000 : 0;
    report.events[batch] = { events: rows.length, tenants: new Set(rows.map(e => e.tag)).size, seconds: round(seconds),
      throughput: rate(rows.length, seconds), perTenant: rate(rows.length / Math.max(1, new Set(rows.map(e => e.tag)).size), seconds), serviceMs: summarize(service(rows)) };
  }
  const ev = report.events;
  check("E1", "engineering target", "claim-to-finish p95 in both drains", [ev.default, ev.fast].every(e => e.serviceMs.p95 !== null && e.serviceMs.p95 < t.eventServiceP95Ms),
    `${ev.default.serviceMs.p95}, ${ev.fast.serviceMs.p95}`, `< ${t.eventServiceP95Ms} ms`);
  check("E2", "engineering target", "default worker profile drains each tenant near its approved pace", (ev.default.perTenant ?? 0) >= t.defaultDrainPerTenantPerSecond, ev.default.perTenant, `>= ${t.defaultDrainPerTenantPerSecond}/s`);
  const fastTarget = Math.min(t.fastDrainPerSecond, plan.dataset.eventTenants);
  check("E3", "engineering target", "shortest permitted poll completes at least one sweep of all tenants each second", (ev.fast.throughput ?? 0) >= fastTarget, ev.fast.throughput, `>= ${fastTarget}/s`);

  const deepWrong = events.filter(e => e.batch === "deep" && e.finishedAt && e.got !== e.want).length;
  const deep = events.filter(e => e.batch === "deep" && e.claimedAt).map(e => e.claimedAt).sort((a, b) => a - b);
  const intervals = deep.slice(1).map((at, i) => at - deep[i]);
  report.events.deep = { backlog: plan.deep.backlog, claimed: deep.length, claimIntervalMs: summarize(intervals) };
  check("E4", "NFR-004", "deep backlog: oldest first, none skipped, correct final states", facts.deepOrderViolations === 0 && deepWrong === 0 && deep.length >= plan.deep.process,
    `${deep.length} claimed, ${facts.deepOrderViolations} out of order, ${deepWrong} wrong`, `>= ${plan.deep.process}, 0, 0`);
  check("E5", "engineering target", "deep backlog claim interval p95", intervals.length > 0 && percentile(intervals, 0.95) < t.deepClaimIntervalP95Ms, summarize(intervals).p95, `< ${t.deepClaimIntervalP95Ms} ms`);
  check("E6", "D-006", "intake at the unresolved cap is refused without a stored receipt, and accepted again after work completes",
    facts.capacity?.unresolved === plan.pendingLimit && facts.capacity?.status === 503 && facts.capacity?.code === "intake_capacity_exceeded" && facts.capacity?.stored === 0 && facts.capacity?.afterStatus === 202,
    JSON.stringify(facts.capacity ?? null), `${plan.pendingLimit} unresolved: 503, 0 stored, then 202`);
  const recovered = events.filter(e => e.batch === "crash" && e.recoveries > 0).length;
  check("E7", "NFR-004", "a worker killed while holding leases recovers them after restart", facts.leasedAtKill > 0 && recovered >= facts.leasedAtKill, `${facts.leasedAtKill} leased at kill, ${recovered} recovered`, ">= 1, all recovered");
  check("E8", "D-006", "no event was dead-lettered", facts.deadLetters === 0, facts.deadLetters, 0);

  // ---- intake and replay
  const intake = samples.filter(s => s.stage === "intake"), fresh = intake.filter(s => s.cls === "new"), replay = intake.filter(s => s.cls === "replay");
  report.intake = { new: summarize(fresh.map(s => s.ms)), replay: summarize(replay.map(s => s.ms)), perMinute: rate(intake.length * 60, span(intake)),
    acceptedToFinishedMs: summarize(events.filter(e => e.batch === "intake" && e.finishedAt).map(e => e.finishedAt - e.receivedAt)) };
  check("I1", "protocol", "every paced intake request recorded and accepted", fresh.length === plan.intake.newEvents && replay.length === plan.intake.replays && !bad(intake).length,
    `${fresh.length} new, ${replay.length} replayed, ${bad(intake).length} refused`, `${plan.intake.newEvents}, ${plan.intake.replays}, 0`);
  check("I2", "FR-008", "each redelivery returns the original receipt and is marked duplicate", replay.length > 0 && !wrong(intake).length, wrong(intake).length, 0);
  check("I3", "engineering target", "new event intake p95", (report.intake.new.p95 ?? Infinity) < t.intakeP95Ms, report.intake.new.p95, `< ${t.intakeP95Ms} ms`);

  // ---- projection catch-up
  const p = facts.projection ?? {};
  report.projection = { ...p, perSecond: rate(p.shipments, p.seconds) };
  check("P1", "FR-009", "every dirty shipment was projected to its independently computed count, state and last event", p.shipments >= plan.projection.minimumShipments && p.wrong === 0, `${p.shipments} shipments, ${p.wrong} wrong`, `>= ${plan.projection.minimumShipments}, 0 wrong`);
  check("P2", "engineering target", "projection pace", (report.projection.perSecond ?? 0) >= t.projectionsPerSecond, report.projection.perSecond, `>= ${t.projectionsPerSecond}/s`);

  // ---- index evidence
  const plans = facts.plans ?? {};
  report.plans = plans;
  check("Q1", "NFR-010", "claim walks the M21 index without a sort and reads fewer buffers than without it, on the same rows",
    plans.claim?.after?.buffers < plans.claim?.before?.buffers && plans.claim.after.nodes.includes("Index Scan " + CLAIM_INDEX) && !plans.claim.after.nodes.includes("Sort"),
    `${plans.claim?.before?.buffers} to ${plans.claim?.after?.buffers}`, "after < before, ordered index scan");

  // ---- resources
  const gaps = stages.filter(s => s.seconds >= 10).filter(s => resources.filter(r => r.name === "postgres" && r.at >= s.startedAt && r.at <= s.endedAt).length < Math.floor(s.seconds / 10)).map(s => s.name);
  check("R1", "protocol", "resource samples cover every stage", stages.length > 0 && !gaps.length, gaps.join(",") || "covered", "one per 10 s");
  for (const s of stages) report.resources[s.name] = Object.fromEntries(Object.entries(group(resources.filter(r => r.at >= s.startedAt && r.at <= s.endedAt), r => r.name)).map(([name, rows]) =>
    [name, { samples: rows.length, peakMiB: round(Math.max(...rows.map(r => r.mib))), peakCpuPct: round(Math.max(...rows.map(r => r.cpu))), meanCpuPct: round(rows.reduce((a, r) => a + r.cpu, 0) / rows.length) }]));
  for (const [name, limit] of Object.entries(t.peakMemoryMiB)) {
    const seen = resources.filter(r => r.name === name).map(r => r.mib);
    check("R-" + name, "engineering target", `${name} peak memory`, seen.length > 0 && Math.max(...seen) < limit, seen.length ? round(Math.max(...seen)) : null, `< ${limit} MiB`);
  }
  check("R2", "protocol", "no container was killed for memory or restarted by itself", facts.unexpectedRestarts === 0 && facts.oomKilled === 0, `${facts.unexpectedRestarts} restarts, ${facts.oomKilled} out of memory`, "0, 0");

  // A rehearsal proves the harness works. Its timings are never a verdict.
  const timing = new Set(["S5", "S6", "S7", "X3", "E1", "E2", "E3", "E5", "I3", "P2"]);
  const failed = criteria.filter(c => c.result === "FAIL"), rehearsal = plan.kind !== "MEASUREMENT";
  const functional = failed.filter(c => !timing.has(c.id));
  return { workloadVersion: workload.version, profile, kind: plan.kind, idle: facts.idle ?? null,
    result: rehearsal ? (functional.length ? "REHEARSAL_FAILED" : "REHEARSAL_FUNCTIONAL_PASS")
      : failed.length || facts.idle?.pass !== true ? "FAIL" : "PASS",
    failed: failed.map(c => c.id), criteria, report };
}

const jsonl = file => fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
export function readEvidence(dir) {
  const run = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8"));
  return { profile: run.profile, facts: run.facts, stages: run.stages, samples: jsonl(path.join(dir, "samples.jsonl")),
    events: jsonl(path.join(dir, "events.jsonl")), resources: jsonl(path.join(dir, "resources.jsonl")) };
}

export function markdown(v) {
  const row = cells => `| ${cells.join(" | ")} |`;
  const table = (name, entries) => entries.map(([k, s]) => row([name + k, s.n, s.p50, s.p95, s.p99, s.max]));
  return [`# G21 ${v.profile} run: ${v.result}`, "", v.kind === "MEASUREMENT" ? "" : "Rehearsal at small scale. No number below is a performance result.", "",
    row(["Criterion", "Source", "Check", "Observed", "Required", "Result"]), row(Array(6).fill("---")),
    ...v.criteria.map(c => row([c.id, c.source, c.title, c.observed, c.required, c.result])), "",
    row(["Latency (ms)", "n", "p50", "p95", "p99", "max"]), row(Array(6).fill("---")),
    ...table("search ", [["all", v.report.search.all], ...Object.entries(v.report.search.classes), ["beside events", v.report.search.whileProcessingEvents]]),
    ...table("ladder ", v.report.ladder.map(l => [`${l.concurrency} (${l.throughput}/s)`, l])), ...table("export ", Object.entries(v.report.export)),
    ...table("event service ", Object.entries(v.report.events).filter(([, e]) => e.serviceMs).map(([k, e]) => [`${k} (${e.throughput}/s)`, e.serviceMs])),
    ...table("intake ", [["new", v.report.intake.new], ["replay", v.report.intake.replay], ["accepted to finished", v.report.intake.acceptedToFinishedMs]]), ""].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) throw new Error("Usage: node scripts/g21/evaluate.mjs <evidence-directory>");
  const verdict = evaluate(readEvidence(dir));
  for (const c of verdict.criteria) console.log(`${c.result} ${c.id} ${c.title}: ${c.observed} (required ${c.required})`);
  console.log("G21 " + verdict.result);
  process.exitCode = ["PASS", "REHEARSAL_FUNCTIONAL_PASS"].includes(verdict.result) ? 0 : 1;
}
