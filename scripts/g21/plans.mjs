// Before/after plan evidence for the M21 index changes, taken on the rows of the running benchmark.
// The product statements are repeated here with literal parameters. g21.test.mjs compares them with
// the source, so a changed product query cannot keep passing on an old plan.
import { sql } from "./stack.mjs";

export const CLAIM_INDEX = "ix_m21_work_claim_order";
export const DUE = `((state IN ('Pending','RetryWaiting') AND available_at_utc <= clock_timestamp())
                OR (state='Leased' AND lease_expires_at_utc <= clock_timestamp()))`;
export const CLAIM = `SELECT receipt_id,source_id,state,attempt_count,redrive_generation,lease_epoch
            FROM tracking_inbox_work_items
            WHERE organization_id=@organization
              AND ${DUE}
            ORDER BY created_at_utc,receipt_id
            LIMIT 1 FOR UPDATE SKIP LOCKED`;

export function summarizePlan(json) {
  const { Plan: root, "Execution Time": executionMs } = json[0], nodes = [];
  (function walk(node) {
    nodes.push([node["Node Type"], node["Index Name"]].filter(Boolean).join(" "));
    for (const child of node.Plans ?? []) walk(child);
  })(root);
  return { buffers: root["Shared Hit Blocks"] + root["Shared Read Blocks"], executionMs, nodes };
}
const explain = (statement, before = "") => {
  const out = sql(`BEGIN; ${before} EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement}; ROLLBACK;`);
  return JSON.parse(out);
};
// Same rows, same session settings: once without the index (dropped inside a transaction that rolls back),
// once with it. The worker must be stopped, because the drop takes an exclusive lock.
export function claimPlans(organizationId) {
  const statement = CLAIM.replace("@organization", `'${organizationId}'`);
  const before = explain(statement, `DROP INDEX ${CLAIM_INDEX};`);
  const after = explain(statement);
  return { summary: { before: summarizePlan(before), after: summarizePlan(after) }, raw: { statement, before, after } };
}
