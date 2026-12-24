import fs from "node:fs";
import {pathToFileURL} from "node:url";

// `dotnet test` exits 0 when a filter matches nothing, so a renamed or deleted case would look like a pass.
// A run selected by name is accepted only when its result file proves that exactly the expected cases ran and passed.
export function trxProblems(xml, expected, name) {
  const problems = [];
  const counters = xml.match(/<Counters\b([^>]*)>/)?.[1];
  if (!counters) return ["the result file has no counters"];
  const values = Object.fromEntries([...counters.matchAll(/(\w+)="(\d+)"/g)].map(([, key, value]) => [key, Number(value)]));
  for (const key of ["total", "executed", "passed"])
    if (values[key] !== expected) problems.push(`${key} is ${values[key] ?? "missing"}, expected ${expected}`);
  for (const [key, value] of Object.entries(values))
    if (!["total", "executed", "passed"].includes(key) && value !== 0) problems.push(`${key} is ${value}, expected 0`);
  const results = [...xml.matchAll(/<UnitTestResult\b([^>]*)>/g)].map(([, attributes]) => ({
    test: attributes.match(/\btestName="([^"]*)"/)?.[1] ?? "",
    outcome: attributes.match(/\boutcome="([^"]*)"/)?.[1] ?? "missing"
  }));
  if (results.length !== expected) problems.push(`${results.length} results are recorded, expected ${expected}`);
  for (const result of results) {
    if (result.outcome !== "Passed") problems.push(`${result.test}: outcome ${result.outcome}`);
    // Exact method name, with an optional parameter list for a theory case.
    if (name && !(`.${result.test.replace(/\(.*$/s, "")}`).endsWith(`.${name}`)) problems.push(`${result.test} is not ${name}`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, count, name] = process.argv.slice(2);
  if (!file || !/^[1-9]\d*$/.test(count ?? "")) {
    console.error("usage: node scripts/check-trx-count.mjs <result.trx> <expected count, at least 1> [Class.Method]");
    process.exit(2);
  }
  const problems = fs.existsSync(file) ? trxProblems(fs.readFileSync(file, "utf8"), Number(count), name) : ["no result file: " + file];
  for (const problem of problems) console.error("TRX check: " + problem);
  if (problems.length) process.exit(1);
  console.log(`TRX check: exactly ${count} executed and passed${name ? ": " + name : ""}`);
}
