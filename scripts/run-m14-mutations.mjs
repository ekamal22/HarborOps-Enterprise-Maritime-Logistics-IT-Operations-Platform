// M14 mutation controls. Each mutation is applied to a disposable copy of the source tree.
// A mutation counts as killed only when the mutated code builds and at least one test fails.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [tree, evidence, database, cache] = process.argv.slice(2);
const store = "src/HarborOps.Infrastructure/Maps/RouteMapStore.cs";
const geo = "src/HarborOps.Domain/Maps/GeoPolicy.cs";
const references = "src/HarborOps.Infrastructure/References/ReferenceStore.cs";
const geometry = "web/src/maps/geometry.mjs";
const migration = "src/HarborOps.Infrastructure/Persistence/Migrations/20261224120000_M14PortCoordinates.cs";
const integration = "dotnet test tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj -c Release --no-build --filter FullyQualifiedName~RouteMapHttpTests";
const unit = "dotnet test tests/HarborOps.UnitTests/HarborOps.UnitTests.csproj -c Release --no-build --filter FullyQualifiedName~GeoPolicyTests";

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
  ["precision-check-removed", geo, " ||\n            decimal.Round(value, MaxDecimalPlaces) != value)", ")", unit],
  ["audit-omits-coordinates", migration, "''status'',''latitude'',''longitude'']", "''status'']", integration],
  ["ui-unknown-placed", geometry, "  if (!validPosition(position)) return null;\n", "  if (!validPosition(position)) return { x: 180, y: 90 };\n", "web"],
  ["ui-antimeridian-ignored", geometry, "if (Math.abs(dx) <= WORLD_WIDTH / 2) return", "if (Math.abs(dx) <= WORLD_WIDTH * 2) return", "web"],
  ["ui-partial-route-drawn", geometry, "from && to ? routeSegments(from, to) : null", "from && to ? routeSegments(from, to) : routeSegments({ x: 0, y: 0 }, { x: 1, y: 1 })", "web"]
];

function dotnet(command) {
  return spawnSync("docker", ["run", "--rm", "--ulimit", "core=0", "--network", "container:" + database,
    "-v", tree + ":/src", "-v", cache + ":/cache", "-w", "/src",
    "-e", "DOTNET_NOLOGO=1", "-e", "NUGET_PACKAGES=/cache/cache/nuget/packages",
    "-e", "DOTNET_CLI_HOME=/cache/cache/dotnet-home", "-e", "HOME=/cache/cache/dotnet-home",
    "-e", "HARBOROPS_TEST_DB=Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops",
    "mcr.microsoft.com/dotnet/sdk:10.0", "bash", "-c", command],
    { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
}

const results = [];
for (const [name, file, find, replace, test] of mutations) {
  const path = join(tree, file);
  const original = readFileSync(path, "utf8");
  const text = original.replaceAll("\r\n", "\n");
  if (text.split(find).length !== 2) throw new Error("Mutation anchor is not unique: " + name);
  writeFileSync(path, text.replace(find, () => replace));
  let built, run;
  if (test === "web") {
    built = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
    run = spawnSync(process.execPath, ["--test", "tests/route-map.test.mjs"],
      { cwd: join(tree, "web"), encoding: "utf8" });
  } else {
    built = dotnet("dotnet build HarborOps.sln -c Release --no-restore");
    if (built.status === 0) run = dotnet(test);
  }
  writeFileSync(path, original);
  const output = (built.stdout ?? "") + (built.stderr ?? "") + (run ? (run.stdout ?? "") + (run.stderr ?? "") : "");
  writeFileSync(join(evidence, "mutation-" + name + ".log"), output);
  const failedTests = run ? Number((test === "web" ? /ℹ fail (\d+)/ : /Failed:\s+(\d+)/).exec(output)?.[1] ?? 0) : 0;
  const killed = built.status === 0 && Boolean(run) && run.status !== 0 && failedTests > 0;
  results.push({ name, file, built: built.status === 0, testExit: run?.status ?? null, failedTests, killed });
  console.log(name, killed ? "KILLED" : built.status === 0 ? "SURVIVED" : "BUILD-FAILED (not a kill)", failedTests);
}
writeFileSync(join(evidence, "mutations.json"), JSON.stringify(results, null, 2) + "\n");
if (results.some(item => !item.killed)) process.exit(1);
