import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

// Builds the per-scenario disposition of G13-S01 to G13-S24 (assertion G13-S25-A02) from the assertion inventory and
// refuses any witness that does not exist in the source. It proves that the evidence is defined, never that it passed.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const target = "docs/G13_S25_A02_SCENARIO_DISPOSITION_20261225.md";
const read = file => fs.readFileSync(path.join(repo, file), "utf8");
const list = (folder, end) => fs.readdirSync(path.join(repo, folder), {recursive: true})
  .map(String).filter(file => file.endsWith(end) && !/(^|[\\/])(bin|obj|node_modules)[\\/]/.test(file))
  .map(file => folder + "/" + file.replaceAll("\\", "/"));

const PENDING = "Pending combined campaign";
// Outputs of runner stages, not named cases. The combined campaign must produce each of them.
const STAGES = {
  "step:build": "warning-free Release build", "step:unit": "unit tests", "step:contract": "contract tests",
  "step:web-build": "web type check and build", "step:web-test": "web tests", "step:contracts": "API contract check",
  "step:planning": "documentation checks", "step:csp": "content security policy check",
  "budget:G13": "85,000 shipment scale run, 30 samples", "postgres_resources:G13": "database container CPU and memory samples",
  "job:combined_regressions": "M10, M11 and M12 regressions", "job:database": "all M13 and M16 integration tests",
  "scan:dependencies": "dependency, image and secret scans"
};
const NOTES = {
  "G13-S01": "A01: definitions approved 2026-11-08, amended 2026-12-25 for the consistency mechanism only. A04: limits recorded as a delegated decision on 2026-12-25; the idle removal and lag alert targets are NOT MET by default.",
  "G13-S14": "Signing out ends access to a stored report but does not free its quota place before expiry. That behaviour is assessed separately and is not changed here.",
  "G13-S15": "A01 names a repeatable-read snapshot. The mechanism is one READ COMMITTED statement, as amended. The test named `RepeatableReadReport...` checks uncommitted data, not that isolation level. The 2026-12-25 check found that the evaluation instant could precede the data by the admission wait; fixed with a failing-first test and a mutant.",
  "G13-S18": "The upgrade test starts from the thirteen-migration baseline named in its title. Later migrations are covered by the ordering and model tests; the campaign must run all three on the integrated source.",
  "G13-S19": "A02: no natural serialization conflict is expected under READ COMMITTED, so its witness injects the error. A13: cleanup stays off by default.",
  "G13-S20": "The original single report for 170,000 realistic shipments was superseded on 2026-11-11, not met. Timing results need an otherwise idle machine. Builds of two organizations at once can all time out, an open defect that no assertion here covers. A07: see G13-S01-A04.",
  "G13-S22": "A01, A04 and A05 also rely on whole-stage results, which are weaker than a named case.",
  "G13-S24": "Two mutants are killed by a database constraint rather than by the predicate itself, as review round 3 recorded (F5). A06 depends on advisory data on the day of the campaign."
};

