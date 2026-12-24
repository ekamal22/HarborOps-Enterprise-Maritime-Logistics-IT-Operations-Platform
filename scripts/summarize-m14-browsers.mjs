// Counts Playwright JSON results per engine. Skips are reported, never counted as passes.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const directory = process.argv[2];
const totals = {};
const rows = [];
for (const name of readdirSync(directory).filter(value => value.endsWith(".json") && value !== "summary.json").sort()) {
  const [engine] = name.split("-");
  const { stats } = JSON.parse(readFileSync(join(directory, name), "utf8"));
  const row = { file: name, engine, passed: stats.expected, failed: stats.unexpected, flaky: stats.flaky, skipped: stats.skipped };
  rows.push(row);
  const total = totals[engine] ??= { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  for (const key of Object.keys(total)) total[key] += row[key];
}
writeFileSync(join(directory, "summary.json"), JSON.stringify({ totals, rows }, null, 2) + "\n");
console.log(JSON.stringify(totals));
const required = rows.filter(row => row.file.endsWith("-route-map.json"));
if (!required.length || required.some(row => !row.passed || row.skipped || row.failed || row.flaky) ||
    rows.some(row => row.failed || row.flaky)) process.exit(1);
