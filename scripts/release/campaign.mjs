#!/usr/bin/env node
// Command line of the combined release campaign. Called by scripts/verify-release-local.sh; every command also runs alone.
//   check [--ready]            stage list, test partition and assertion map; --ready adds what a campaign needs to start
//   stages <phase>             id, group and lock of the stages of one phase, tab separated
//   field <stage> <name>       one field of a stage
//   tests                      Class.Method of every integration test in the source
//   filter <stage>             dotnet filter of a stage, from the locked test list
//   methods <stage>            Class.Method lines of a stage
//   lists <directory>          write the Playwright case lists
//   lock <directory>           write tests/release/expected-tests.json from raw lists
//   inventory <directory>      compare raw .NET lists with the locked list
//   lists-check <directory>    compare the browser case lists with the locked lists
//   verify <stage> <directory> exact accounting of one finished attempt
//   verdict <evidence> <out>   verdict of every gate assertion
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as core from "./campaign-core.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const read = file => fs.readFileSync(path.resolve(root, file), "utf8");
const json = file => JSON.parse(read(file));
const EXPECTED = "tests/release/expected-tests.json";
const ENGINES = ["chromium", "firefox", "webkit"];
const SUITES = { specs: "playwright.config.mjs", g18: "playwright.g18.config.mjs", m23: "playwright.m23.config.mjs",
  m24: "playwright.m24.config.mjs", release: "playwright.release.config.mjs" };
const SUITE_STAGES = { specs: ENGINES.map(engine => "browsers-" + engine), g18: ["incidents"], m23: ["m23-interface"],
  m24: ["m24-scenarios"], release: ["m24-scenarios"] };
const { stages, labels } = json("tests/release/stages.json");
const { partitions, repeats } = json("tests/release/partitions.json");
const expected = fs.existsSync(path.join(root, EXPECTED)) ? json(EXPECTED) : null;
const [command, ...args] = process.argv.slice(2);

function done(problems, message) {
  for (const problem of problems) console.error("PROBLEM " + problem);
  if (problems.length) { console.error(problems.length + " problem(s)"); process.exit(1); }
  console.log(message);
}
const fail = message => done([message]);
const files = (directory, pattern) => fs.existsSync(directory)
  ? fs.readdirSync(directory).filter(name => pattern.test(name)).sort().map(name => path.join(directory, name)) : [];
const locked = () => { if (!expected?.dotnet) fail("the .NET test list is not locked; run lock-expectations"); return expected; };

