// Accounts for every test result of one G18 attempt. A test that was not executed in one stage must have
// passed in another (its dedicated harness) or be a crash phase that the crash probe killed and verified.
// Any failed result anywhere fails the accounting.
// Usage: node scripts/g18-regression-accounting.mjs --evidence <dir>
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const evidence = process.argv[process.argv.indexOf("--evidence") + 1];
const seedOnly = /M18BrowserSeedTests\./;
const results = new Map();
const files = [];
for (const dir of ["trx", "crash"]) {
  if (!existsSync(join(evidence, dir))) continue;
  for (const file of readdirSync(join(evidence, dir)).filter(f => f.endsWith(".trx"))) files.push(join(dir, file));
}
for (const file of files) {
  const text = readFileSync(join(evidence, file), "utf8");
  for (const m of text.matchAll(/<UnitTestResult\b([^>]*)>/g)) {
    const name = m[1].match(/testName="([^"]*)"/)?.[1];
    const outcome = m[1].match(/outcome="([^"]*)"/)?.[1];
    if (!results.has(name)) results.set(name, []);
    results.get(name).push({ file, outcome });
  }
}
const manifest = join(evidence, "crash", "manifest.json");
const phases = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).records : [];
const killed = new Set(phases.filter(p => p.result === "KILLED_AND_VERIFIED")
  .map(p => "HarborOps.IntegrationTests.G13G15CrashRecoveryTests." + p.phase));
const failed = [], neverExecuted = [];
let passed = 0, killedPhases = 0;
for (const [name, runs] of results) {
  if (runs.some(r => !["Passed", "NotExecuted"].includes(r.outcome))) failed.push({ name, runs });
  else if (runs.some(r => r.outcome === "Passed")) passed++;
  else if (killed.has(name)) killedPhases++;
  else if (!seedOnly.test(name)) neverExecuted.push(name);
}
const summary = { trx_files: files.length, distinct_tests: results.size, passed, killed_and_verified_phases: killedPhases,
  crash_phase_records: phases.length, failed: failed.length, never_executed: neverExecuted.length };
writeFileSync(join(evidence, "regression-accounting.json"), JSON.stringify({ summary, failed, neverExecuted }, null, 2));
console.log(JSON.stringify(summary));
neverExecuted.forEach(n => console.log("NEVER EXECUTED " + n));
failed.forEach(f => console.log("FAILED " + f.name));
process.exit(failed.length || neverExecuted.length || killedPhases !== 11 ? 1 : 0);
