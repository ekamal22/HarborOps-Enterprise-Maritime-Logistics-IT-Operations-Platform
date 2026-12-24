// Static source guards for the reconciliation closure path and for audit retention.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const migrations = "src/HarborOps.Infrastructure/Persistence/Migrations/";
const files = (directory, pattern) => fs.readdirSync(path.join(root, directory), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && pattern.test(entry.name))
  .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
  .filter(name => !/\/(bin|obj)\//.test(name));

const closure = read(migrations + "20261225120000_M9ReconciliationClosure.cs");
const original = read(migrations + "20261104190000_TrackingWorker.cs");
const functionBody = (source, name) => {
  const match = source.match(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${name}\\(\\)[\\s\\S]*?END \\$fn\\$;`));
  assert.ok(match, name);
  return match[0].replace("CREATE OR REPLACE", "CREATE").replace(/\{\(closure \? \w+ : ""\)\}/g, "")
    .split("\n").map(line => line.trim()).join("\n");
};

test("the replaced M9 functions equal the accepted originals apart from the marked closure fragments", () => {
  for (const name of ["m9_guard_work_item", "m9_log_work_transition", "m9_assert_processing_effect"])
    assert.equal(functionBody(closure, name), functionBody(original, name), name);
});

test("the closure migration removes no evidence and leaves admission untouched", () => {
  assert.doesNotMatch(closure, /DELETE FROM|TRUNCATE|DROP TABLE|DISABLE TRIGGER|DROP FUNCTION/i);
  assert.match(closure, /closure evidence prevents downgrade/);
  const inbox = read("src/HarborOps.Infrastructure/Integrations/TrackingInboxStore.cs");
  assert.match(inbox, /MaximumPendingPerOrganization = 10_000;/);
  assert.match(inbox, /state IN \('Pending','Leased','RetryWaiting','NeedsReconciliation'\)/);
});

test("only the Manager operation closes parked work and nothing closes it automatically", () => {
  const users = files("src", /\.cs$/).filter(name => read(name).includes("CloseReconciliationAsync("));
  assert.deepEqual(users.sort(), ["src/HarborOps.Api/Integrations/TrackingWorkEndpoints.cs",
    "src/HarborOps.Infrastructure/Integrations/TrackingWorkAdminStore.cs"]);
  assert.doesNotMatch(read("src/HarborOps.Infrastructure/Integrations/TrackingWorkStore.cs"),
    /reconciliation_closed|ReconciliationClosed/);
});

test("no product source deletes, rewrites or unguards audit entries", () => {
  const forbidden = [
    /(DELETE\s+FROM|UPDATE|TRUNCATE(\s+TABLE)?)\s+(ONLY\s+)?(public\.)?audit_entries/i,
    /AuditEntries[^;]*\.(ExecuteDelete|ExecuteUpdate|Remove)/,
    /ALTER\s+TABLE\s+(public\.)?audit_entries\s+DISABLE/i,
    /DROP\s+TRIGGER\s+(IF\s+EXISTS\s+)?m16_audit_no_(change|truncate)/i,
    /GRANT[^;]*(UPDATE|DELETE|TRUNCATE)[^;]*audit_entries/i
  ];
  const sources = [...files("src", /\.(cs|sql)$/), ...files("scripts", /\.sql$/)];
  assert.ok(sources.length > 100);
  for (const name of sources) for (const pattern of forbidden)
    assert.doesNotMatch(read(name), pattern, name);
  const audit = read(migrations + "20261104180000_AuditEntries.cs");
  assert.match(audit, /BEFORE UPDATE OR DELETE ON audit_entries/);
  assert.match(audit, /BEFORE TRUNCATE ON audit_entries/);
  assert.match(audit, /Cannot downgrade M16 with retained audit evidence/);
});
