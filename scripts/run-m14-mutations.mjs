// M14 mutation controls. Each mutation is applied to a disposable copy of the source tree.
// The unmodified copy must pass first; a mutation counts as killed only when the mutated code builds
// and at least one test fails. HARBOROPS_M14_MUTATIONS (comma separated names) narrows a rehearsal.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runMutations } from "./m14-mutation-core.mjs";

const [tree, evidence, database, cache] = process.argv.slice(2);
const store = "src/HarborOps.Infrastructure/Maps/RouteMapStore.cs";
const geo = "src/HarborOps.Domain/Maps/GeoPolicy.cs";
const references = "src/HarborOps.Infrastructure/References/ReferenceStore.cs";
const geometry = "web/src/maps/geometry.mjs";
const migration = "src/HarborOps.Infrastructure/Persistence/Migrations/20261224120000_M14PortCoordinates.cs";
const interaction = "web/src/maps/interaction.mjs";
const view = "web/src/maps/RouteMapWorkspace.tsx";
const policy = "src/HarborOps.Domain/Organizations/OrganizationPolicy.cs";
const integration = { name: "integration", run: "dotnet test tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj -c Release --no-build --filter FullyQualifiedName~RouteMapHttpTests" };
const unit = { name: "unit", run: "dotnet test tests/HarborOps.UnitTests/HarborOps.UnitTests.csproj -c Release --no-build --filter FullyQualifiedName~GeoPolicyTests" };
const web = { name: "web" };

const mutations = [
  ["cross-tenant-ports", store, ".Where(x => x.OrganizationId == orgId && x.Status == \"Active\")", ".Where(x => x.Status == \"Active\")", integration],
  ["cross-tenant-voyages", store, "x.OrganizationId == orgId && x.RecordStatus == \"Active\" && x.VoyageStatus", "x.RecordStatus == \"Active\" && x.VoyageStatus", integration],
  ["cross-tenant-shipments", store, "x.OrganizationId == orgId && x.RecordStatus == \"Active\" && x.WorkflowStatus", "x.RecordStatus == \"Active\" && x.WorkflowStatus", integration],
  ["auditor-allowed", store, "        OrganizationPermission.ViewReferenceData,\n        OrganizationPermission.ViewVoyageData,\n", "", integration],
  ["unknown-placed-at-zero", store, "? new MapPosition(x.Latitude.Value, x.Longitude.Value) : null))", "? new MapPosition(x.Latitude.Value, x.Longitude.Value) : new MapPosition(0, 0)))", integration],
  ["cancelled-drawn", store, " && x.VoyageStatus != \"Cancelled\"", "", integration],
  ["not-labelled-simulated", store, "RouteMapPolicy.RouteKind, true,", "RouteMapPolicy.RouteKind, false,", integration],
  ["coordinates-not-saved", references, "                    if (input.Has(\"latitude\"))\n", "                    if (input.Has(\"latitude\") && item.Version < 0)\n", integration],
  ["latitude-range-removed", geo, "value < -limit || value > limit ||", "value < -limit ||", unit],
  ["precision-check-removed", geo, " || DecimalPlaces(text) > MaxDecimalPlaces)", ")", unit],
  ["audit-omits-coordinates", migration, "''status'',''latitude'',''longitude'']", "''status'']", integration],
  ["audit-drops-status", migration, "''status'',''latitude''", "''latitude''", integration],
  ["unexpected-definition-accepted", migration, "IF strpos(definition, '{from}') = 0 THEN", "IF false THEN", integration],
  ["constraint-range-removed", migration, "latitude BETWEEN -90 AND 90", "latitude BETWEEN -900 AND 900", integration],
  ["downgrade-guard-removed", migration, "IF EXISTS (SELECT 1 FROM ports WHERE latitude IS NOT NULL) THEN", "IF false THEN", integration],
  ["downgrade-lock-removed", migration, "LOCK TABLE ports IN ACCESS EXCLUSIVE MODE;", "", integration],
  ["voyage-cap-removed", store, "var moreVoyages = Trim(voyages, RouteMapPolicy.MaxVoyages);", "var moreVoyages = false;", integration],
  ["analyst-may-write", policy, "(permission == OrganizationPermission.ManageReferenceData && role == OrganizationRole.Manager)",
    "(permission == OrganizationPermission.ManageReferenceData && role is (OrganizationRole.Analyst or OrganizationRole.Manager))", integration],
  ["notice-denies-status", view, "No vessel positions or arrival estimates are shown.",
    "No vessel positions, transport status or arrival estimates are shown.", web],
  ["wheel-always-zooms", interaction, "!(event.ctrlKey || event.metaKey) || ", "", web],
  ["ui-unknown-placed", geometry, "  if (!validPosition(position)) return null;\n", "  if (!validPosition(position)) return { x: 180, y: 90 };\n", web],
  ["ui-antimeridian-ignored", geometry, "if (Math.abs(dx) <= WORLD_WIDTH / 2) return", "if (Math.abs(dx) <= WORLD_WIDTH * 2) return", web],
  ["ui-partial-route-drawn", geometry, "from && to ? routeSegments(from, to) : null", "from && to ? routeSegments(from, to) : routeSegments({ x: 0, y: 0 }, { x: 1, y: 1 })", web]
];

