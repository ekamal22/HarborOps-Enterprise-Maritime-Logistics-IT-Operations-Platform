// Pure rules of the pre-registered P09 re-measurement (docs/M17_G17_P09_OPTIMIZATION_PROTOCOL_20261225.md).
// The measurement itself stays in check-g17-performance.mjs and its verifier, which this work must not change.
import assert from "node:assert/strict";
import {recalculateP09} from "./g17-p09-review.mjs";

export const LOCKED_BLOBS=Object.freeze({
  "scripts/check-g17-performance.mjs":"a8d0aad3c3c832306697a39825dc57d6345ded6e",
  "scripts/g17-p09-review.mjs":"ef29f048d04ca30c6db2465cd68d7c84996c1055",
  "scripts/check-g17-p09-review.mjs":"5e9d4a712e6f2c999531b9971ac52ca8cb9e0e58",
  "scripts/check-g17-cardinality-memory.mjs":"b5f8d522b5ec70c1f0902e3418c978fab208a054",
  "compose.m17.telemetry-off.override.yaml":"6abae8042938ff8fb2a1d6f17a5977a933f34c10"
});
export const COUNTED_RUNS=Object.freeze(["n1","n2","n3"]);
export const MAX_REPLACEMENTS=2;
export const PREFLIGHT_MAX_AGE_MS=30*60*1000;

export function lockedBlobProblems(blobOf) {
  return Object.entries(LOCKED_BLOBS).filter(([file,blob])=>blobOf(file)!==blob)
    .map(([file])=>file+" is not the pre-registered version");
}

// A counted run is named after its slot, or after the slot it replaces: n2, or n2-r1 and n2-r2 after an abort.
export function validRunName(kind,run) {
  return kind==="counted"?/^n[123](-r[12])?$/.test(run):kind==="rehearsal"&&/^rehearsal-[a-z0-9-]{1,24}$/.test(run);
}

export function preflightProblems(preflight,sha,now=Date.now()) {
  const problems=[];
  if(preflight?.all_passed!==true)problems.push("the preflight did not pass every check");
  const source=preflight?.checks?.find(c=>c.name==="source-identity");
  if(source?.observed?.head!==sha)problems.push("the preflight was taken for another source");
  const age=now-Date.parse(preflight?.recorded_utc??"");
  if(!(age>=-60000&&age<=PREFLIGHT_MAX_AGE_MS))problems.push("the preflight is not recent");
  return problems;
}

// What one attempt is worth. A complete raw file always counts, PASS or FAIL; anything else is an aborted attempt.
export function classifyAttempt(kind,raw) {
  const complete=raw&&["PASS","FAIL"].includes(raw.result)&&raw.rows?.length===6&&raw.pairs?.length===3;
  if(!complete)return {state:"aborted",counted:false,result:null};
  const recalculated=recalculateP09(raw);
  assert.equal(recalculated.result,raw.result);
  return {state:"complete",counted:kind==="counted",result:recalculated.result,recalculated};
}

// The decision rule of protocol section 5. Each entry: {run, sha, kind, state, result}.
export function judge(attempts) {
  const counted=attempts.filter(a=>a.kind==="counted");
  const shas=new Set(counted.map(a=>a.sha));
  assert.ok(shas.size<=1,"Counted runs must share one frozen source");
  assert.equal(new Set(counted.map(a=>a.run)).size,counted.length,"An attempt was recorded twice");
  for(const a of counted)assert.ok(validRunName("counted",a.run),"Unknown run name "+a.run);
  const replacements=counted.filter(a=>a.run.includes("-r"));
  assert.ok(replacements.length<=MAX_REPLACEMENTS,"More replacements than the protocol allows");
  const slots=Object.fromEntries(COUNTED_RUNS.map(slot=>{
    const complete=counted.filter(a=>a.run.split("-")[0]===slot&&a.state==="complete");
    assert.ok(complete.length<=1,"A counted run was repeated: "+slot);
    return [slot,complete[0]?.result??null];
  }));
  for(const r of replacements)
    assert.ok(counted.some(a=>a.run===r.run.split("-")[0]&&a.state==="aborted"),
      "A replacement needs an aborted first attempt: "+r.run);
  const results=Object.values(slots);
  const decision=results.includes("FAIL")?"NOT_MET":results.every(r=>r==="PASS")?"MET":"NOT_ESTABLISHED";
  return {decision,source_sha:[...shas][0]??null,slots,
    aborted:counted.filter(a=>a.state==="aborted").map(a=>a.run),
    rehearsals_not_counted:attempts.filter(a=>a.kind!=="counted").map(a=>a.run)};
}
