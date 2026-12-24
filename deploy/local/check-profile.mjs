// Checks the resolved deployment profile before anything is started:
//   docker compose ... --profile "*" config --format json | node deploy/local/check-profile.mjs
// deploy.sh runs it on every start, so an edited or overridden profile that publishes a
// non-loopback port or drops a restriction is refused.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const services = ["api", "migrator", "postgres", "web", "worker"];
const optIn = ["M10__EnableProjector", "M11__EnableEvaluator", "M13__EnableIdleCleanup", "M15__EnableDelivery"];

export function profileProblems(config) {
  const problems = [];
  const need = (ok, message) => { if (!ok) problems.push(message); };
  const found = Object.keys(config.services ?? {}).sort();
  need(JSON.stringify(found) === JSON.stringify(services), `services are ${found}, expected ${services}`);

  for (const [name, service] of Object.entries(config.services ?? {})) {
    const fail = (ok, message) => need(ok, `${name}: ${message}`);
    fail(/^[1-9]\d*:[1-9]\d*$/.test(service.user ?? ""), "no numeric non-root user");
    fail(service.read_only === true, "root filesystem is writable");
    fail(service.cap_drop?.includes("ALL"), "capabilities are not dropped");
    fail(!service.cap_add?.length, "capabilities are added");
    fail(service.privileged !== true, "privileged");
    fail(service.security_opt?.length === 1 && service.security_opt[0] === "no-new-privileges:true",
      "security options differ from no-new-privileges only");
    fail(Number(service.mem_limit) > 0, "no memory limit");
    fail(Number(service.cpus) > 0, "no CPU limit");
    fail(Number(service.pids_limit) > 0, "no process limit");
    fail(service.logging?.options?.["max-size"] && service.logging?.options?.["max-file"], "logs are unbounded");
    fail(service.pull_policy === "never", "images could be pulled at start");
    fail(service.image?.startsWith(`${config.name}-`), "image is not built by this deployment");
    fail(name === "migrator" || service.healthcheck?.test?.length > 1, "no health check");
    for (const key of ["network_mode", "pid", "ipc", "uts", "userns_mode", "cgroup"])
      fail(!String(service[key] ?? "").match(/host|container:/), `shares ${key} with another namespace`);
    fail(!service.devices?.length && !service.extra_hosts, "has devices or extra hosts");
    for (const volume of service.volumes ?? []) {
      const entryPoint = volume.type === "bind" && volume.read_only &&
        volume.target === "/run/harborops/start.sh";
      const data = volume.type === "volume" && ["db", "keys"].includes(volume.source);
      fail(entryPoint || data, `unexpected mount at ${volume.target}`);
    }
    for (const port of service.ports ?? [])
      fail(name === "web" && port.host_ip === "127.0.0.1", `publishes port ${port.target} on ${port.host_ip ?? "all interfaces"}`);
    for (const [key, value] of Object.entries(service.environment ?? {})) {
      const secret = /pass(word|wd)|secret|token|_key(__|$)|proof/i;
      fail(!/pass(word|wd)\s*=/i.test(value ?? "") && (!secret.test(key) || key.endsWith("_FILE")),
        `${key} carries a secret in the configuration`);
      fail(!/PUBLIC_HOST|OTLP|EXPORTER/i.test(key), `${key} configures an external endpoint`);
      fail(!optIn.includes(key) || value === "false", `${key} is enabled`);
    }
    const networks = Object.keys(service.networks ?? {}).sort().join();
    fail(networks === (name === "web" ? "backend,edge" : "backend"), `is on networks ${networks}`);
  }
  need(config.services?.worker?.profiles?.includes("worker"), "worker: starts by default");
  need(config.networks?.backend?.internal === true, "backend network has an outbound route");
  for (const [name, volume] of Object.entries(config.volumes ?? {}))
    need(volume.external === true, `volume ${name} could be deleted by Compose`);
  for (const [name, secret] of Object.entries(config.secrets ?? {}))
    need(secret.file && !secret.environment && !secret.content, `secret ${name} does not come from a file`);
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = profileProblems(JSON.parse(readFileSync(0, "utf8")));
  for (const problem of problems) console.error(`profile refused: ${problem}`);
  process.exitCode = problems.length ? 1 : 0;
}
