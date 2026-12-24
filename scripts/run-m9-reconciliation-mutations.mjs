// Mutation controls for the reconciliation closure path and the G16 role boundary.
// Usage: node scripts/run-m9-reconciliation-mutations.mjs <sdk-container> <postgres-container> <evidence-dir> [name,...]
// The SDK container holds a disposable, already built copy of this revision in /src and shares the network of the
// PostgreSQL container. A mutation counts as killed only when the mutated code builds and its named test fails.
// With "--check" as the only argument the script verifies that every anchor is unique and stops.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const STORE = "src/HarborOps.Infrastructure/Integrations/TrackingWorkAdminStore.cs";
const ROUTE = "src/HarborOps.Api/Integrations/TrackingWorkEndpoints.cs";
const ROLES = "src/HarborOps.Api/Audit/AuditRoleProvisioner.cs";
const SCHEMA = "src/HarborOps.Infrastructure/Persistence/Migrations/20261225120000_M9ReconciliationClosure.cs";
const T = {
  lifecycle: "ManagerClosesParkedTransportWorkUnderTheRestrictedRolesAndKeepsAllEvidence",
  database: "DatabaseRefusesClosureByTheWorkerOrWithoutMatchingManagerEvidence",
  access: "OnlyAnActiveManagerWithAValidRequestCanClose",
  tenant: "ForeignOrUnknownReceiptsAreNotFoundAndLeaveTheWholeBatchOpen",
  capacity: "ClosureReleasesExactlyTheClosedCapacityAndNeverRaisesTheLimit",
  replay: "RepeatedRequestsAddNothingAndAStaleGenerationIsRefused",
  security: "SecurityVersionChangeWhileClosureWaitsOnTheOrganizationLockIsDenied",
  commit: "RetryAfterAnInterruptedCommitClosesExactlyOnce",
  migration: "MigrationKeepsParkedWorkRestoresTheOriginalGuardsAndRefusesToDropClosures",
  roles: "ProvisioningRefusesARuntimeRoleWithInheritedOrOwnedPrivileges"
};
const mutations = [
  ["tenant-filter-removed", T.tenant, [[STORE,
    "WHERE organization_id=@organization AND receipt_id=ANY(@receipts)\n            ORDER BY receipt_id FOR UPDATE",
    "WHERE receipt_id=ANY(@receipts)\n            ORDER BY receipt_id FOR UPDATE"]]],
  ["analyst-may-close", T.access, [
    [ROUTE, "organization, OrganizationPermission.TrackingWorkRedrive, ct);\n            if (access.Value is null) return Denied(ctx, access.Error);\n            TrackingClosureResult result;",
      "organization, OrganizationPermission.TrackingWorkRead, ct);\n            if (access.Value is null) return Denied(ctx, access.Error);\n            TrackingClosureResult result;"],
    [STORE, "AND m.status='Active' AND m.role='Manager'\n", "AND m.status='Active'\n"]]],
  ["csrf-check-removed", T.access, [[ROUTE,
    "!await AuthenticationSetup.ValidMutationAsync(ctx, anti))\n                return Failure(ctx, 403, \"csrf_invalid\", \"Request validation failed\");\n            // The generation",
    "anti is null)\n                return Failure(ctx, 403, \"csrf_invalid\", \"Request validation failed\");\n            // The generation"]]],
  ["missing-generation-defaults-to-zero", T.access, [
    [ROUTE, "x => x?.RedriveGeneration is null", "x => x is null"],
    [ROUTE, "x.RedriveGeneration!.Value", "x.RedriveGeneration ?? 0"]]],
  ["security-version-recheck-removed", T.security, [[STORE,
    "              AND s.security_version=u.security_version\n", ""]]],
  ["generation-check-removed", T.replay, [[STORE, "reader.GetInt32(2) != expected[receipt]", "reader.GetInt32(2) < 0"]]],
  ["replay-reported-as-conflict", T.commit, [[STORE,
    "else if (state != \"DeadLetter\" || code != TrackingWorkPolicy.ReconciliationClosedCode)", "else if (code != \"\")"]]],
  ["commit-omitted", T.lifecycle, [[STORE,
    "            await transaction.CommitAsync(ct);\n        }\n        return new(TrackingClosureOutcome.Closed", "        }\n        return new(TrackingClosureOutcome.Closed"]]],
  ["pending-work-closable", T.capacity, [[STORE,
    "else if (state == \"NeedsReconciliation\") open.Add(receipt);",
    "else if (state is \"NeedsReconciliation\" or \"Pending\") open.Add(receipt);"]]],
  ["backlog-hides-parked-work", T.lifecycle, [[STORE,
    "x.State == \"RetryWaiting\" ||\n                 x.State == \"NeedsReconciliation\"))", "x.State == \"RetryWaiting\"))"]]],
  ["worker-refusal-removed", T.database, [[SCHEMA, "(session_user = 'harborops_worker' OR", "(false OR"]]],
  ["closed-code-not-reserved", T.database, [[SCHEMA,
    "OLD.state <> 'NeedsReconciliation' OR NEW.state <> 'DeadLetter') THEN", "false) THEN"]]],
  ["null-code-accepted", T.database, [[SCHEMA,
    "allowed := NEW.last_error_code IS NOT DISTINCT FROM 'reconciliation_closed'",
    "allowed := NEW.last_error_code = 'reconciliation_closed'"]]],
  ["evidence-requirement-removed", T.database, [[SCHEMA,
    "IF OLD.state = 'NeedsReconciliation' AND NEW.state = 'DeadLetter' AND NOT EXISTS (", "IF false AND NOT EXISTS ("]]],
  ["closure-record-not-unique", T.database, [[SCHEMA, "CREATE UNIQUE INDEX", "CREATE INDEX"]]],
  ["downgrade-discards-closures", T.migration, [[SCHEMA,
    "RAISE EXCEPTION 'Reconciliation closure evidence prevents downgrade'\n                        USING ERRCODE='23514';",
    "RAISE NOTICE 'weakened';"]]],
  ["api-may-forge-closure-evidence", T.database, [[ROLES,
    "w.state = ''DeadLetter''\n                                                    AND w.last_error_code = ''reconciliation_closed''", "true"]]],
  ["evidence-actor-need-not-be-manager", T.database, [[ROLES,
    "AND m.status = ''Active'' AND m.role = ''Manager'')',\n                                        TG_TABLE_SCHEMA)\n                                    INTO valid\n                                    USING NEW.receipt_id",
    "AND m.status = ''Active'')',\n                                        TG_TABLE_SCHEMA)\n                                    INTO valid\n                                    USING NEW.receipt_id"]]],
  ["elevated-runtime-role-accepted", T.roles, [[ROLES, "ExecuteScalarAsync(ct) is not false)", "ExecuteScalarAsync(ct) is null)"]]],
  ["row-security-bypass-kept", T.roles, [[ROLES,
    "ALTER ROLE {role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS",
    "ALTER ROLE {role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION"]]]
];

