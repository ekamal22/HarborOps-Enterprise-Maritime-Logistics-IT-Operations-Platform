// Docker, SQL, HTTP and evidence helpers for the G21 runner. They act only on the ho-m21 project.
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COPY, COPY_ORDER } from "./fixture.mjs";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const PROJECT = "ho-m21", PG = PROJECT + "-postgres-1", API = PROJECT + "-api-1", WORKER = PROJECT + "-worker-1";
export const ORIGIN = "http://localhost:18221";
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const environment = extra => ({ ...process.env, MSYS_NO_PATHCONV: "1", ...extra });
export const run = (file, args, options = {}) => (execFileSync(file, args,
  { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, ...options, env: environment(options.env) }) ?? "").trim();
export const docker = (...args) => run("docker", args);
export function logsOf(name, since) {
  const r = spawnSync("docker", ["logs", ...(since ? ["--since", since] : ["--timestamps"]), name], { encoding: "utf8", maxBuffer: 1 << 28, env: environment() });
  return r.stdout + r.stderr;
}
const later = (file, args) => new Promise((resolve, reject) => execFile(file, args, { env: environment(), maxBuffer: 1 << 26 },
  (error, out) => error ? reject(error) : resolve(out.trim())));

const PSQL = ["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", "harborops", "-d", "harborops", "-At"];
export const sql = text => run("docker", ["exec", "-i", PG, ...PSQL], { input: text });
export const rows = text => JSON.parse(sql(`SELECT COALESCE(json_agg(row_to_json(q)), '[]') FROM (${text}) q`));
export const one = text => rows(text)[0];

// Loads generated rows in one transaction, tables in dependency order.
export async function copyRows(source, { bypassTriggers = false } = {}) {
  const tables = new Map();
  for (const [table, text] of source) {
    if (!tables.has(table)) tables.set(table, []);
    tables.get(table).push(text);
  }
  const child = spawn("docker", ["exec", "-i", PG, ...PSQL], { env: environment(), stdio: ["pipe", "ignore", "pipe"] });
  let errors = "";
  child.stderr.on("data", d => { errors += d; });
  const closed = new Promise(resolve => child.on("close", resolve));
  child.stdin.on("error", () => { /* the exit code below reports it */ });
  const write = async text => { if (!child.stdin.write(text)) await Promise.race([new Promise(r => child.stdin.once("drain", r)), closed]); };
  await write("BEGIN;\n" + (bypassTriggers ? "SET LOCAL session_replication_role=replica;\n" : ""));
  for (const table of COPY_ORDER) {
    const lines = tables.get(table);
    if (!lines) continue;
    await write(`COPY ${table} (${COPY[table]}) FROM STDIN;\n`);
    for (let i = 0; i < lines.length; i += 2000) await write(lines.slice(i, i + 2000).join(""));
    await write("\\.\n");
  }
  child.stdin.end("COMMIT;\n");
  if (await closed !== 0) throw new Error("Fixture load failed: " + errors.slice(0, 600));
  return Object.fromEntries([...tables].map(([table, lines]) => [table, lines.length]));
}

// Holds one statement's locks until released. Used to catch the worker while it owns leases.
export async function holdLock(statement) {
  const name = "g21-hold";
  const child = spawn("docker", ["exec", "-e", "PGAPPNAME=" + name, PG, ...PSQL, "-c", `BEGIN; ${statement}; SELECT pg_sleep(60); COMMIT;`],
    { env: environment(), stdio: "ignore" });
  const closed = new Promise(resolve => child.on("close", resolve));
  await until("the lock is held", () => sql(`SELECT count(*) FROM pg_stat_activity WHERE application_name='${name}' AND wait_event='PgSleep'`) === "1", 15000, 100);
  return async () => { sql(`SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE application_name='${name}'`); await closed; };
}

export async function until(what, test, timeout, step = 500) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await test()) return; await sleep(step); }
  throw new Error(`Timed out after ${timeout} ms waiting until ${what}`);
}

