// Diagnostic memory attribution, protocol section 2. NOT a P09 measurement: it records no latency, prints no
// verdict and is not run on an idle machine. It answers one question: which kind of memory does telemetry add?
//
// usage: node attribute-memory.mjs <output dir> <plan.json>
//   plan.json: [{"name":"base-off","image":"ho-base-api:latest","telemetry":false,"env":{},"probe":true}, ...]
// "probe":true loads the in-process probe and gives the breakdown by kind. The probe itself allocates and shifts the
// garbage collector, so its totals are not comparable with an unmodified process. "probe":false loads nothing into the
// process and reads only the container total from outside. With "maps":true it also reads the memory map the kernel
// keeps for the process, still from outside, right after each total. "collections":true (with "probe":false) loads the
// probe in its quiet variant, which only notes each garbage collection.
// The probe assembly directory (built from ./probe) is given in HO_G17_PROBE_DIR. Every resource is named ho-g17-*.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

const [out,planFile]=process.argv.slice(2);
assert.ok(out&&planFile,"usage: attribute-memory.mjs <output dir> <plan.json>");
const plan=JSON.parse(fs.readFileSync(planFile,"utf8"));
const probe=process.env.HO_G17_PROBE_DIR;
assert.ok(probe&&fs.existsSync(path.join(probe,"G17Probe.dll")),"HO_G17_PROBE_DIR must hold G17Probe.dll");
fs.mkdirSync(out,{recursive:true});
const repo=path.resolve(import.meta.dirname,"../..");
const net="ho-g17-net",port=18090,api="http://127.0.0.1:"+port;
const secret=()=>crypto.randomBytes(24).toString("base64url");
const key=()=>crypto.randomBytes(32).toString("base64");
const db=secret(),apiDb=secret(),workerDb=secret(),proof=key(),link=key();
const postgresImage=process.env.HO_G17_POSTGRES_IMAGE??"ho-base-postgres:16.15-rootless";
const environment={...process.env,MSYS_NO_PATHCONV:"1"};
function docker(args,{input,allowFailure=false}={}) {
  const r=spawnSync("docker",args,{encoding:"utf8",input,timeout:180000,maxBuffer:64*1024*1024,env:environment});
  if(!allowFailure)assert.equal(r.status,0,"docker "+args.slice(0,3).join(" ")+" failed: "+String(r.stderr).slice(-600));
  return String(r.stdout).trim();
}
const env=o=>Object.entries(o).flatMap(([k,v])=>["-e",k+"="+v]);
const names=["ho-g17-api","ho-g17-otelcol","ho-g17-pg"];
function cleanup() {
  for(const n of names)docker(["rm","-f",n],{allowFailure:true});
  docker(["volume","rm","ho-g17-keys"],{allowFailure:true});
  docker(["network","rm",net],{allowFailure:true});
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const connection=(user,password)=>"Host=ho-g17-pg;Port=5432;Database=harborops;Username="+user+";Password="+password;
const apiEnvironment={
  ASPNETCORE_ENVIRONMENT:"Production",Identity__AllowInsecureLoopbackHttp:"true",
  Identity__TrustedLocalHttpPeers:"172.30.249.1",Identity__KeyRingPath:"/keys",
  ConnectionStrings__HarborOps:connection("harborops_api",apiDb),
  Cors__AllowedOrigins__0:"http://localhost:15173",M10CorrectionProof__Key:proof
};
// The same values as compose.m17.observability.override.yaml.
const telemetryEnvironment=on=>({M17__Enabled:String(on),M17__OtlpEndpoint:"http://otelcol:4317",M17__LinkKey:link,
  OTEL_BSP_MAX_QUEUE_SIZE:"2048",OTEL_BSP_MAX_EXPORT_BATCH_SIZE:"256",OTEL_BSP_EXPORT_TIMEOUT:"1000",
  OTEL_BSP_SCHEDULE_DELAY:"1000",OTEL_ATTRIBUTE_COUNT_LIMIT:"16",OTEL_ATTRIBUTE_VALUE_LENGTH_LIMIT:"120",
  OTEL_SPAN_EVENT_COUNT_LIMIT:"0",OTEL_SPAN_LINK_COUNT_LIMIT:"0",OTEL_METRIC_EXPORT_INTERVAL:"15000",
  OTEL_METRIC_EXPORT_TIMEOUT:"2500"});
const oneOff=(image,extra,args,input)=>docker(["run","--rm","-i","--network",net,"-v","ho-g17-keys:/keys",
  ...env({...apiEnvironment,...extra}),image,...args],{input});
async function ready() {
  for(let i=0;i<60;i++) {
    try{if((await fetch(api+"/health/ready",{signal:AbortSignal.timeout(5000)})).status===200)return;}catch{}
    await sleep(1000);
  }
  throw Error("API not ready: "+docker(["logs","--tail","40","ho-g17-api"],{allowFailure:true}));
}
class Session {
  jar=new Map();
  take(res){for(const c of res.headers.getSetCookie()){const p=c.split(";")[0],i=p.indexOf("=");this.jar.set(p.slice(0,i),p.slice(i+1));}}
  get cookie(){return [...this.jar].map(([k,v])=>k+"="+v).join("; ");}
  async send(method,route,body) {
    const common={Origin:api,...(this.jar.size?{Cookie:this.cookie}:{})};
    const token=await fetch(api+"/api/v1/auth/csrf",{headers:common});this.take(token);
    const csrf=(await token.json()).token;
    const res=await fetch(api+route,{method,body:JSON.stringify(body),headers:{Origin:api,Cookie:this.cookie,
      "X-HarborOps-CSRF":csrf,"Content-Type":"application/json"}});
    this.take(res);await res.arrayBuffer();return res.status;
  }
}
async function startApi(row) {
  docker(["rm","-f","ho-g17-api"],{allowFailure:true});
  docker(["run","-d","--name","ho-g17-api","--network",net,"-p","127.0.0.1:"+port+":8080","--tmpfs","/tmp",
    "-v","ho-g17-keys:/keys",...(row.probe||row.collections?["-v",path.resolve(probe)+":/probe:ro"]:[]),
    ...env({...apiEnvironment,...telemetryEnvironment(row.telemetry),
      ...(row.probe||row.collections?{DOTNET_STARTUP_HOOKS:"/probe/G17Probe.dll"}:{}),
      ...(row.collections?{G17_PROBE:"collections"}:{}),...row.env}),row.image]);
  await ready();
}
async function burst(route,cookie) {
  for(let i=0;i<80;i+=8)await Promise.all(Array.from({length:8},async()=>{
    const r=await fetch(api+route,{headers:cookie?{Cookie:cookie}:{}});await r.arrayBuffer();assert.equal(r.status,200);
  }));
}
function containerMib() {
  const text=JSON.parse(docker(["stats","--no-stream","--format","{{json .}}","ho-g17-api"])).MemUsage.split("/")[0].trim();
  const found=/^([\d.]+)(KiB|MiB|GiB)$/.exec(text);assert.ok(found,"unrecognized memory figure "+text);
  return Number(found[1])*{KiB:1/1024,MiB:1,GiB:1024}[found[2]];
}
// The managed heap is the anonymous address range with the largest reservation.
function processMib() {
  const maps=[];
  for(const line of docker(["exec","ho-g17-api","cat","/proc/1/smaps"]).split("\n")) {
    const head=/^([0-9a-f]+)-([0-9a-f]+) (\S+) \S+ \S+ \S+\s*(.*)$/.exec(line);
    if(head)maps.push({start:BigInt("0x"+head[1]),end:BigInt("0x"+head[2]),name:head[4],rss:0});
    else if(line.startsWith("Rss:"))maps.at(-1).rss=Number(line.split(/\s+/)[1])/1024;
  }
  let best=[0,-1],size=0n;
  for(let i=0;i<maps.length;) {
    let j=i;while(j+1<maps.length&&!maps[i].name&&!maps[j+1].name&&maps[j+1].start===maps[j].end)j++;
    if(!maps[i].name&&maps[j].end-maps[i].start>size){size=maps[j].end-maps[i].start;best=[i,j];}
    i=j+1;
  }
  const kinds={gc_heap:0,jit_and_loader:0,managed_files:0,native_files:0,other_anonymous:0,other:0};
  maps.forEach((m,i)=>{kinds[i>=best[0]&&i<=best[1]?"gc_heap":m.name.includes("doublemapper")?"jit_and_loader"
    :m.name.endsWith(".dll")?"managed_files":m.name.includes(".so")?"native_files"
    :!m.name||m.name==="[heap]"?"other_anonymous":"other"]+=m.rss;});
  return Object.fromEntries(Object.entries(kinds).map(([k,v])=>[k,Math.round(v*10)/10]));
}
const results=[];
cleanup();
try {
  docker(["network","create","--subnet","172.30.249.0/24","--gateway","172.30.249.1",net]);
  docker(["volume","create","ho-g17-keys"]);
  docker(["run","-d","--name","ho-g17-pg","--network",net,"--user","70:70",
    "--tmpfs","/var/lib/postgresql/data:uid=70,gid=70,mode=0700",
    ...env({POSTGRES_DB:"harborops",POSTGRES_USER:"harborops",POSTGRES_PASSWORD:db}),postgresImage]);
  for(let i=0,ok=0;i<60&&ok<2;i++){await sleep(1000);
    ok=docker(["exec","ho-g17-pg","pg_isready","-h","127.0.0.1","-U","harborops"],{allowFailure:true}).includes("accepting")?ok+1:0;}
  const first=plan[0].image;
  docker(["run","--rm","--network",net,...env({ConnectionStrings__HarborOps:connection("harborops",db),
    AuditRoles__ApiPassword:apiDb,AuditRoles__WorkerPassword:workerDb,M10CorrectionProof__Key:proof,
    Identity__AllowInsecureLoopbackHttp:"true",Identity__KeyRingPath:"/tmp/keys"}),first,"--migrate"]);
  docker(["run","-d","--name","ho-g17-otelcol","--network",net,"--network-alias","otelcol",
    "-v",path.join(repo,"monitoring/m17/collector.yaml")+":/etc/otelcol/config.yaml:ro",
    "otel/opentelemetry-collector-contrib:0.165.0","--config=/etc/otelcol/config.yaml"]);
  const password=secret(),mail=n=>"g17-diag-"+n+"@example.test";
  for(const n of ["admin","manager"])oneOff(first,{HARBOROPS_ALLOW_ACCOUNT_CLI:"true"},
    ["--account-cli","provision",mail(n),"G17 Diagnostic User"],password+"\n");
  oneOff(first,{HARBOROPS_ALLOW_ORGANIZATION_CLI:"true"},
    ["--organization-cli","bootstrap","g17-diag","G17 Diagnostic Organization",mail("admin")]);
  const sql=q=>docker(["exec","ho-g17-pg","psql","-U","harborops","-d","harborops","-Atc",q]);
  const org=sql("SELECT id FROM organizations WHERE slug='g17-diag'");
  const managerId=sql("SELECT id FROM users WHERE email='"+mail("manager")+"'");
  await startApi({...plan[0],telemetry:false,env:{}});
  const admin=new Session(),manager=new Session();
  assert.equal(await admin.send("POST","/api/v1/auth/login",{email:mail("admin"),password}),200);
  await admin.send("PUT","/api/v1/auth/session/organization",{organizationId:org});
  assert.equal(await admin.send("PUT","/api/v1/organizations/"+org+"/memberships/"+managerId,{role:"Manager",status:"Active"}),200);
  assert.equal(await manager.send("POST","/api/v1/auth/login",{email:mail("manager"),password}),200);
  await manager.send("PUT","/api/v1/auth/session/organization",{organizationId:org});
  const scoped="/api/v1/organizations/"+org+"/ports";

  for(const row of plan) {
    await startApi(row);
    await burst("/api/v1/system/baseline");await burst(scoped,manager.cookie);
    const totals=row.probe?[]:[containerMib()],maps=[];
    if(row.maps)maps.push(processMib());
    for(let k=0;k<15;k++) {
      await burst("/api/v1/system/baseline");await burst(scoped,manager.cookie);
      if(row.probe)await sleep(1500);else totals.push(containerMib());
      if(row.maps)maps.push(processMib());
    }
    if(!row.probe) {
      results.push({...row,container_peak_mib:Math.max(...totals),container_mib:totals,...(row.maps?{process_mib:maps}:{}),
        ...(row.collections?{collections:docker(["exec","ho-g17-api","cat","/tmp/g17-probe.jsonl"]).split("\n").map(x=>JSON.parse(x))}:{})});
      console.log(row.name,"container peak",Math.max(...totals),"|",totals.map(x=>x.toFixed(0)).join(" "));
      if(row.maps)for(const k of Object.keys(maps[0]))console.log("   ",k.padEnd(16),maps.map(m=>m[k].toFixed(0)).join(" "));
      continue;
    }
    const lines=docker(["exec","ho-g17-api","cat","/tmp/g17-probe.jsonl"]).split("\n").map(x=>JSON.parse(x));
    const errors=lines.filter(x=>x.error).length,samples=lines.filter(x=>!x.error);
    assert.ok(samples.length>20,"too few probe samples");
    const peak=samples.reduce((a,b)=>b.cgroup_mib>a.cgroup_mib?b:a);
    results.push({...row,probe_errors:errors,peak,last:samples.at(-1),samples});
    console.log(row.name,"peak",JSON.stringify(peak));console.log(row.name,"last",JSON.stringify(samples.at(-1)));
  }
} finally {
  fs.writeFileSync(path.join(out,"attribution.json"),JSON.stringify({
    kind:"DIAGNOSTIC_ATTRIBUTION_NOT_A_P09_RESULT",recorded_utc:new Date().toISOString(),results},null,1)+"\n",{flag:"wx"});
  cleanup();
}
