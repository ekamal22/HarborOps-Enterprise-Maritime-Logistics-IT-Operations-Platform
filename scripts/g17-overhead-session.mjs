// One P09 run of the pre-registered re-measurement, or a functional rehearsal of it, on a fresh disposable stack.
// Protocol: docs/M17_G17_P09_OPTIMIZATION_PROTOCOL_20261225.md.
//
//   node scripts/g17-overhead-session.mjs run   --kind counted --run n1 --sha <40 hex> --out E:\...\n1
//   node scripts/g17-overhead-session.mjs run   --kind rehearsal --run rehearsal-a --sha <40 hex> --out E:\...
//   node scripts/g17-overhead-session.mjs judge E:\...\n1 E:\...\n2 E:\...\n3
//
// Exit codes of run: 0 complete (PASS or FAIL, read attempt.json), 3 preflight refused (not an attempt), 1 aborted,
// 4 complete but the disposable stack could not be removed (remove it before the next run, the result stands).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {parseArgs} from "node:util";
import {classifyAttempt,judge,lockedBlobProblems,preflightProblems,validRunName} from "./g17-overhead-protocol.mjs";

const repo=path.resolve(import.meta.dirname,"..");
const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+"\n",{flag:"wx"});
const read=file=>JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));
const [command,...rest]=process.argv.slice(2);

if(command==="judge") {
  const verdict=judge(rest.map(dir=>read(path.join(dir,"attempt.json"))));
  console.log(JSON.stringify(verdict,null,2));
  process.exit(verdict.decision==="MET"?0:2);
}
assert.equal(command,"run","use run or judge");
const {values:o}=parseArgs({args:rest,options:{kind:{type:"string"},run:{type:"string"},sha:{type:"string"},
  out:{type:"string"}}});
assert.ok(validRunName(o.kind,o.run??""),"The run name does not belong to the protocol");
assert.match(o.sha??"",/^[0-9a-f]{40}$/);
assert.match(o.out??"",/^E:[\\/]/i,"Evidence belongs on E:");
assert.ok(!fs.existsSync(o.out),"Evidence is never overwritten");
const project="ho-verify-m17-ho-g17-"+o.run;
const shell=process.env.HARBOROPS_POWERSHELL??"powershell.exe";
// Run it, do not just look for the file: an installation with missing libraries still has its executable.
assert.equal(spawnSync(shell,["-NoProfile","-Command","exit 0"]).status,0,
  "A working PowerShell is needed for the ownership-checked cleanup: "+shell);

const secret=()=>crypto.randomBytes(24).toString("base64url"),key=()=>crypto.randomBytes(32).toString("base64");
const environment={...process.env,MSYS_NO_PATHCONV:"1",
  HARBOROPS_DB_PASSWORD:secret(),HARBOROPS_API_DB_PASSWORD:secret(),HARBOROPS_WORKER_DB_PASSWORD:secret(),
  HARBOROPS_M10_CORRECTION_PROOF_KEY:key(),HARBOROPS_M17_LINK_KEY:key(),HARBOROPS_M17_GRAFANA_PASSWORD:secret(),
  HARBOROPS_G17_PROJECT:project,HARBOROPS_G17_EVIDENCE_DIR:o.out,HARBOROPS_SOURCE_SHA:o.sha,
  HARBOROPS_G17_STORAGE_ROOT:o.out+"-stack",HARBOROPS_G17_STATE_ROOT:"/var/lib/ho-verify/"+project};
function execute(file,args,timeout=1200000) {
  const r=spawnSync(file,args,{cwd:repo,env:environment,encoding:"utf8",timeout,maxBuffer:64*1024*1024});
  return {code:r.status??-1,out:String(r.stdout??""),err:String(r.stderr??"")+(r.error?String(r.error):"")};
}
function capture(file,args) {
  const r=execute(file,args);
  assert.equal(r.code,0,file+" "+args.slice(0,2).join(" ")+" failed: "+r.err.slice(-400));
  return r.out.trim();
}

assert.equal(capture("git",["rev-parse","HEAD"]),o.sha,"HEAD is not the requested source");
assert.equal(capture("git",["status","--porcelain"]),"","The worktree must be clean");
assert.deepEqual(lockedBlobProblems(file=>capture("git",["rev-parse","HEAD:"+file])),[]);

if(o.kind==="counted") {
  const file=o.out+"-preflight-"+new Date().toISOString().replace(/[:.]/g,"")+".json";
  fs.mkdirSync(path.dirname(file),{recursive:true});
  execute("powershell.exe",["-NoProfile","-ExecutionPolicy","Bypass","-File",
    path.join(repo,"docs/m17-s25-p09-controlled-protocol-20261115/preflight.ps1"),
    "-OutFile",file,"-Worktree",repo,"-ExpectedSha",o.sha],300000);
  const preflight=fs.existsSync(file)?read(file):null;
  const problems=preflightProblems(preflight,o.sha);
  if(problems.length) {
    console.log("PREFLIGHT_REFUSED "+problems.join("; ")+" "+
      (preflight?.checks??[]).filter(c=>!c.ok).map(c=>c.name+"="+JSON.stringify(c.observed)).join(" "));
    process.exit(3);
  }
}