// One signed-in client with its own connection and cookie jar. The product serializes requests of one
// session, so each unit of concurrency needs its own Session.
export class Session {
  constructor(name) { this.name = name; this.jar = new Map(); this.agent = new http.Agent({ keepAlive: true, maxSockets: 1 }); }
  request(method, url, { headers = {}, body } = {}) {
    const data = body === undefined ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const all = { Host: "localhost:18221", ...(this.jar.size ? { Cookie: [...this.jar].map(([k, v]) => k + "=" + v).join("; ") } : {}),
      ...(data ? { "Content-Type": "application/json; charset=utf-8", "Content-Length": data.length } : {}), ...headers };
    return new Promise(resolve => {
      const t0 = Date.now(), start = performance.now();
      const done = (status, buffer, head = {}) => resolve({ status, body: buffer, headers: head, t0, ms: performance.now() - start });
      const req = http.request({ host: "127.0.0.1", port: 18221, method, path: url, headers: all, agent: this.agent, timeout: 60000 }, res => {
        const parts = [];
        res.on("data", d => parts.push(d));
        res.on("error", () => done(-1, Buffer.alloc(0)));
        res.on("end", () => {
          for (const cookie of res.headers["set-cookie"] ?? []) {
            const pair = cookie.split(";")[0], at = pair.indexOf("=");
            if (pair.length === at + 1) this.jar.delete(pair.slice(0, at)); else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
          }
          done(res.statusCode, Buffer.concat(parts), res.headers);
        });
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", () => done(-1, Buffer.alloc(0)));
      if (data) req.write(data);
      req.end();
    });
  }
  async change(method, url, body) {
    const token = JSON.parse((await this.request("GET", "/api/v1/auth/csrf")).body).token;
    return this.request(method, url, { body, headers: { Origin: ORIGIN, "X-HarborOps-CSRF": token } });
  }
  async login(email, password) {
    const r = await this.change("POST", "/api/v1/auth/login", { email, password });
    if (r.status !== 200) throw new Error(`Sign-in ${this.name} returned ${r.status}`);
  }
  async select(organizationId) {
    const r = await this.change("PUT", "/api/v1/auth/session/organization", { organizationId });
    if (![200, 409].includes(r.status)) throw new Error(`Organization choice ${this.name} returned ${r.status}`);
  }
}

// Container memory and CPU, host CPU, and any foreign container, every five seconds.
const MIB = { B: 1 / 1048576, KiB: 1 / 1024, MiB: 1, GiB: 1024 };
export function parseStats(text) {
  return text.split("\n").filter(Boolean).map(l => JSON.parse(l)).map(s => {
    const [, value, unit] = /^([\d.]+)([A-Za-z]+)/.exec(s.MemUsage) ?? [];
    return { name: s.Name.replace(PROJECT + "-", "").replace(/-1$/, ""), mib: Number(value) * MIB[unit], cpu: Number.parseFloat(s.CPUPerc), blockIo: s.BlockIO };
  }).filter(s => Number.isFinite(s.mib) && Number.isFinite(s.cpu));
}
const cpuTimes = () => os.cpus().reduce((t, c) => { for (const [k, v] of Object.entries(c.times)) { t.all += v; if (k === "idle") t.idle += v; } return t; }, { all: 0, idle: 0 });
export const busySince = before => { const now = cpuTimes(); return 100 * (1 - (now.idle - before.idle) / Math.max(1, now.all - before.all)); };
export { cpuTimes };
export function startSampler(write) {
  const state = { stop: false, foreign: new Set(), failures: 0 };
  const loop = (async () => {
    let before = cpuTimes();
    while (!state.stop) {
      const began = Date.now();
      try {
        const names = (await later("docker", ["ps", "--format", "{{.Names}}"])).split("\n").filter(Boolean);
        for (const n of names) if (!n.startsWith(PROJECT + "-")) state.foreign.add(n);
        const own = names.filter(n => [PG, API, WORKER].includes(n));
        if (own.length) for (const s of parseStats(await later("docker", ["stats", "--no-stream", "--format", "{{json .}}", ...own]))) write({ at: Date.now(), ...s });
      } catch { state.failures++; }
      write({ at: Date.now(), name: "host", mib: (os.totalmem() - os.freemem()) / 1048576, cpu: busySince(before) });
      before = cpuTimes();
      await sleep(Math.max(0, 5000 - (Date.now() - began)));
    }
  })();
  return { state, stop: async () => { state.stop = true; await loop; } };
}

export const hashFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// Hashes every evidence file, archives the folder beside itself and marks the files read-only.
export function sealEvidence(dir) {
  const files = fs.readdirSync(dir).filter(f => f !== "manifest.sha256").sort();
  fs.writeFileSync(path.join(dir, "manifest.sha256"), files.map(f => `${hashFile(path.join(dir, f))}  ${f}\n`).join(""));
  const archive = dir + ".tgz";
  run("tar", ["-czf", path.basename(archive), path.basename(dir)], { cwd: path.dirname(dir) });
  for (const f of [...files.map(n => path.join(dir, n)), path.join(dir, "manifest.sha256"), archive]) fs.chmodSync(f, 0o444);
  return { archive, sha256: hashFile(archive) };
}
