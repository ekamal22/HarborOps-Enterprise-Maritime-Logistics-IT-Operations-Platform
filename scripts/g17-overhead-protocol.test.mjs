import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {COUNTED_RUNS,LOCKED_BLOBS,PREFLIGHT_MAX_AGE_MS,classifyAttempt,judge,lockedBlobProblems,preflightProblems,
  validRunName} from "./g17-overhead-protocol.mjs";

const root=path.resolve(import.meta.dirname,"..");
const recorded=name=>JSON.parse(fs.readFileSync(path.join(root,
  "docs/m17-s25-p09-controlled-protocol-20261115/results/raw",name+"-m17-performance-raw.json"),"utf8"));
const sha="a".repeat(40);
const run=(name,result="PASS",extra={})=>({run:name,sha,kind:"counted",state:result?"complete":"aborted",result,...extra});

test("the measurement, its verifier and the telemetry-off overlay in this tree are the pre-registered versions",()=>{
  const blobOf=file=>execFileSync("git",["hash-object","--path="+file,file],{cwd:root,encoding:"utf8"}).trim();
  assert.deepEqual(lockedBlobProblems(blobOf),[]);
  assert.equal(lockedBlobProblems(()=>"0".repeat(40)).length,Object.keys(LOCKED_BLOBS).length);
  const protocol=fs.readFileSync(path.join(root,"docs/M17_G17_P09_OPTIMIZATION_PROTOCOL_20261225.md"),"utf8");
  for(const blob of Object.values(LOCKED_BLOBS))assert.ok(protocol.includes(blob),"protocol does not name "+blob);
});

test("a complete raw record counts whether it passed or failed, using the preserved f6 and r1c records",()=>{
  const failed=classifyAttempt("counted",recorded("f6")),passed=classifyAttempt("counted",recorded("r1c"));
  assert.deepEqual([failed.state,failed.counted,failed.result],["complete",true,"FAIL"]);
  assert.deepEqual([passed.state,passed.counted,passed.result],["complete",true,"PASS"]);
  assert.equal(classifyAttempt("rehearsal",recorded("r1c")).counted,false);
});

test("a raw record that claims another verdict than its own samples is refused",()=>{
  const lie=recorded("f6");lie.result="PASS";
  assert.throws(()=>classifyAttempt("counted",lie));
});

test("an incomplete record is an aborted attempt and never a result",()=>{
  const short=recorded("r1c");short.rows.pop();
  for(const raw of [null,{result:"FAILED_OR_INCOMPLETE",rows:[]},short])
    assert.deepEqual(classifyAttempt("counted",raw),{state:"aborted",counted:false,result:null});
});

test("three individual passes meet the obligation and one failure does not",()=>{
  assert.equal(judge(COUNTED_RUNS.map(n=>run(n))).decision,"MET");
  for(const bad of COUNTED_RUNS)
    assert.equal(judge(COUNTED_RUNS.map(n=>run(n,n===bad?"FAIL":"PASS"))).decision,"NOT_MET",bad);
  assert.equal(judge([run("n1","FAIL")]).decision,"NOT_MET");
});

test("missing or aborted runs leave the obligation unestablished and rehearsals never fill a slot",()=>{
  assert.equal(judge([run("n1"),run("n2")]).decision,"NOT_ESTABLISHED");
  assert.equal(judge([run("n1"),run("n2"),run("n3",null)]).decision,"NOT_ESTABLISHED");
  const verdict=judge([run("n1"),run("n2"),run("rehearsal-a","PASS",{kind:"rehearsal"})]);
  assert.equal(verdict.decision,"NOT_ESTABLISHED");
  assert.deepEqual(verdict.rehearsals_not_counted,["rehearsal-a"]);
});

test("only an aborted attempt can be replaced, at most twice, and never a completed run",()=>{
  const verdict=judge([run("n1"),run("n2",null),run("n2-r1"),run("n3")]);
  assert.equal(verdict.decision,"MET");
  assert.deepEqual(verdict.aborted,["n2"]);
  assert.throws(()=>judge([run("n1","FAIL"),run("n1-r1"),run("n2"),run("n3")]),/repeated/);
  assert.throws(()=>judge([run("n1"),run("n2-r1"),run("n3")]),/needs an aborted first attempt/);
  assert.throws(()=>judge([run("n1",null),run("n1-r1",null),run("n1-r2"),run("n2",null),run("n2-r1"),run("n3")]),
    /More replacements/);
  assert.throws(()=>judge([run("n1"),run("n1"),run("n2")]),/twice/);
});

test("runs of different sources or outside the protocol cannot be judged together",()=>{
  assert.throws(()=>judge([run("n1"),run("n2","PASS",{sha:"b".repeat(40)})]),/one frozen source/);
  assert.throws(()=>judge([run("n4")]),/Unknown run name/);
  for(const [kind,name,valid] of [["counted","n1",true],["counted","n3-r2",true],["counted","n4",false],
    ["counted","n1-r3",false],["counted","rehearsal-a",false],["rehearsal","rehearsal-a",true],["rehearsal","n1",false],
    ["other","n1",false]])assert.equal(validRunName(kind,name),valid,kind+" "+name);
});

test("a preflight must have passed, recently and for the same source",()=>{
  const now=Date.parse("2026-12-25T12:00:00Z");
  const good=()=>({all_passed:true,recorded_utc:new Date(now-1000).toISOString(),
    checks:[{name:"source-identity",ok:true,observed:{head:sha}}]});
  assert.deepEqual(preflightProblems(good(),sha,now),[]);
  assert.equal(preflightProblems({...good(),all_passed:false},sha,now).length,1);
  assert.equal(preflightProblems(good(),"b".repeat(40),now).length,1);
  assert.equal(preflightProblems({...good(),recorded_utc:new Date(now-PREFLIGHT_MAX_AGE_MS-1).toISOString()},sha,now).length,1);
  assert.equal(preflightProblems({...good(),recorded_utc:new Date(now+120000).toISOString()},sha,now).length,1);
  assert.equal(preflightProblems(null,sha,now).length,3);
});
