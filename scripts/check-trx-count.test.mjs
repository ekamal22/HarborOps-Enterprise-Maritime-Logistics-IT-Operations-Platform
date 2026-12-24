import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {trxProblems} from "./check-trx-count.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts", "check-trx-count.mjs");
const name = "ExampleTests.TheCase";
const trx = (results, counters = {}) => {
  const passed = results.filter(r => r[1] === "Passed").length;
  const c = {total: results.length, executed: results.length, passed, failed: 0, notExecuted: 0, ...counters};
  return `<TestRun><Results>${results.map(([t, o]) => `<UnitTestResult testName="HarborOps.IntegrationTests.${t}" outcome="${o}" />`).join("")}</Results>` +
    `<ResultSummary outcome="Completed"><Counters ${Object.entries(c).map(([k, v]) => `${k}="${v}"`).join(" ")} /></ResultSummary></TestRun>`;
};

test("exactly the expected case is accepted", () => {
  assert.deepEqual(trxProblems(trx([[name, "Passed"]]), 1, name), []);
  assert.deepEqual(trxProblems(trx([[name + "(value: 1)", "Passed"], [name + "(value: 2)", "Passed"]]), 2, name), []);
});
test("a filter that matched nothing is refused", () => {
  assert.notDeepEqual(trxProblems(trx([]), 1, name), []);
  assert.notDeepEqual(trxProblems("<TestRun />", 1, name), []);
});
test("extra, skipped, failed and different cases are refused", () => {
  assert.notDeepEqual(trxProblems(trx([[name, "Passed"], [name + "AndMore", "Passed"]]), 1, name), []);
  assert.notDeepEqual(trxProblems(trx([[name, "NotExecuted"]], {executed: 0, notExecuted: 1}), 1, name), []);
  assert.notDeepEqual(trxProblems(trx([[name, "Failed"]], {failed: 1}), 1, name), []);
  assert.notDeepEqual(trxProblems(trx([["OtherExampleTests.TheCase", "Passed"]]), 1, name), []);
  assert.notDeepEqual(trxProblems(trx([[name + "AndMore", "Passed"]]), 1, name), []);
});
test("the command fails for a missing file, an empty run and a count below one", t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "trx-count-"));
  t.after(() => fs.rmSync(folder, {recursive: true, force: true}));
  const run = (file, count) => spawnSync(process.execPath, [script, path.join(folder, file), count, name]).status;
  fs.writeFileSync(path.join(folder, "one.trx"), trx([[name, "Passed"]]));
  fs.writeFileSync(path.join(folder, "none.trx"), trx([]));
  assert.equal(run("one.trx", "1"), 0);
  assert.equal(run("none.trx", "1"), 1);
  assert.equal(run("absent.trx", "1"), 1);
  assert.equal(run("none.trx", "0"), 2);
});

test("every isolated baseline case is checked, and names one existing test", () => {
  const runner = fs.readFileSync(path.join(repo, "scripts", "verify-baseline-local.sh"), "utf8");
  const body = heading => runner.match(new RegExp(`^${heading}\\(\\) \\{\\n([\\s\\S]*?)^\\}`, "m"))?.[1] ?? "";
  assert.match(body("stage_isolated"), /step "tests-isolated-\$label" isolated_case "\$name" "\$label" \|\| failed=1/);
  const steps = body("isolated_case").replace(/\s*\\\n\s*/g, " ");
  // A result left by an earlier run must not be read as this run's result, and a failed run must not reach the check.
  assert.match(steps, /rm -f "\$trx" &&\s+dotnet_test Integration "base-isolated-\$2" "FullyQualifiedName~\$1" &&\s+node scripts\/check-trx-count\.mjs "\$trx" 1 "\$1"/);

  const cases = runner.match(/^isolated_cases=\(\n([\s\S]*?)^\)/m)[1].trim().split(/\s+/);
  assert.ok(cases.length > 0);
  const folder = path.join(repo, "tests", "HarborOps.IntegrationTests");
  const sources = fs.readdirSync(folder).filter(file => file.endsWith(".cs")).map(file => fs.readFileSync(path.join(folder, file), "utf8"));
  for (const entry of cases) {
    const [type, method] = entry.split(".");
    const owners = sources.filter(source => new RegExp(`class ${type}\\b`).test(source));
    assert.equal(owners.length, 1, `${type} is declared once`);
    const matches = owners[0].match(new RegExp(`public (?:async )?(?:Task|void) ${method}\\w*\\(`, "g")) ?? [];
    assert.equal(matches.length, 1, `${entry} selects one test`);
  }
});
