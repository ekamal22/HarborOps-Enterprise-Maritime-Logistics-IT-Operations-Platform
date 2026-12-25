// Rules of the combined release campaign, each with a control that must be reported.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as core from "./release/campaign-core.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const { partitions, repeats } = JSON.parse(read("tests/release/partitions.json"));
const { stages } = JSON.parse(read("tests/release/stages.json"));
const passed = name => ({ name, outcome: "Passed" });

test("the committed stages, partition and assertion map are complete", () => {
  const output = execFileSync(process.execPath, [path.join(root, "scripts/release/campaign.mjs"), "check"], { encoding: "utf8" });
  assert.match(output, /assertions of 13 gates are mapped/);
});

test("a missing, skipped, failed, duplicated or unexpected result is reported", () => {
  const expected = ["A.One", "A.Two(x: 1)", "A.Two(x: 2)"], all = expected.map(passed);
  assert.deepEqual(core.resultProblems("s", expected, all), []);
  assert.match(core.resultProblems("s", expected, all.slice(1)).join(), /missing A\.One/);
  assert.match(core.resultProblems("s", expected, [...all, all[0]]).join(), /2 results for A\.One/);
  assert.match(core.resultProblems("s", expected, [...all, passed("A.Three")]).join(), /unexpected A\.Three/);
  for (const outcome of ["Failed", "NotExecuted", "Skipped"])
    assert.match(core.resultProblems("s", expected, [{ name: "A.One", outcome }, ...all.slice(1)]).join(), new RegExp(outcome + " A\\.One"));
  assert.equal(core.resultProblems("s", expected, []).length, 3);
});

test("result files keep repeated rows, theory arguments and outcomes", () => {
  const trx = `<Results><UnitTestResult testName="N.A.Two(x: &quot;a&amp;b&quot;)" outcome="Passed" />
    <UnitTestResult outcome="NotExecuted" testName="N.A.One"><Output/></UnitTestResult><UnitTestResult testName="N.A.One" outcome="Passed" /></Results>`;
  assert.deepEqual(core.parseTrx(trx), [passed("N.A.Two(x: \"a&b\")"), { name: "N.A.One", outcome: "NotExecuted" }, passed("N.A.One")]);
  const junit = `<testcase name="ok" file="E:\\r\\a.test.mjs"/><testcase name="bad" file="/r/b.test.mjs"><failure>x</failure></testcase><testcase name="later" file="b.test.mjs"><skipped/></testcase>`;
  assert.deepEqual(core.parseJunit(junit).map(item => item.name + "=" + item.outcome), ["a.test.mjs: ok=Passed", "b.test.mjs: bad=Failed", "b.test.mjs: later=Skipped"]);
  assert.deepEqual(core.parseTestList("x\nThe following Tests are available:\n    N.B\n    N.A\n"), ["N.A", "N.B"]);
  assert.throws(() => core.parseTestList("build failed"), /no test list/);
});

test("a browser case that is skipped, retried or run in another engine is reported", () => {
  const item = (name, change) => ({ engine: "firefox", name, status: "expected", attempts: 1, ...change });
  const run = (...cases) => core.playwrightProblems("s", "firefox", ["a", "b"], cases, ["b"]);
  const skipped = item("b", { status: "skipped" });
  assert.deepEqual(run(item("a"), skipped), []);
  assert.match(run(item("a", { status: "skipped" }), skipped).join(), /skipped a/);
  assert.match(run(item("a", { status: "flaky", attempts: 2 }), skipped).join(), /flaky a.*ran 2 times/);
  assert.match(run(item("a", { engine: "webkit" }), skipped).join(), /ran in webkit/);
  assert.match(run(item("a"), item("b")).join(), /must be skipped/);
  assert.match(run(item("a")).join(), /missing b/);
});

test("a killed crash phase needs its own verified record", () => {
  const expected = ["HarborOps.IntegrationTests.G13G15CrashRecoveryTests.PhaseA", "HarborOps.IntegrationTests.G13G15CrashRecoveryTests.Check"];
  const good = [{ phase: "PhaseA", result: "KILLED_AND_VERIFIED" }], results = [passed(expected[1])];
  assert.deepEqual(core.crashProblems(expected, good, results), []);
  assert.match(core.crashProblems(expected, [], results).join(), /missing .*PhaseA/);
  assert.match(core.crashProblems(expected, [{ phase: "PhaseA", result: "NOT_KILLED" }], results).join(), /NOT_KILLED/);
  assert.match(core.crashProblems(expected, [...good, ...good], results).join(), /recorded 2 times/);
  assert.match(core.crashProblems(expected, [...good, { phase: "Other", result: "KILLED_AND_VERIFIED" }], results).join(), /unknown phase/);
});

