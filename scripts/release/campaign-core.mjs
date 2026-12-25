// Pure rules of the combined release campaign (scripts/verify-release-local.sh). No file, process or container access:
// every function takes its data as arguments, so each rule has a negative control in scripts/verify-release.test.mjs.

const decode = text => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
  .replace(/&#x([0-9A-Fa-f]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number))).replace(/&amp;/g, "&");
const squash = text => text.replace(/\s+/g, " ").trim();
const attribute = (source, name) => {
  const match = source.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return match ? decode(match[1]) : undefined;
};
export const counts = names => names.reduce((map, name) => map.set(name, (map.get(name) ?? 0) + 1), new Map());

// "HarborOps.IntegrationTests.Class.Method(arguments)" to "Class.Method".
export function shortName(test) {
  return test.replace(/\(.*$/s, "").replace(/^HarborOps\.\w+\./, "");
}

export function parseTrx(xml) {
  return [...xml.matchAll(/<UnitTestResult\b([^>]*)>/g)].map(([, attributes]) =>
    ({ name: squash(attribute(attributes, "testName") ?? ""), outcome: attribute(attributes, "outcome") ?? "missing" }));
}

// The indented block that "dotnet test --list-tests" prints.
export function parseTestList(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => /The following Tests are available:/.test(line));
  if (start < 0) throw new Error("no test list in the output");
  return lines.slice(start + 1).filter(line => /^ {4}\S/.test(line)).map(squash).sort();
}

// Node's junit reporter. A test is named by its file and title; skipped and todo cases are not passes.
export function parseJunit(xml) {
  return [...xml.matchAll(/<testcase\b((?:\s+[\w:-]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, attributes, body]) => {
    const file = (attribute(attributes, "file") ?? "").split(/[\\/]/).at(-1);
    return { name: file + ": " + squash(attribute(attributes, "name") ?? ""),
      outcome: /<(failure|error)\b/.test(body ?? "") ? "Failed" : /<skipped\b/.test(body ?? "") ? "Skipped" : "Passed" };
  });
}

export function parsePlaywright(report) {
  const cases = [];
  const walk = (suite, path) => {
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? [])
      cases.push({ engine: test.projectName, name: [...path, spec.title].map(squash).join(" > "), status: test.status,
        attempts: test.results?.length ?? 0 });
    for (const child of suite.suites ?? []) walk(child, [...path, child.title]);
  };
  for (const suite of report.suites ?? []) walk(suite, [suite.title]);
  return cases;
}

// ---- partition of the .NET integration tests over the stages

export function stageOfTest(test, partitions) {
  const name = shortName(test);
  return partitions.find(partition => new RegExp(partition.match).test(name))?.stage;
}

// The filter names whole classes where it can and single methods where a class is split over stages.
export function filterFor(stage, tests, partitions) {
  const classes = new Map();
  for (const test of tests) {
    const name = shortName(test), owner = name.replace(/\.[^.]+$/, ""), method = name.split(".").at(-1);
    const entry = classes.get(owner) ?? { mine: new Set(), others: false };
    if (stageOfTest(test, partitions) === stage) entry.mine.add(method); else entry.others = true;
    classes.set(owner, entry);
  }
  const parts = [];
  for (const [owner, { mine, others }] of [...classes].sort(([a], [b]) => a < b ? -1 : 1)) {
    if (!mine.size) continue;
    if (!others) parts.push(`FullyQualifiedName~.${owner}.`);
    else for (const method of [...mine].sort()) parts.push(`FullyQualifiedName=HarborOps.IntegrationTests.${owner}.${method}`);
  }
  if (!parts.length) throw new Error(`no test belongs to ${stage}`);
  return parts.join("|");
}

// ---- comparison with the locked expectations

export function differences(label, expected, actual) {
  const want = counts(expected), have = counts(actual), problems = [];
  for (const [name, count] of want) {
    const found = have.get(name) ?? 0;
    if (found < count) problems.push(`${label}: missing ${name}${count > 1 ? ` (${found} of ${count})` : ""}`);
    if (found > count) problems.push(`${label}: ${found} results for ${name}, expected ${count}`);
  }
  for (const name of have.keys()) if (!want.has(name)) problems.push(`${label}: unexpected ${name}`);
  return problems;
}

export function resultProblems(label, expected, results) {
  return [...differences(label, expected, results.map(result => result.name)),
    ...results.filter(result => result.outcome !== "Passed").map(result => `${label}: ${result.outcome} ${result.name}`)];
}

// A crash phase is killed on purpose, so it has a record of the probe instead of a passed result.
export function crashProblems(expected, records, results) {
  const problems = [], phases = records.map(record => record.phase), names = new Set(expected.map(shortName));
  for (const record of records) {
    if (record.result !== "KILLED_AND_VERIFIED") problems.push(`crash-probe: ${record.phase} is ${record.result}`);
    if (!names.has("G13G15CrashRecoveryTests." + record.phase)) problems.push(`crash-probe: unknown phase ${record.phase}`);
  }
  for (const [phase, count] of counts(phases)) if (count > 1) problems.push(`crash-probe: ${phase} was recorded ${count} times`);
  const rest = expected.filter(test => !phases.includes(shortName(test).split(".").at(-1)));
  return [...problems, ...resultProblems("crash-probe", rest, results)];
}

// expected: case names for one engine. allowedSkips: names that must be skipped, never silently absent or passed.
export function playwrightProblems(label, engine, expected, cases, allowedSkips = []) {
  const problems = differences(`${label}/${engine}`, expected, cases.map(item => item.name));
  for (const item of cases) {
    if (item.engine !== engine) problems.push(`${label}/${engine}: ${item.name} ran in ${item.engine}`);
    if (allowedSkips.includes(item.name)) {
      if (item.status !== "skipped") problems.push(`${label}/${engine}: ${item.name} must be skipped, is ${item.status}`);
    } else if (item.status !== "expected") problems.push(`${label}/${engine}: ${item.status} ${item.name}`);
    if (item.attempts > 1) problems.push(`${label}/${engine}: ${item.name} ran ${item.attempts} times`);
  }
  return problems;
}

// ---- stage list

export function stageProblems(stages, runnerFunctions) {
  const problems = [], seen = new Set();
  for (const stage of stages) {
    if (!/^[a-z0-9-]+$/.test(stage.id ?? "")) problems.push(`invalid stage id ${stage.id}`);
    if (seen.has(stage.id)) problems.push(`stage ${stage.id} is listed twice`);
    if (!["functional", "idle", "close"].includes(stage.phase)) problems.push(`${stage.id}: unknown phase ${stage.phase}`);
    if (!["held", "self", "none"].includes(stage.lock)) problems.push(`${stage.id}: lock must be held, self or none`);
    if (!(stage.minutes > 0)) problems.push(`${stage.id}: an estimate in minutes is required`);
    if (!runnerFunctions.includes(stage.id)) problems.push(`${stage.id}: the runner has no function for it`);
    for (const need of stage.needs ?? []) if (!seen.has(need)) problems.push(`${stage.id}: needs ${need}, which is not an earlier stage`);
    if (stage.timing && stage.phase !== "idle") problems.push(`${stage.id}: a timing-sensitive stage belongs to the idle phase`);
    seen.add(stage.id);
  }
  for (const name of runnerFunctions) if (!seen.has(name)) problems.push(`the runner has an unlisted stage ${name}`);
  return problems;
}

// ---- assertion map

// Ids of a gate, taken from its own source and never from the map.
export function assertionIds(source, read) {
  const ids = [];
  for (const part of [source].flat()) {
    if (part.scenarios) {
      for (const scenario of JSON.parse(read(part.file)).scenarios)
        for (const assertion of scenario.assertions) if (assertion.id.startsWith(part.scenarios + "-")) ids.push(assertion.id);
    } else if (part.pattern) {
      for (const match of read(part.file).matchAll(new RegExp(part.pattern, "gm"))) ids.push((part.prefix ?? "") + squash(match[1]));
    } else if (part.anchors) {
      const text = squash(read(part.file));
      for (const [id, anchor] of Object.entries(part.anchors)) {
        if (!text.includes(squash(anchor))) throw new Error(`${id}: "${anchor}" is not in ${part.file}`);
        ids.push(id);
      }
    } else throw new Error("unknown assertion source");
  }
  return ids;
}

const INVENTORY_KINDS = { test: "test", node: "node", historical_test: "test", browser_case: "case", browser: "spec", crash: "crash" };

// An explicit entry first, then what the gate's inventory names, then a scenario pattern.
export function witnessesOf(id, gate, evidence = []) {
  if (gate.assertions?.[id]) return gate.assertions[id];
  const named = [];
  for (const item of evidence) {
    const rule = gate.evidence?.[item.kind + ":" + item.id] ?? gate.evidence?.[item.kind];
    if (rule) named.push(...rule);
    else if (INVENTORY_KINDS[item.kind]) named.push(INVENTORY_KINDS[item.kind] + ":" + item.id);
    else named.push("unmapped:" + item.kind + " " + item.id);
  }
  if (named.length) return [...new Set(named)];
  for (const [pattern, witnesses] of Object.entries(gate.patterns ?? {})) if (new RegExp("^(?:" + pattern + ")$").test(id)) return witnesses;
  return [];
}

// known: { stages: Set, tests: ["Class.Method"], stageOf(name), cases: [{suite, name}], suiteStages: {suite: [stage]},
//          specs: [name], phases: [name], nodeTests: [{name, stage}] }
export function resolveWitness(witness, known) {
  const [, kind, name] = witness.match(/^([a-z]+):(.+)$/s) ?? [];
  const bad = problem => ({ witness, problem });
  if (kind === "stage") return known.stages.has(name) ? { witness, stages: [name] } : bad("no such stage");
  if (kind === "test") {
    const found = known.tests.filter(test => test === name || test.startsWith(name + ".") || test.endsWith("." + name));
    const stages = [...new Set(found.map(known.stageOf))];
    if (!found.length) return bad("no such test in the source");
    return stages.includes(undefined) ? bad("no stage runs this test") : { witness, stages };
  }
  if (kind === "case") {
    const suites = [...new Set(known.cases.filter(item => item.name.includes(name)).map(item => item.suite))];
    return suites.length ? { witness, stages: suites.flatMap(suite => known.suiteStages[suite]) } : bad("no such browser case");
  }
  if (kind === "spec") return known.specs.includes(name) ? { witness, stages: known.suiteStages.specs } : bad("no such browser specification");
  if (kind === "crash") return known.phases.includes(name) ? { witness, stages: ["crash-probe"] } : bad("no such crash phase");
  if (kind === "node") {
    const found = known.nodeTests.filter(test => test.name.includes(name));
    return found.length ? { witness, stages: [...new Set(found.map(test => test.stage))] } : bad("no such node test");
  }
  // Dispositions. None of them counts as a pass.
  if (["pending", "unmet", "accepted"].includes(kind)) return { witness, disposition: kind };
  return bad("unknown witness kind");
}

export function mapProblems(map, idsByGate, evidenceById, known) {
  const problems = [], resolved = {};
  for (const [name, gate] of Object.entries(map.gates)) {
    const ids = idsByGate[name] ?? [];
    if (!ids.length) problems.push(`${name}: its source lists no assertion`);
    for (const [id, count] of counts(ids)) if (count > 1) problems.push(`${name}: ${id} is listed ${count} times in its source`);
    for (const id of Object.keys(gate.assertions ?? {})) if (!ids.includes(id)) problems.push(`${name}: the map names ${id}, its source does not`);
    for (const id of new Set(ids)) {
      const witnesses = witnessesOf(id, gate, evidenceById[id]).map(witness => resolveWitness(witness, known));
      if (!witnesses.length) problems.push(`${name}: ${id} is not mapped to any stage`);
      for (const { witness, problem } of witnesses) if (problem) problems.push(`${name}: ${id}: ${witness}: ${problem}`);
      (resolved[name] ??= {})[id] = witnesses;
    }
  }
  return { problems, resolved };
}

// state(stage) is "PASS", "FAIL" or undefined when the stage has not run.
export function verdictOf(witnesses, state) {
  const states = witnesses.flatMap(item => item.disposition ? [item.disposition] : (item.stages ?? []).length ? item.stages.map(state) : [undefined]);
  if (states.includes("FAIL")) return "FAIL";
  if (states.includes("unmet")) return "NOT_MET";
  if (!states.length || states.includes(undefined)) return "NOT_EXECUTED";
  if (states.includes("pending")) return "PENDING_DECISION";
  if (states.every(item => item === "accepted")) return "EARLIER_RECORD_NOT_RERUN";
  return states.includes("accepted") ? "PASS_WITH_EARLIER_RECORD" : "PASS";
}
