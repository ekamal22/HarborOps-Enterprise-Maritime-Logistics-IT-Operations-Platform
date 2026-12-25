// The rules of the M14 mutation run, separate from the commands that carry it out.
// The unmodified copy has to pass every test command first: otherwise a failing environment would
// be counted as a kill of every mutation. A kill then needs a successful build and failing tests.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function runMutations({ mutations, tree, build, test, write, log = () => {} }) {
  for (const command of [...new Set(mutations.map(mutation => mutation[4]))]) {
    const clean = build(command, null);
    const run = clean.status === 0 ? test(command) : null;
    write("mutation-green-baseline-" + command.name + ".log", clean.output + (run ? run.output : ""));
    if (!run || run.status !== 0 || run.failed > 0 || !(run.passed > 0))
      throw new Error("The unmodified copy does not pass the " + command.name + " tests; no mutation was run");
    log("baseline", command.name, "passed", run.passed);
  }
  const results = [];
  for (const [name, file, find, replace, command] of mutations) {
    const path = join(tree, file);
    const original = readFileSync(path, "utf8");
    const text = original.replaceAll("\r\n", "\n");
    if (text.split(find).length !== 2) throw new Error("Mutation anchor is not unique: " + name);
    writeFileSync(path, text.replace(find, () => replace));
    let built, run = null;
    try {
      built = build(command, path);
      if (built.status === 0) run = test(command);
    } finally {
      writeFileSync(path, original);
    }
    write("mutation-" + name + ".log", built.output + (run ? run.output : ""));
    const killed = built.status === 0 && Boolean(run) && run.status !== 0 && run.failed > 0;
    results.push({ name, file, built: built.status === 0, testExit: run?.status ?? null,
      failedTests: run?.failed ?? 0, killed });
    log(name, killed ? "KILLED" : built.status === 0 ? "SURVIVED" : "BUILD-FAILED (not a kill)", run?.failed ?? 0);
  }
  return results;
}
