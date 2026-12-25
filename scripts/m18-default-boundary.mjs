// Which changes since the M18 baseline touch what runs by default: hosted workflows, the default Compose
// configuration, container build files and monitoring. Used by check-m18-source.mjs.
import { execFileSync } from "node:child_process";

const composeFile = /^(docker-)?compose[^/]*\.ya?ml$/i;
// Docker Compose loads these names without -f, so adding one changes the default stack.
const loadedByDefault = /^(docker-)?compose(\.override)?\.ya?ml$/i;
const frozen = [[".github/", "workflow file"], ["docker/", "docker build file"], ["monitoring/", "monitoring configuration"]];

// Entries are {status, name}. A rename must arrive as a deletion plus an addition.
export function boundaryProblems(entries) {
  const problems = [];
  for (const { status, name } of entries) {
    const area = frozen.find(([prefix]) => name.startsWith(prefix));
    if (area) problems.push(`${area[1]} changed (${status}): ${name}`);
    else if (!composeFile.test(name)) continue;
    else if (loadedByDefault.test(name)) problems.push(`default compose configuration changed (${status}): ${name}`);
    else if (status !== "A") problems.push(`existing compose file changed (${status}): ${name}`);
  }
  return problems;
}

export function changedSince(baseline, root) {
  const fields = execFileSync("git", ["diff", "--name-status", "--no-renames", "-z", baseline, "HEAD"],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  const entries = [];
  for (let i = 0; i < fields.length; i += 2) entries.push({ status: fields[i], name: fields[i + 1] });
  return entries;
}