test("every integration test belongs to one stage and its filter selects exactly that stage", () => {
  const names = execFileSync(process.execPath, [path.join(root, "scripts/release/campaign.mjs"), "tests"], { encoding: "utf8" }).trim().split(/\r?\n/)
    .map(name => "HarborOps.IntegrationTests." + name);
  assert.ok(names.length > 500);
  const selects = (filter, name) => filter.split("|").some(part => part.startsWith("FullyQualifiedName~")
    ? name.includes(part.slice("FullyQualifiedName~".length)) : name === part.slice("FullyQualifiedName=".length));
  const used = [...new Set(partitions.map(partition => partition.stage))];
  const filters = Object.fromEntries(used.map(stage => [stage, core.filterFor(stage, names, partitions)]));
  for (const name of names) assert.deepEqual(used.filter(stage => selects(filters[stage], name)), [core.stageOfTest(name, partitions)], name);
  assert.throws(() => core.filterFor("nothing", names, partitions), /no test belongs/);
  for (const repeat of repeats) assert.ok(stages.some(stage => stage.id === repeat.stage));
});

test("the stage list rejects unknown, unlisted, misordered and misplaced stages", () => {
  const good = [{ id: "one", phase: "functional", lock: "held", minutes: 1 }, { id: "two", phase: "idle", lock: "held", minutes: 1, needs: ["one"], timing: true }];
  const change = (index, value) => good.map((stage, at) => at === index ? { ...stage, ...value } : stage);
  assert.deepEqual(core.stageProblems(good, ["one", "two"]), []);
  assert.match(core.stageProblems(good, ["one"]).join(), /two: the runner has no function/);
  assert.match(core.stageProblems(good, ["one", "two", "three"]).join(), /unlisted stage three/);
  assert.match(core.stageProblems([good[1], good[0]], ["one", "two"]).join(), /not an earlier stage/);
  assert.match(core.stageProblems(change(1, { phase: "functional" }), ["one", "two"]).join(), /belongs to the idle phase/);
  assert.match(core.stageProblems(change(1, { id: "one", needs: [] }), ["one"]).join(), /listed twice/);
  assert.match(core.stageProblems(change(0, { minutes: 0 }), ["one", "two"]).join(), /estimate/);
});

test("an assertion without a stage, or with a witness that does not exist, fails the map", () => {
  const known = { stages: new Set(["web"]), tests: ["A.One"], stageOf: name => name === "A.One" ? "web" : undefined, cases: [{ suite: "specs", name: "x > opens" }],
    suiteStages: { specs: ["web"] }, specs: ["auth"], phases: ["Phase"], nodeTests: [{ name: "a.test.mjs: rule", stage: "web" }] };
  const problems = (gate, ids = ["A1"], evidence = {}) => core.mapProblems({ gates: { G: gate } }, { G: ids }, evidence, known).problems.join();
  for (const witness of ["stage:web", "test:A", "test:One", "case:opens", "spec:auth", "crash:Phase", "node:rule", "pending:reviewer", "unmet:x", "accepted:x"])
    assert.equal(problems({ assertions: { A1: [witness] } }), "", witness);
  assert.match(problems({}), /A1 is not mapped/);
  assert.match(problems({ assertions: { A1: [] } }), /A1 is not mapped/);
  for (const witness of ["stage:none", "test:Two", "case:none", "spec:none", "crash:none", "node:none", "claim:done"]) assert.match(problems({ assertions: { A1: [witness] } }), /no such|unknown/, witness);
  assert.match(problems({ patterns: { A1: ["stage:web"] } }, ["A1", "A10"]), /A10 is not mapped/);
  assert.match(problems({ assertions: { A1: ["stage:web"], A2: ["stage:web"] } }), /the map names A2/);
  assert.match(problems({ assertions: { A1: ["stage:web"] } }, ["A1", "A1"]), /listed 2 times/);
  assert.match(problems({ patterns: { ".*": ["stage:web"] } }, ["A1"], { A1: [{ kind: "guess", id: "x" }] }), /unknown witness kind/);
  assert.throws(() => core.assertionIds({ file: "f", anchors: { A: "gone" } }, () => "text"), /is not in f/);
});

test("only executed and passed stages give a pass", () => {
  const on = (...items) => items.map(item => item.includes(":") ? { disposition: item.split(":")[0] } : { stages: [item] });
  const state = stage => ({ good: "PASS", bad: "FAIL" })[stage];
  assert.equal(core.verdictOf(on("good"), state), "PASS");
  assert.equal(core.verdictOf(on("good", "bad"), state), "FAIL");
  assert.equal(core.verdictOf(on("good", "absent"), state), "NOT_EXECUTED");
  assert.equal(core.verdictOf([], state), "NOT_EXECUTED");
  assert.equal(core.verdictOf(on("good", "pending:"), state), "PENDING_DECISION");
  assert.equal(core.verdictOf(on("good", "unmet:"), state), "NOT_MET");
  assert.equal(core.verdictOf(on("accepted:"), state), "EARLIER_RECORD_NOT_RERUN");
  assert.equal(core.verdictOf(on("accepted:", "good"), state), "PASS_WITH_EARLIER_RECORD");
  assert.equal(core.verdictOf(on("pending:", "bad"), state), "FAIL");
});