const limit = process.env.HARBOROPS_M14_MEMORY ? ["--memory=" + process.env.HARBOROPS_M14_MEMORY] : [];
const text = run => (run.stdout ?? "") + (run.stderr ?? "");

function dotnet(command) {
  const run = spawnSync("docker", ["run", "--rm", ...limit, "--ulimit", "core=0", "--network", "container:" + database,
    "-v", tree + ":/src", "-v", cache + ":/cache", "-w", "/src",
    "-e", "DOTNET_NOLOGO=1", "-e", "NUGET_PACKAGES=/cache/cache/nuget/packages",
    "-e", "DOTNET_CLI_HOME=/cache/cache/dotnet-home", "-e", "HOME=/cache/cache/dotnet-home",
    "-e", "HARBOROPS_TEST_DB=Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops",
    "mcr.microsoft.com/dotnet/sdk:10.0", "bash", "-c", command],
    { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  return { status: run.status, output: text(run) };
}

// path is the mutated file, or null for the unmodified copy.
function build(command, path) {
  if (command !== web) return dotnet("dotnet build HarborOps.sln -c Release --no-restore");
  if (path === null) return { status: 0, output: "" };
  const run = path.endsWith(".tsx")
    ? spawnSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.app.json", "--noEmit"],
      { cwd: join(tree, "web"), encoding: "utf8" })
    : spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
  return { status: run.status, output: text(run) };
}

function count(output, pattern) { return Number(pattern.exec(output)?.[1] ?? 0); }

function test(command) {
  if (command !== web) {
    const run = dotnet(command.run);
    return { ...run, passed: count(run.output, /Passed:\s+(\d+)/), failed: count(run.output, /Failed:\s+(\d+)/) };
  }
  const run = spawnSync(process.execPath, ["--test", "tests/route-map.test.mjs"],
    { cwd: join(tree, "web"), encoding: "utf8" });
  const output = text(run);
  return { status: run.status, output, passed: count(output, /\u2139 pass (\d+)/), failed: count(output, /\u2139 fail (\d+)/) };
}

const only = (process.env.HARBOROPS_M14_MUTATIONS ?? "").split(",").filter(Boolean);
const unknown = only.filter(name => !mutations.some(mutation => mutation[0] === name));
if (unknown.length) throw new Error("Unknown mutation: " + unknown.join(", "));
const results = runMutations({ mutations: only.length ? mutations.filter(mutation => only.includes(mutation[0])) : mutations,
  tree, build, test, write: (name, output) => writeFileSync(join(evidence, name), output), log: console.log });
writeFileSync(join(evidence, "mutations.json"), JSON.stringify(results, null, 2) + "\n");
if (results.some(item => !item.killed)) process.exit(1);
