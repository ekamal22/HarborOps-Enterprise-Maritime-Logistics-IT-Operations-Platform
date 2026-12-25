import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {CURRENT_STATE_RULES, FORBIDDEN_ACCEPTANCE_CLAIMS, currentStateProblems, forbiddenClaimProblems, g17StatementProblems,
  G17_CURRENT_STATEMENTS, unlabelledG17DenialProblems, G18_CURRENT_STATEMENTS, g18StatementProblems}
  from "./planning-current-state.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = relative => fs.readFileSync(path.join(repo, relative), "utf8");
const docs = () => ({status: read("docs/STATUS.md"), roadmap: read("docs/ROADMAP.md"), contributors: read("docs/CONTRIBUTING.md"),
  readme: read("README.md"), acceptance: read("docs/ACCEPTANCE_CRITERIA.md")});

test("the real documents state the current accepted-gate set and G17 as accepted for integration only", () => {
  assert.deepEqual(currentStateProblems(docs()), []);
  assert.deepEqual(g17StatementProblems(docs()), []);
  assert.deepEqual(unlabelledG17DenialProblems(docs()), []);
});

test("each current-state rule fails on its own when its statement is removed", () => {
  const original = docs();
  const edits = {
    "status-accepted-set": d => { d.status = d.status.replaceAll("M0-M12/G0-G12 and M16/G16 are accepted and integrated", "some gates are accepted"); },
    "status-m11-ledger": d => { d.status = d.status.replace("G11 ACCEPTED, merged in PR #33", "G11 acceptance pending"); },
    "status-m12-ledger": d => { d.status = d.status.replace("G12 ACCEPTED, merged in PR #33", "G12 acceptance pending"); },
    "status-g13-conditional": d => { d.status = d.status.replace("G13 conditionally accepted", "G13 accepted"); },
    "status-g15-accepted": d => { d.status = d.status.replace("G15 and S25 ACCEPTED", "G15 pending"); },
    "status-g14-planned": d => { d.status = d.status.replace(/(\| \*\*M14 [^|]*\*\* \| )Planned/, "$1Accepted"); },
    "roadmap-accepted-set": d => { d.roadmap = d.roadmap.replace("G0-G12, G15 and G16 accepted and merged", "G0-G12 accepted"); },
    "roadmap-release-pending": d => { d.roadmap = d.roadmap.replace("G24 release acceptance remain pending", "G24 release is accepted"); },
    "contributors-accepted-set": d => { d.contributors = d.contributors.replace("G0-G12, G15 and G16 are accepted and integrated. G13 remains conditionally accepted", "gates are accepted"); }
  };
  assert.deepEqual(Object.keys(edits).sort(), CURRENT_STATE_RULES.map(r => r.id).sort(), "every rule has a negative control");
  for (const [id, edit] of Object.entries(edits)) {
    const changed = structuredClone(original);
    edit(changed);
    const problems = currentStateProblems(changed);
    assert.ok(problems.some(p => p.startsWith(id + ":")), `${id}: ${JSON.stringify(problems)}`);
    assert.equal(problems.length, 1, `${id} fails alone`);
  }
});

test("the stale phrases that caused the four historical failures are not required any more", () => {
  const checker = read("scripts/check-planning-docs.mjs");
  assert.ok(!checker.includes('status.includes("G0-G12 and G16 are accepted")'));
  assert.ok(!checker.includes('"G13-G15 and G17-G24 remain open"'));
  assert.ok(!checker.includes('["Contributors",contributors,"G0-G12 and G16 are accepted"]'));
});