fs.mkdirSync(o.out,{recursive:true});
const stages=[];
function stage(name,file,args,{allowFailure=false,timeout}={}) {
  const started=new Date().toISOString();
  const r=execute(file,args,timeout);
  fs.writeFileSync(path.join(o.out,String(stages.length+1).padStart(2,"0")+"-"+name+".log"),r.out+"\n--- stderr ---\n"+r.err);
  stages.push({stage:name,exit_code:r.code,started_at_utc:started,ended_at_utc:new Date().toISOString()});
  console.log("STAGE "+name+" exit="+r.code);
  if(r.code!==0&&!allowFailure)throw Error("Stage failed: "+name);
  return r.code;
}
const compose=["compose","-p",project,"-f","compose.m17.verify.yaml","-f","compose.m17.observability.override.yaml",
  "--profile","observability"];
async function ready() {
  for(let i=0;i<60;i++) {
    try{if((await fetch("http://127.0.0.1:18080/health/ready",{signal:AbortSignal.timeout(5000)})).status===200)return;}catch{}
    await new Promise(r=>setTimeout(r,2000));
  }
  throw Error("The isolated API never became ready");
}
let failure=null,stackTouched=false,cleanupFailed=false;
try {
  for(const [kind,list] of [["container",["ps","-a","-q"]],["network",["network","ls","-q"]]])
    assert.equal(capture("docker",[...list,"--filter","label=com.docker.compose.project="+project]),"",
      "The disposable project name is already used by a "+kind);
  for(const id of capture("docker",["network","ls","-q"]).split(/\s+/).filter(Boolean))
    assert.ok(!capture("docker",["network","inspect","--format","{{json .IPAM.Config}}",id]).includes("172.30.247.0/24"),
      "The fixed compose subnet is held by another network");
  for(const [directory,owner] of [["postgres","70:70"],["keyring","1654:1654"]])
    stage("prepare-"+directory,"docker",["run","--rm","--user","0:0","--entrypoint","/bin/sh","-v",
      environment.HARBOROPS_G17_STATE_ROOT+"/"+directory+":/prepared","postgres:16.15-alpine3.24","-c",
      'test -z "$(ls -A /prepared)" && chown '+owner+" /prepared && chmod 700 /prepared"]);
  stackTouched=true;
  stage("build-and-migrate","docker",[...compose,"up","-d","--build","postgres","migrator"]);
  stage("start-stack","docker",[...compose,"up","-d","--build","api","web","otelcol","tempo","prometheus","grafana",
    "dashboard_gateway"]);
  await ready();
  // Image identity: both telemetry modes run this one image, because the overlay changes only an environment value.
  write(path.join(o.out,"images.json"),capture("docker",[...compose,"images","--format","json"]).split("\n")
    .flatMap(line=>JSON.parse(line)).map(({Repository,Tag,ID,ContainerName})=>({Repository,Tag,ID,ContainerName})));
  stage("forty-thousand-hostile-paths-memory-stability",process.execPath,["scripts/check-g17-cardinality-memory.mjs"],
    {allowFailure:true});
  // Exit 1 of the measurement means either FAIL or incomplete. The raw file, not the exit code, says which.
  stage("three-paired-overhead-measurements",process.execPath,["scripts/check-g17-performance.mjs"],{allowFailure:true});
} catch(error) { failure=String(error?.message??error); console.log("ABORTED "+failure); }
if(stackTouched) {
  if(failure)stage("logs","docker",[...compose,"logs","--no-color","--tail","200","api","otelcol","migrator"],{allowFailure:true});
  const code=stage("owned-cleanup",shell,["-NoProfile","-ExecutionPolicy","Bypass","-File","scripts/cleanup-g17-owned.ps1","-ProjectName",project,
    "-EvidenceDirectory",path.join(o.out,"cleanup"),"-StopRunning"],{allowFailure:true});
  cleanupFailed=code!==0;
  if(cleanupFailed)console.log("CLEANUP_FAILED inspect "+project);
}

const rawFile=path.join(o.out,"m17-performance-raw.json"),memoryFile=path.join(o.out,"m17-cardinality-memory-results.json");
const raw=fs.existsSync(rawFile)?read(rawFile):null;
const attempt=classifyAttempt(o.kind,raw);
if(attempt.state==="complete"&&attempt.result==="PASS")
  stage("independent-p09-raw-math-recalculation",process.execPath,["scripts/check-g17-p09-review.mjs"],{allowFailure:true});
const record={schema_version:1,protocol:"docs/M17_G17_P09_OPTIMIZATION_PROTOCOL_20261225.md",kind:o.kind,run:o.run,
  sha:o.sha,project,...attempt,abort_reason:failure,cleanup_failed:cleanupFailed,
  cardinality_memory_result:fs.existsSync(memoryFile)?read(memoryFile).result:null,
  stages,finished_at_utc:new Date().toISOString(),gate_acceptance:"NOT_ACCEPTED"};
write(path.join(o.out,"attempt.json"),record);
const files=fs.readdirSync(o.out,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
  .map(e=>path.relative(o.out,path.join(e.parentPath,e.name)).replaceAll("\\","/")).sort();
fs.writeFileSync(path.join(o.out,"SHA256SUMS"),files.map(f=>
  crypto.createHash("sha256").update(fs.readFileSync(path.join(o.out,f))).digest("hex")+"  "+f).join("\n")+"\n",{flag:"wx"});
for(const e of fs.readdirSync(o.out,{recursive:true,withFileTypes:true}))
  if(e.isFile())fs.chmodSync(path.join(e.parentPath,e.name),0o444);
console.log("ATTEMPT "+o.run+" kind="+o.kind+" state="+attempt.state+" counted="+attempt.counted+
  " result="+(o.kind==="rehearsal"&&attempt.result?"recorded-not-counted":attempt.result));
process.exit(attempt.state!=="complete"?1:cleanupFailed?4:0);
