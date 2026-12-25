// Lists Gitleaks hits that an earlier, triaged report does not contain. Nothing is suppressed:
// the full report is kept, and without an earlier report every hit counts as untriaged.
// usage: node compare-secrets.mjs current.json [triaged.json]
import { existsSync, readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(path, "utf8") || "[]") ?? [];
// The line number is left out: unrelated edits move known hits.
const key = (hit) => [hit.RuleID, hit.Commit ?? "", hit.File.replace(/^.*?\/(?=src\/|tests\/|web\/|docs\/|scripts\/|\.github\/)/, ""),
  hit.Match ?? ""].join("|");
const [current, earlier] = process.argv.slice(2);
const known = new Map();
if (earlier && existsSync(earlier))
  for (const hit of read(earlier)) known.set(key(hit), (known.get(key(hit)) ?? 0) + 1);
const hits = read(current);
const untriaged = hits.filter((hit) => {
  const left = known.get(key(hit)) ?? 0;
  if (left) known.set(key(hit), left - 1);
  return !left;
});
for (const hit of untriaged)
  console.log(`untriaged ${hit.RuleID} ${hit.File}:${hit.StartLine} ${(hit.Commit ?? "").slice(0, 8)}`);
console.log(`hits=${hits.length} untriaged=${untriaged.length}`);
process.exit(untriaged.length ? 1 : 0);
