// Fails unless every specification ran in every engine with no failed, flaky or skipped case.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const directory = resolve(process.argv[2] ?? ".");
const specs = readdirSync(resolve(import.meta.dirname, "../tests/browser/specs"))
  .filter(name => name.endsWith(".spec.mjs"))
  .map(name => name.slice(0, -".spec.mjs".length));
let failed = false;
for (const engine of ["chromium", "firefox", "webkit"]) {
  const total = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
  const missing = [];
  for (const spec of specs) {
    let report;
    try {
      report = JSON.parse(readFileSync(resolve(directory, `${engine}-${spec}.json`), "utf8"));
    } catch {
      missing.push(spec);
      continue;
    }
    for (const key of Object.keys(total)) total[key] += report.stats[key];
    if (report.errors?.length) failed = true;
  }
  if (missing.length || total.unexpected || total.flaky || total.skipped || !total.expected) failed = true;
  console.log(`${engine}: specs=${specs.length - missing.length}/${specs.length} passed=${total.expected}` +
    ` failed=${total.unexpected} flaky=${total.flaky} skipped=${total.skipped}` +
    (missing.length ? ` missing=${missing.join(",")}` : ""));
}
process.exit(failed ? 1 : 0);