export function collect() {
  const inventory = JSON.parse(read("docs/G13_G15_ASSERTION_INVENTORY_20261109.json"));
  const tests = new Map();
  for (const file of list("tests", ".cs"))
    for (const [, name] of read(file).matchAll(/^\s*public (?:static )?(?:async )?(?:Task|void) (\w+)\(/gm))
      tests.set(name, [...(tests.get(name) ?? []), path.posix.basename(file, ".cs")]);
  const mutants = new Set(["g13-mutation-campaign.py", "g13-security-mutation-campaign.py", "g15-mutation-campaign.py"]
    .flatMap(file => [...read("scripts/" + file).matchAll(/^\s*\(\s*"([a-z0-9-]+)",/gm)].map(match => match[1])));
  const crash = read("scripts/g13-g15-process-crash.py");
  const specs = list("tests/browser/specs", ".mjs").map(file => ({file, text: read(file)}));
  const missing = [];
  const locate = ({kind, id}) => {
    if (kind === "test") return tests.has(id) ? `\`${tests.get(id)[0]}.${id}\`` : null;
    if (kind === "mutant") return mutants.has(id) ? `mutant \`${id}\`` : null;
    if (kind === "crash") return crash.includes(`"${id}"`) ? `crash phase \`${id}\`` : null;
    if (kind === "browser") return specs.some(spec => spec.file.endsWith(`/${id}.spec.mjs`)) ? `browser specification \`${id}\` in three engines` : null;
    if (kind === "browser_case") return specs.some(spec => spec.text.includes(id)) ? `browser case "${id}"` : null;
    return STAGES[kind + ":" + id] ? `stage: ${STAGES[kind + ":" + id]}` : null;
  };
  const scenarios = inventory.scenarios.filter(item => /^G13-S(0[1-9]|1\d|2[0-4])$/.test(item.scenario)).map(item => ({
    id: item.scenario,
    assertions: item.assertions.map(assertion => ({
      id: assertion.id, requirement: assertion.requirement, kind: assertion.kind,
      witnesses: assertion.evidence.map(evidence => {
        const found = locate(evidence);
        if (!found) missing.push(`${assertion.id}: ${evidence.kind} ${evidence.id}`);
        return found;
      })
    }))
  }));
  for (const {assertions} of scenarios)
    for (const {id, kind, witnesses} of assertions)
      if (kind === "automated" && !witnesses.length) missing.push(id + ": no witness");
  return {scenarios, missing};
}

export function render({scenarios}) {
  const all = scenarios.flatMap(item => item.assertions);
  const automated = all.filter(item => item.kind === "automated").length;
  const lines = ["# G13-S25-A02: Disposition of the 24 Prior Scenarios, 2026-12-25", "",
    "**Status: witnesses located, results pending.** This is the implementer's disposition for the reviewer to check. It is not a review, a test result or an acceptance.", "",
    `The table covers ${scenarios.length} scenarios and ${all.length} assertions: ${automated} automated and ${all.length - automated} policy. It is generated from the [assertion inventory](G13_G15_ASSERTION_INVENTORY_20261109.json) by \`node scripts/g13-scenario-disposition.mjs\`, which fails when a named test, mutant, crash phase or browser case is absent from the source. \`--check\` compares this file with the source.`, "",
    `**Disposition used for every automated assertion:** the named witness exists in the source; its result is "${PENDING}". Results of earlier campaigns belong to other source revisions and are not carried over; their raw files no longer exist.`, "",
    "Context: [verification plan](M13_VERIFICATION_PLAN.md), [review round 3](G13_S25_INDEPENDENT_REVIEW_ROUND3_20261111.md), [conditional decision](G13_S25_CONDITIONAL_ACCEPTANCE_DECISION_20261112.md), [open conditions](G13_OPEN_CONDITIONS_20261225.md).", ""];
  for (const {id, assertions} of scenarios) {
    lines.push(`## ${id}`, "");
    if (NOTES[id]) lines.push(`**Note:** ${NOTES[id]}`, "");
    lines.push("| Assertion | Requirement | Witness | Result |", "| --- | --- | --- | --- |");
    for (const {id: assertion, requirement, kind, witnesses} of assertions)
      lines.push(`| ${assertion.slice(8)} | ${requirement} | ${kind === "automated" ? witnesses.join("; ") : "Policy record, see note"} | ${kind === "automated" ? PENDING : "For the gate decision"} |`);
    lines.push("");
  }
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = collect();
  for (const item of result.missing) console.error("Missing witness: " + item);
  if (result.missing.length) process.exit(1);
  const text = render(result);
  if (process.argv.includes("--check")) {
    if (read(target).replaceAll("\r\n", "\n") !== text) { console.error(target + " is out of date"); process.exit(1); }
  } else fs.writeFileSync(path.join(repo, target), text);
  console.log(`${result.scenarios.length} scenarios, every named witness exists in the source`);
}