const read = file => fs.readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n");
for (const [name, killer, edits] of mutations) {
  for (const [file, find, replace] of edits) {
    assert.equal(read(file).split(find).length - 1, 1, `${name}: anchor must be unique in ${file}`);
    assert.notEqual(find, replace, name);
  }
  assert.ok(Object.values(T).includes(killer), name);
}
assert.equal(new Set(mutations.map(x => x[0])).size, mutations.length);
if (process.argv[2] === "--check") {
  console.log(`${mutations.length} mutations, every anchor is unique`);
  process.exit(0);
}

const [sdk, database, evidence, only] = process.argv.slice(2);
assert.ok(sdk && database && evidence, "container names and an evidence directory are required");
const docker = (args, input) => spawnSync("docker", args,
  { encoding: "utf8", input, maxBuffer: 1 << 28, env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
const inside = (command, input) => docker(["exec", ...(input === undefined ? [] : ["-i"]), sdk, "bash", "-c", command], input);
const put = (file, text) => assert.equal(inside(`cat > '/src/${file}'`, text).status, 0, "write " + file);
const build = () => inside("dotnet build HarborOps.sln -c Release --no-restore -v q -warnaserror");
function test(filter) {
  // Every run migrates an empty database, so a mutated migration really takes effect.
  const fresh = docker(["exec", database, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "harborops", "-d", "postgres",
    "-c", "DROP DATABASE IF EXISTS harborops_integration WITH (FORCE)", "-c", "CREATE DATABASE harborops_integration"]);
  assert.equal(fresh.status, 0, fresh.stderr);
  return inside("dotnet test tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj -c Release --no-build --filter '" + filter + "'");
}
const output = result => (result?.stdout ?? "") + (result?.stderr ?? "");
const selected = only ? mutations.filter(x => only.split(",").includes(x[0])) : mutations;
assert.ok(selected.length > 0, "no such mutation");
const results = [];
let failures = 0;
for (const [name, killer, edits] of [["control", null, []], ...selected]) {
  let built, run;
  try {
    const changed = new Map();
    for (const [file, find, replace] of edits)
      changed.set(file, (changed.get(file) ?? read(file)).replace(find, () => replace));
    for (const [file, text] of changed) put(file, text);
    built = build();
    if (built.status === 0) run = test(killer ? "FullyQualifiedName~" + killer :
      [...new Set(selected.map(x => x[1]))].map(x => "FullyQualifiedName~" + x).join("|"));
  } finally {
    for (const file of new Set(edits.map(x => x[0]))) put(file, read(file));
  }
  const log = output(built) + output(run);
  fs.writeFileSync(path.join(evidence, "mutation-" + name + ".log"), log);
  const summary = /Failed:\s+(\d+), Passed:\s+(\d+), Skipped:\s+(\d+)/.exec(output(run));
  const failed = Number(summary?.[1] ?? 0);
  const named = killer !== null && new RegExp("Failed .*" + killer).test(output(run));
  const status = built.status !== 0 ? "INVALID (did not build)" : killer === null
    ? (run.status === 0 && Number(summary?.[2] ?? 0) > 0 && Number(summary[3]) === 0 ? "CLEAN" : "CONTROL FAILED")
    : failed > 0 && named ? "KILLED" : "SURVIVED";
  if (!["CLEAN", "KILLED"].includes(status)) failures++;
  results.push({ name, killer, status, failed, passed: Number(summary?.[2] ?? 0) });
  console.log(status, name, summary?.[0] ?? "no test summary");
  if (status === "CONTROL FAILED") break;
}
fs.writeFileSync(path.join(evidence, "mutations-" + (only ? "partial-" + selected[0][0] : "all") + ".json"),
  JSON.stringify(results, null, 2) + "\n");
process.exit(failures ? 1 : 0);
