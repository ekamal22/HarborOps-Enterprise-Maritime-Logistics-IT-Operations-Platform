#!/usr/bin/env node
// Host side of the few operations a browser test cannot do from inside its container. Requests and replies are
// files in the private folder; there is no network listener. Only the commands below exist, only for ho-m24.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PROJECT_PATTERN } from "./lib/guard.mjs";
import { Stack } from "./lib/stack.mjs";

const [project, composeFile, folder] = process.argv.slice(2);
if (!PROJECT_PATTERN.test(project)) throw new Error("Only an ho-m24 project can be controlled");
const stack = new Stack(project, composeFile);
const worker = `${project}-worker-1`;
let startedAt = new Date().toISOString();
const uuid = value => { if (!/^[0-9a-f-]{36}$/.test(value ?? "")) throw new Error("A receipt id is required"); return value; };
const docker = (...args) => {
  const run = spawnSync("docker", args, { encoding: "utf8", timeout: 60_000 });
  if (run.status !== 0) throw new Error(`docker ${args[0]} failed`);
  return run.stdout + run.stderr;
};
const running = () => docker("inspect", "-f", "{{.State.Running}}", worker).trim() === "true";
const commands = {
  "stop-worker": () => { docker("stop", "-t", "20", worker); return { running: running() }; },
  "start-worker": () => { startedAt = new Date().toISOString(); docker("start", worker); return { running: running() }; },
  // Lines written since the last start, so a test never credits an earlier run.
  "worker-log": () => ({ lines: docker("logs", "--since", startedAt, worker).split("\n").filter(Boolean).slice(-200) }),
  effects: receipt => ({ count: Number(stack.psql(`SELECT count(*) FROM tracking_processing_effects WHERE receipt_id='${uuid(receipt)}'`)) }),
  // KPI snapshots hold one of two slots per user for ten minutes. Only disposable snapshots go; the quota is unchanged.
  "reset-reports": () => { stack.psql("DELETE FROM operational_kpi_reports"); return {}; }
};

fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(path.join(folder, "ready"), "");
for (;;) {
  for (const name of fs.readdirSync(folder).filter(x => /^request-[a-z0-9-]+\.json$/.test(x))) {
    const file = path.join(folder, name);
    let reply;
    try {
      const { command, argument } = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!Object.hasOwn(commands, command)) throw new Error("Unknown command");
      reply = { ok: true, ...commands[command](argument) };
    } catch (error) { reply = { ok: false, error: error.message }; }
    fs.unlinkSync(file);
    const target = path.join(folder, name.replace("request-", "reply-"));
    fs.writeFileSync(target + ".part", JSON.stringify(reply));
    fs.renameSync(target + ".part", target);
  }
  await new Promise(resolve => setTimeout(resolve, 200));
}
