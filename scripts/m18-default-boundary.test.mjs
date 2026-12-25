import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { boundaryProblems, changedSince, migrationProblems } from "./m18-default-boundary.mjs";

// Each case commits a real change on top of a small baseline and reads it back through git.
const persistence = "src/HarborOps.Infrastructure/Persistence/";
const migrations = persistence + "Migrations/";
const early = migrations + "20261112090000_M15MembershipFeedIndexes.cs";
const m18 = migrations + "20261118190000_M18IncidentLifecycle.cs";
const snapshot = migrations + "HarborOpsDbContextModelSnapshot.cs";
const context = persistence + "HarborOpsDbContext.cs";
const seeder = persistence + "BootstrapSeeder.cs";

function problemsAfter(change, evaluate = boundaryProblems) {
  const dir = mkdtempSync(join(tmpdir(), "m18-boundary-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false",
    "-c", "core.autocrlf=false", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const write = (name, text) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); };
  const commit = () => { git("add", "-A"); git("commit", "-q", "-m", "change"); return git("rev-parse", "HEAD").trim(); };
  try {
    git("init", "-q");
    for (const name of ["compose.yaml", "compose.g16.verify.yaml", ".github/workflows/ci.yml", "docker/postgres/Dockerfile", "monitoring/m17/alerts.yaml", "README.md",
      early, m18, snapshot, context, seeder])
      write(name, `original content of ${name}\nsecond line\nthird line\n`);
    const baseline = commit();
    change({ write, remove: name => rmSync(join(dir, name)), rename: (a, b) => renameSync(join(dir, a), join(dir, b)) });
    commit();
    return evaluate(changedSince(baseline, dir));
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

test("newly added opt-in compose files and unrelated changes are allowed", () => {
  assert.deepEqual(problemsAfter(r => {
    r.write("compose.baseline.verify.yaml", "services: {}\n");
    r.write("compose.m18.incidents.override.yaml", "services: {}\n");
    r.write("README.md", "changed\n");
  }), []);
});

const rejected = {
  "a changed compose.yaml": [r => r.write("compose.yaml", "changed\n"), ["default compose configuration changed (M): compose.yaml"]],
  "a deleted compose.yaml": [r => r.remove("compose.yaml"), ["default compose configuration changed (D): compose.yaml"]],
  "a changed existing compose file": [r => r.write("compose.g16.verify.yaml", "changed\n"), ["existing compose file changed (M): compose.g16.verify.yaml"]],
  "a deleted existing compose file": [r => r.remove("compose.g16.verify.yaml"), ["existing compose file changed (D): compose.g16.verify.yaml"]],
  "a renamed existing compose file": [r => r.rename("compose.g16.verify.yaml", "compose.new.yaml"), ["existing compose file changed (D): compose.g16.verify.yaml"]],
  "a changed workflow": [r => r.write(".github/workflows/ci.yml", "changed\n"), ["workflow file changed (M): .github/workflows/ci.yml"]],
  "an added workflow": [r => r.write(".github/workflows/new.yml", "new\n"), ["workflow file changed (A): .github/workflows/new.yml"]],
  "a deleted workflow": [r => r.remove(".github/workflows/ci.yml"), ["workflow file changed (D): .github/workflows/ci.yml"]],
  "a changed docker build file": [r => r.write("docker/postgres/Dockerfile", "changed\n"), ["docker build file changed (M): docker/postgres/Dockerfile"]],
  "changed monitoring": [r => r.write("monitoring/m17/alerts.yaml", "changed\n"), ["monitoring configuration changed (M): monitoring/m17/alerts.yaml"]]
};
for (const [label, [change, expected]] of Object.entries(rejected))
  test(`${label} still fails, also beside an allowed new file`, () => {
    assert.deepEqual(problemsAfter(r => { r.write("compose.extra.verify.yaml", "services: {}\n"); change(r); }), expected);
  });

test("an added file that Compose loads without being named still fails", () => {
  for (const name of ["compose.override.yaml", "compose.override.yml", "compose.yml", "docker-compose.yaml", "docker-compose.yml", "docker-compose.override.yml"])
    assert.deepEqual(boundaryProblems([{ status: "A", name }]), [`default compose configuration changed (A): ${name}`], name);
});

const later = migrations + "20261224120000_M14PortCoordinates.cs";
test("purely added later migrations are allowed, with or without their model changes", () => {
  assert.deepEqual(problemsAfter(r => {
    for (const name of [later, migrations + "20261225120000_M9ReconciliationClosure.cs", migrations + "20261225130000_M21TrackingClaimOrder.cs"]) r.write(name, "new\n");
  }, migrationProblems), []);
  assert.deepEqual(problemsAfter(r => { r.write(later, "new\n"); r.write(snapshot, "changed\n"); r.write(context, "changed\n"); }, migrationProblems), []);
});

const accepted = (status, name) => `accepted persistence file changed (${status}): ${name}`;
const misdated = name => `new migration is not dated after M18: ${name}`;
const rejectedMigrations = {
  "a changed M18 migration": [r => r.write(m18, "changed\n"), [accepted("M", m18)]],
  "a removed M18 migration": [r => r.remove(m18), [accepted("D", m18)]],
  "an M18 migration renamed to a later date": [r => r.rename(m18, migrations + "20261226000000_M18IncidentLifecycle.cs"), [accepted("D", m18)]],
  "an M18 migration renamed at the same date": [r => r.rename(m18, migrations + "20261118190000_Renamed.cs"),
    [accepted("D", m18), misdated(migrations + "20261118190000_Renamed.cs")]],
  "a changed earlier migration": [r => r.write(early, "changed\n"), [accepted("M", early)]],
  "a removed earlier migration": [r => r.remove(early), [accepted("D", early)]],
  "a renamed earlier migration": [r => r.rename(early, migrations + "20261226000000_M15MembershipFeedIndexes.cs"), [accepted("D", early)]],
  "a new migration dated before M18": [r => r.write(migrations + "20261118185959_Early.cs", "new\n"), [misdated(migrations + "20261118185959_Early.cs")]],
  "a new migration without a date": [r => r.write(migrations + "Undated.cs", "new\n"), [misdated(migrations + "Undated.cs")]],
  "a removed model snapshot": [r => r.remove(snapshot), [`database model changed without a later migration (D): ${snapshot}`]],
  "another changed persistence file": [r => r.write(seeder, "changed\n"), [accepted("M", seeder)]]
};
for (const [label, [change, expected]] of Object.entries(rejectedMigrations))
  test(`${label} still fails, also beside an allowed later migration`, () => {
    assert.deepEqual(problemsAfter(r => { r.write(later, "new\n"); change(r); }, migrationProblems), expected);
  });

test("a model change without a later migration still fails", () => {
  assert.deepEqual(problemsAfter(r => { r.write(snapshot, "changed\n"); r.write(context, "changed\n"); }, migrationProblems),
    [context, snapshot].map(name => `database model changed without a later migration (M): ${name}`));
});