// Test methods as the source declares them. It needs no build, so the map can be checked at any time.
function sourceTests() {
  const found = [];
  for (const project of ["Unit", "Contract", "Integration"]) {
    const directory = path.join(root, `tests/HarborOps.${project}Tests`);
    for (const file of fs.readdirSync(directory, { recursive: true }).filter(name => name.endsWith(".cs") && !/(^|[\\/])(bin|obj)[\\/]/.test(name))) {
      let owner, marked = false;
      for (const line of fs.readFileSync(path.join(directory, file), "utf8").split(/\r?\n/)) {
        // Nested helper classes are indented and own no tests.
        owner = line.match(/^(?:public |internal |sealed |abstract |static |partial )*class (\w+)/)?.[1] ?? owner;
        if (/^\s*\[(?:\w+,\s*)*\w*(?:Fact|Theory)\b/.test(line)) marked = true;
        const method = line.match(/\bpublic (?:async |static )*(?:Task|ValueTask|void) (\w+)\s*(?:<\w+>)?\(/)?.[1];
        if (method && marked) { found.push({ project, name: owner + "." + method }); marked = false; }
      }
    }
  }
  return found;
}
function runnerFunctions() {
  return [...read("scripts/verify-release-local.sh").matchAll(/^stage_([a-z0-9_]+)\(\)/gm)].map(match => match[1].replaceAll("_", "-"));
}

function gateMap() {
  const map = json("tests/release/assertion-map.json"), ids = {}, evidence = {};
  for (const [name, gate] of Object.entries(map.gates)) {
    ids[name] = core.assertionIds(gate.source, read);
    const inventory = [gate.source].flat().find(part => part.scenarios);
    if (inventory) for (const scenario of json(inventory.file).scenarios)
      for (const assertion of scenario.assertions) evidence[assertion.id] = assertion.evidence ?? [];
    if (gate.witnesses) for (const [id, entry] of Object.entries(json(gate.witnesses).assertions))
      evidence[id] = entry.witnesses.map(witness => {
        const [kind, ...rest] = witness.split(":");
        return { kind: kind === "browser" ? "browser_case" : kind, id: rest.join(":") };
      });
  }
  const tests = sourceTests(), stageOf = new Map(tests.map(test =>
    [test.name, test.project === "Integration" ? core.stageOfTest(test.name, partitions) : "unit-contract"]));
  const known = {
    stages: new Set(stages.filter(stage => !stage.optional).map(stage => stage.id)), tests: tests.map(test => test.name), stageOf: name => stageOf.get(name),
    cases: Object.entries(expected?.playwright ?? {}).flatMap(([suite, names]) => names.map(name => ({ suite, name }))), suiteStages: SUITE_STAGES,
    specs: files(path.join(root, "tests/browser/specs"), /\.spec\.mjs$/).map(file => path.basename(file, ".spec.mjs")),
    phases: tests.filter(test => test.name.startsWith("G13G15CrashRecoveryTests.")).map(test => test.name.split(".")[1]),
    nodeTests: [...(expected?.web ?? []).map(name => ({ name, stage: "web" })), ...(expected?.node ?? []).map(name => ({ name, stage: "node-tests" }))]
  };
  return { ...core.mapProblems(map, ids, evidence, known), tests, ids };
}

function check(ready) {
  const { problems, tests, resolved } = gateMap();
  problems.push(...core.stageProblems(stages, runnerFunctions()));
  for (const { stage } of [...partitions, ...repeats]) if (!stages.some(item => item.id === stage)) problems.push(`the partition names an unknown stage ${stage}`);
  const integration = tests.filter(test => test.project === "Integration").map(test => test.name);
  for (const partition of partitions) if (!integration.some(name => core.stageOfTest(name, partitions) === partition.stage)) problems.push(`no test belongs to ${partition.stage}`);
  if (expected?.dotnet) for (const project of ["Unit", "Contract", "Integration"]) {
    const listed = new Set(expected.dotnet[project].map(core.shortName));
    const declared = new Set(tests.filter(test => test.project === project).map(test => test.name));
    for (const name of declared) if (!listed.has(name)) problems.push(`the locked list does not contain ${project} ${name}`);
    for (const name of listed) if (!declared.has(name)) problems.push(`the locked list contains ${project} ${name}, the source does not`);
  }
  if (ready) {
    if (!expected?.locked) problems.push("the expected tests are not locked for this source");
    for (const stage of stages) for (const file of stage.requires ?? []) if (!fs.existsSync(path.join(root, file))) problems.push(`${stage.id}: ${file} does not exist`);
  }
  const total = Object.values(resolved).reduce((sum, gate) => sum + Object.keys(gate).length, 0);
  done(problems, `${total} assertions of ${Object.keys(resolved).length} gates are mapped; ${stages.length} stages; ${tests.length} test methods in the source`);
}

// ---- lists and the lock
function playwrightLists(directory) {
  fs.mkdirSync(directory, { recursive: true });
  // Listing loads the specifications, which read a fixture file at import. No case runs.
  const fixture = path.join(directory, "listing-fixture.json");
  fs.writeFileSync(fixture, JSON.stringify({ organizations: { alpha: "alpha", beta: "beta" }, users: {}, password: "", anchorUtc: "2026-01-01T00:00:00Z" }));
  const env = { ...process.env, HARBOROPS_BROWSER_BASE_URL: "http://localhost", HARBOROPS_M24_COMBINED: "1", HARBOROPS_M24_FIXTURE: fixture,
    HARBOROPS_G18_FIXTURE: fixture, HARBOROPS_G18_STATE_DIR: directory, HARBOROPS_M24_STATE_DIR: directory, HARBOROPS_M24_CONTROL_DIR: directory, HARBOROPS_M24_A11Y_DIR: directory };
  for (const name of ["HARBOROPS_G3_JSON_REPORT", "HARBOROPS_G18_JSON_REPORT", "HARBOROPS_M23_JSON_REPORT", "HARBOROPS_M24_JSON_REPORT"]) delete env[name];
  for (const [suite, config] of Object.entries(SUITES)) {
    const run = spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test", "-c", config, "--list", "--reporter=json"],
      { cwd: path.join(root, "tests/browser"), env, encoding: "utf8", maxBuffer: 1 << 28 });
    if (run.status !== 0) fail(`${suite}: the case list failed: ${(run.stdout + run.stderr).slice(0, 600)}`);
    fs.writeFileSync(path.join(directory, `playwright-${suite}.json`), run.stdout);
  }
}
function readPlaywrightLists(directory) {
  return Object.fromEntries(Object.keys(SUITES).map(suite => {
    const cases = core.parsePlaywright(JSON.parse(fs.readFileSync(path.join(directory, `playwright-${suite}.json`), "utf8")));
    const byEngine = ENGINES.map(engine => cases.filter(item => item.engine === engine).map(item => item.name).sort());
    for (const list of byEngine) if (!list.length || core.differences(suite, byEngine[0], list).length) fail(`${suite}: the engines list different cases`);
    return [suite, byEngine[0]];
  }));
}
function dotnetLists(directory) {
  return Object.fromEntries(["Unit", "Contract", "Integration"].map(project =>
    [project, core.parseTestList(fs.readFileSync(path.join(directory, `dotnet-${project}.txt`), "utf8"))]));
}
const junit = file => core.parseJunit(fs.readFileSync(file, "utf8"));
const staticChecks = text => [...text.matchAll(/^(PASS|FAIL)\s+([A-Z]\d\d)\b/gm)].map(([, outcome, name]) => ({ name, outcome: outcome === "PASS" ? "Passed" : "Failed" }));

function lock(directory) {
  const has = name => fs.existsSync(path.join(directory, name));
  const notPassed = [], names = file => {
    const results = junit(path.join(directory, file));
    notPassed.push(...results.filter(result => result.outcome !== "Passed").map(result => result.name));
    return results.map(result => result.name).sort();
  };
  const next = {
    note: "Written by scripts/release/campaign.mjs lock. The campaign compares every result with these names, one by one.", locked: false,
    dotnet: has("dotnet-Integration.txt") ? dotnetLists(directory) : null,
    web: names("web.junit.xml"), node: names("node.junit.xml"), playwright: readPlaywrightLists(directory),
    playwrightSkips: expected?.playwrightSkips ?? { m23: [] }, m22Static: has("m22-static.log") ? staticChecks(fs.readFileSync(path.join(directory, "m22-static.log"), "utf8")).map(item => item.name).sort() : null,
    mutants: expected?.mutants ?? { "m14-mutations": 23, "m9-mutations": 20, "g13-mutations": 50, "g13-security": 4 }
  };
  // A list taken from a failing run is kept for the map check but never unlocks a campaign.
  next.locked = Boolean(next.dotnet && next.m22Static?.length) && !notPassed.length;
  fs.writeFileSync(path.join(root, EXPECTED), JSON.stringify(next, null, 1) + "\n");
  for (const name of notPassed) console.log("NOT PASSED " + name);
  console.log(`${next.locked ? "LOCKED" : "NOT LOCKED"}: web ${next.web.length}, node ${next.node.length}, ` +
    Object.entries(next.playwright).map(([suite, list]) => `${suite} ${list.length} per engine`).join(", ") +
    (next.dotnet ? `, .NET ${Object.values(next.dotnet).map(list => list.length).join("+")}` : ", no .NET list") + (next.m22Static ? "" : ", no M22 static list"));
}

// ---- exact accounting of one attempt
const trx = directory => files(directory, /\.trx$/i).flatMap(file => core.parseTrx(fs.readFileSync(file, "utf8")));
const report = file => fs.existsSync(file) ? core.parsePlaywright(JSON.parse(fs.readFileSync(file, "utf8"))) : [];
const rows = file => fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split(/\r?\n/).map(line => line.split("\t")) : [];
const only = (list, count, what) => list.length === count ? [] : [`${what}: ${list.length} result files, expected ${count}`];

function integrationProblems(stage, directory) {
  const mine = locked().dotnet.Integration.filter(test => core.stageOfTest(test, partitions) === stage), results = trx(path.join(directory, "trx"));
  const problems = [];
  if (stage === "crash-probe") {
    const manifest = path.join(directory, "crash/manifest.json");
    if (!fs.existsSync(manifest)) return ["crash-probe: no manifest"];
    return core.crashProblems(mine, JSON.parse(fs.readFileSync(manifest, "utf8")).records, trx(path.join(directory, "crash")));
  }
  problems.push(...core.resultProblems(stage, mine, results));
  for (const repeat of repeats.filter(item => item.stage === stage)) {
    const again = expected.dotnet.Integration.filter(test => new RegExp(repeat.match).test(core.shortName(test)));
    if (!again.length) problems.push(`${repeat.label}: the repeated test does not exist`);
    problems.push(...core.resultProblems(repeat.label, again, trx(path.join(directory, "repeat-" + repeat.label))));
  }
  return problems;
}
function browserProblems(stage, directory) {
  const engine = stage.slice("browsers-".length), specs = files(path.join(root, "tests/browser/specs"), /\.spec\.mjs$/), reports = files(path.join(directory, "playwright"), /\.json$/);
  return [...only(reports, specs.length, stage), ...core.playwrightProblems(stage, engine, locked().playwright.specs, reports.flatMap(report))];
}
// Label, exit code rows of the runners that keep a stages.tsv. The last row of a label counts; an earlier failure is reported.
function labelProblems(stage, directory, codeColumn) {
  const table = files(directory, /^stages\.tsv$/).flatMap(rows), problems = [];
  for (const label of labels[stage]) {
    const mine = table.filter(row => row[0] === label);
    if (mine.length !== 1) problems.push(`${stage}: ${label} has ${mine.length} results, expected 1`);
  }
  for (const row of table) if (row[codeColumn] !== "0") problems.push(`${stage}: ${row[0]} is ${row[codeColumn]}`);
  return problems;
}
function idProblems(stage, directory, wanted) {
  const table = files(directory, /^results\.tsv$/).flatMap(rows).filter(row => row[0] !== "id");
  return core.resultProblems(stage, wanted, table.map(row => ({ name: row[0], outcome: row[1] === "PASS" ? "Passed" : row[1] })));
}
function mutantProblems(name, results, control) {
  const killed = results.filter(item => item.killed), problems = [], want = locked().mutants[name];
  if (!control) problems.push(`${name}: the clean control did not pass`);
  if (new Set(results.map(item => item.name)).size !== results.length) problems.push(`${name}: a mutant is recorded twice`);
  if (results.length !== want || killed.length !== want) problems.push(`${name}: ${killed.length} of ${results.length} killed, expected ${want} of ${want}`);
  return problems;
}
const manifest = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
function pythonMutants(name, file) {
  const records = manifest(file)?.records ?? manifest(file)?.results ?? [];
  const outcome = item => item.outcome ?? item.verdict ?? item.result, first = records[0] ?? {};
  return mutantProblems(name, records.slice(1).map(item => ({ name: item.name ?? item.mutation, killed: outcome(item) === "KILLED" })), outcome(first) === "PASS");
}

const VERIFIERS = {
  "unit-contract": directory => ["Unit", "Contract"].flatMap(project =>
    core.resultProblems(project, locked().dotnet[project], trx(path.join(directory, "trx")).filter(result => result.name.startsWith(`HarborOps.${project}Tests.`)))),
  web: directory => core.resultProblems("web", locked().web, junit(path.join(directory, "web.junit.xml"))),
  "node-tests": directory => core.resultProblems("node-tests", locked().node, junit(path.join(directory, "node.junit.xml"))),
  incidents: directory => [...integrationProblems("incidents", directory),
    ...ENGINES.flatMap(engine => core.playwrightProblems("incidents", engine, locked().playwright.g18, report(path.join(directory, "playwright", engine + ".json"))))],
  "m23-interface": directory => {
    const cases = report(path.join(directory, "interface/report.json"));
    return ENGINES.flatMap(engine => core.playwrightProblems("m23-interface", engine, locked().playwright.m23, cases.filter(item => item.engine === engine), expected.playwrightSkips.m23));
  },
  "g18-journey": directory => {
    const steps = manifest(path.join(directory, "journey.json"))?.steps ?? [];
    return [...(steps.length === 9 ? [] : [`g18-journey: ${steps.length} steps, expected 9`]), ...steps.filter(step => !step.ok).map(step => `g18-journey: ${step.name} failed`)];
  },
  "m14-mutations": directory => {
    const results = manifest(path.join(directory, "mutations.json")) ?? [];
    return [...labelProblems("m14-mutations", directory, 2), ...mutantProblems("m14-mutations", results.map(item => ({ name: item.name, killed: item.killed })), true)];
  },
  "m14-offline": directory => labelProblems("m14-offline", directory, 2),
  "m9-mutations": directory => {
    const [control, ...results] = manifest(path.join(directory, "mutations-all.json")) ?? [{}];
    return mutantProblems("m9-mutations", results.map(item => ({ name: item.name, killed: item.status === "KILLED" })), control.status === "CLEAN");
  },
  "g13-mutations": directory => [...pythonMutants("g13-mutations", path.join(directory, "g13-mutations/manifest.json")),
    ...pythonMutants("g13-security", path.join(directory, "g13-security-mutations/manifest.json"))],
  "m19-recovery": directory => {
    // One upgrade check per migration, U03 onward, beside the checks that are written out.
    const migrations = files(path.join(root, "src/HarborOps.Infrastructure/Persistence/Migrations"), /^\d{14}_\w+\.cs$/).length;
    const fixed = gateMap().ids.G19.filter(id => id !== "U$");
    return idProblems("m19-recovery", directory, [...fixed, ...Array.from({ length: migrations }, (_, index) => "U" + String(index + 3).padStart(2, "0"))]);
  },
  "m20-security": directory => labelProblems("m20-security", directory, 2),
  "m22-static": directory => core.resultProblems("m22-static", locked().m22Static ?? [], staticChecks(fs.readFileSync(path.join(directory, "m22-static.log"), "utf8"))),
  "m22-rehearsal": directory => idProblems("m22-rehearsal", directory, gateMap().ids.G22.filter(id => id.startsWith("live ")).map(id => id.slice(5))),
  "m24-scenarios": directory => [...labelProblems("m24-scenarios", directory, 1), ...ENGINES.flatMap(engine => {
    const mine = spec => locked().playwright.m24.filter(name => name.startsWith("scenarios.spec") === spec);
    return [["scenarios", mine(true)], ["accessibility", mine(false)], ["release", expected.playwright.release]].flatMap(([name, wanted]) =>
      core.playwrightProblems("m24 " + name, engine, wanted, report(path.join(directory, "reports", `${name}-${engine}.json`))));
  })],
  "g17-full": directory => files(directory, /^g17-technical-assertion-ledger\.json$/).length ? [] : ["g17-full: no technical assertion ledger"],
  "g17-overhead": directory => manifest(path.join(directory, "judgement.json"))?.decision === "MET" ? [] : ["g17-overhead: the pre-registered limits are not met"],
  "m21-benchmark": directory => {
    const verdict = manifest(path.join(directory, "verdict.json"));
    return verdict?.result === "PASS" && verdict.criteria.every(item => item.result === "PASS") ? [] : ["m21-benchmark: the run did not pass every criterion"];
  }
};
function verify(stage, directory) {
  const problems = VERIFIERS[stage] ? VERIFIERS[stage](directory) : stage.startsWith("browsers-") ? browserProblems(stage, directory)
    : partitions.some(partition => partition.stage === stage) ? integrationProblems(stage, directory) : [];
  done(problems, `${stage}: every expected result is present once and passed`);
}

function verdict(evidence, out) {
  const attempts = rows(path.join(evidence, "attempts.tsv")).filter(row => row[0]), last = new Map(attempts.map(row => [row[0], row]));
  const state = stage => last.has(stage) ? last.get(stage)[2] === "0" ? "PASS" : "FAIL" : undefined;
  const { problems, resolved } = gateMap(), gates = {};
  for (const [gate, assertions] of Object.entries(resolved)) {
    const entries = Object.entries(assertions).map(([id, witnesses]) => ({ id, verdict: core.verdictOf(witnesses, state), witnesses }));
    gates[gate] = { summary: Object.fromEntries(core.counts(entries.map(entry => entry.verdict))), assertions: entries };
  }
  const missing = stages.filter(stage => !stage.optional && stage.phase !== "close" && !state(stage.id)).map(stage => stage.id);
  const failed = stages.filter(stage => state(stage.id) === "FAIL").map(stage => stage.id);
  const earlierFailures = attempts.filter(row => row[2] !== "0" && last.get(row[0]) !== row).map(row => ({ stage: row[0], attempt: row[1], exitCode: row[2] }));
  fs.writeFileSync(out, JSON.stringify({ decision: "NOT A GATE DECISION", missing, failed, earlierFailures, gates }, null, 2) + "\n");
  for (const [gate, { summary }] of Object.entries(gates)) console.log(gate, JSON.stringify(summary));
  for (const entry of earlierFailures) console.log(`EARLIER FAILED ATTEMPT ${entry.stage} ${entry.attempt}`);
  done([...problems, ...missing.map(id => `${id} has not run`), ...failed.map(id => `${id} failed`)], "every required stage passed; pending and unmet assertions are listed in " + out);
}

const stage = stages.find(item => item.id === args[0]);
switch (command) {
  case "check": check(args.includes("--ready")); break;
  case "stages": for (const item of stages.filter(item => item.phase === args[0] && !item.optional)) console.log([item.id, item.group ?? item.id, item.lock].join("\t")); break;
  case "field": if (!stage) fail("unknown stage " + args[0]); console.log([stage[args[1]] ?? ""].flat().join(",")); break;
  case "tests": console.log(sourceTests().filter(test => test.project === "Integration").map(test => test.name).join("\n")); break;
  case "filter": console.log(core.filterFor(args[0], locked().dotnet.Integration, partitions)); break;
  case "methods": console.log([...new Set(locked().dotnet.Integration.filter(test => core.stageOfTest(test, partitions) === args[0]).map(core.shortName))].join("\n")); break;
  case "lists": playwrightLists(args[0]); done([], "browser case lists written"); break;
  case "lock": lock(args[0]); break;
  case "inventory": {
    const now = dotnetLists(args[0]);
    done(["Unit", "Contract", "Integration"].flatMap(project => core.differences(project, locked().dotnet[project], now[project])), "the built tests are exactly the locked tests"); break;
  }
  case "lists-check": {
    const now = readPlaywrightLists(args[0]);
    done(Object.keys(SUITES).flatMap(suite => core.differences(suite, locked().playwright[suite], now[suite])), "the browser cases are exactly the locked cases"); break;
  }
  case "verify": verify(args[0], args[1]); break;
  case "verdict": verdict(args[0], args[1]); break;
  default: console.error("unknown command " + command); process.exit(2);
}