test("a later gate stated as accepted is rejected, while prerequisites and quoted denials are not claims", () => {
  const claims = [
    "**G17 ACCEPTED** on 2026-11-20", "G17 accepted 2026-11-20", "G17 accepted on 2026-11-20", "G17-S25 ACCEPTED",
    "**G19 Accepted**", "g19 ACCEPTED", "G19 Is Accepted", "G19 acceptance was granted", "M17 is accepted",
    "M19 has been accepted", "M19 Accepted", "G24 ACCEPTED", "G20 accepted 2027-01-01", "G19 was accepted", "G14 ACCEPTED", "M14 is accepted"
  ];
  for (const claim of claims) assert.equal(forbiddenClaimProblems({file: claim}).length >= 1, true, claim);
  const notClaims = [
    "G17 NOT ACCEPTED; acceptance pending", "G17 not accepted", "G19 is not accepted", "Entry: G17 accepted, G16 accepted before work packages",
    "| G18 accepted, G19 accepted | G20 |", "Once G17 is accepted, M18 can consume diagnostics", "G17 is accepted for integration",
    "G13-G15 and G17-G24 remain open", "G16 accepted", "G15-S25 ACCEPTED", "M16 is accepted",
    "**G18 Accepted with disclosed deviations; Integrated.**", "G18 ACCEPTED with disclosed deviations, and integrated",
    "G18 was accepted on 2026-12-24", "M18 is accepted"
  ];
  for (const text of notClaims) assert.deepEqual(forbiddenClaimProblems({file: text}), [], text);
  assert.equal(FORBIDDEN_ACCEPTANCE_CLAIMS.length, 5);
});

test("the G18 acceptance and its deviation are recognised in any case and individually required", () => {
  const original = docs();
  assert.deepEqual(g18StatementProblems(original), []);
  const upper = Object.fromEntries(Object.entries(original).map(([k, v]) => [k, v.toUpperCase()]));
  assert.deepEqual(g18StatementProblems(upper), []);
  for (const rule of G18_CURRENT_STATEMENTS) {
    const changed = structuredClone(original);
    changed[rule.doc] = rule.id.startsWith("g18-accepted")
      ? changed[rule.doc].replace(/with disclosed deviations/gi, "without reservation")
      : changed[rule.doc].replace(/NOT MET/gi, "PASS");
    assert.deepEqual(g18StatementProblems(changed), [rule.id + " is missing"], rule.id);
  }
});

test("a current summary that still calls G18 not yet integrated is rejected", () => {
  for (const doc of ["status", "roadmap", "readme", "acceptance"]) {
    const changed = docs();
    changed[doc] += "\nG18 is not yet Integrated.";
    assert.deepEqual(g18StatementProblems(changed), ["g18-accepted-" + doc + " is missing"], doc);
  }
});

test("the generated graph view states the G18 acceptance and keeps later gates unaccepted", () => {
  const view = read("docs/EXECUTION_GRAPH.md");
  assert.match(view, /G18 is Accepted with disclosed deviations and Integrated/);
  assert.match(view, /G14 and G19-G24 are not accepted/);
  assert.deepEqual(forbiddenClaimProblems({view}), []);
  const run = spawnSync(process.execPath, [path.join(repo, "scripts", "render-execution-graph.mjs"), "--check"], {encoding: "utf8", cwd: repo});
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test("the G17 statements are individually required", () => {
  const original = docs();
  const removals = {
    integration: ["G17 is accepted for integration", "G17 is accepted"],
    signature: ["signed S25-A03/F06 record is outstanding", "record is complete"],
    overhead: ["P09 overhead must be optimized and remeasured before G24", "P09 is closed"],
    pass: ["QUALIFIED PASS", "pass"]
  };
  for (const rule of G17_CURRENT_STATEMENTS) {
    const [from, to] = removals[rule.id === "p09-qualified-pass" ? "pass" : rule.id.split("-")[1]];
    const changed = structuredClone(original);
    changed[rule.doc] = changed[rule.doc].replaceAll(from, to);
    assert.deepEqual(g17StatementProblems(changed), [rule.id + " is missing"], rule.id);
  }
});

test("a G17 denial without a Historical label is rejected, and a labelled one is kept", () => {
  for (const line of ["**G17 NOT ACCEPTED; acceptance pending**", "**Current G17 policy checkpoint:** G17 NOT ACCEPTED", "G17 is not accepted.",
    "Historical note without a heading. G17 not accepted"])
    assert.equal(unlabelledG17DenialProblems({file: line}).length, 1, line);
  for (const line of ["**Historical G17 checkpoint (2026-11-14):** G17 NOT ACCEPTED", "- **Historical M17 note:** G17 is not accepted",
    "G17 is accepted for integration", "G14 and G19-G24 are not accepted"])
    assert.deepEqual(unlabelledG17DenialProblems({file: line}), [], line);
});

test("the checker passes on the repository and fails when a current statement is removed", () => {
  const run = spawnSync(process.execPath, [path.join(repo, "scripts", "check-planning-docs.mjs")], {encoding: "utf8", cwd: repo});
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /Planning docs are internally consistent/);
});
