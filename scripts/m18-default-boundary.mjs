// Boundary rules used by check-m18-source.mjs. boundaryProblems: changes that touch what runs by default (hosted
// workflows, the default Compose configuration, container build files and monitoring). migrationProblems: changes to
// accepted database migrations.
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

const persistence = "src/HarborOps.Infrastructure/Persistence/";
const m18Migration = "20261118190000";
// A later migration may bring its model changes, but these two files may not change without one.
const model = [persistence + "HarborOpsDbContext.cs", persistence + "Migrations/HarborOpsDbContextModelSnapshot.cs"];

// Later milestones may add migrations dated after M18's. M18's migration and every earlier one stay as accepted.
export function migrationProblems(entries) {
  const problems = [];
  const laterMigration = ({ status, name }) => {
    const match = name.startsWith(persistence + "Migrations/") && /^(\d{14})_[^/]+\.cs$/.exec(name.slice((persistence + "Migrations/").length));
    return status === "A" && Boolean(match) && match[1] > m18Migration;
  };
  const added = entries.some(laterMigration);
  for (const entry of entries) {
    const { status, name } = entry;
    if (!name.startsWith(persistence) || laterMigration(entry)) continue;
    if (model.includes(name)) {
      if (status !== "M" || !added) problems.push(`database model changed without a later migration (${status}): ${name}`);
    } else if (status === "A" && name.startsWith(persistence + "Migrations/")) problems.push(`new migration is not dated after M18: ${name}`);
    else problems.push(`accepted persistence file changed (${status}): ${name}`);
  }
  return problems;
}

export function changedSince(baseline, root, head = "HEAD") {
  const fields = execFileSync("git", ["diff", "--name-status", "--no-renames", "-z", baseline, head],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  const entries = [];
  for (let i = 0; i < fields.length; i += 2) entries.push({ status: fields[i], name: fields[i + 1] });
  return entries;
}
