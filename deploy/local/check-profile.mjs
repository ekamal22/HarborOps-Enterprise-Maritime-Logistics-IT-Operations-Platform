// Checks the resolved deployment profile before anything is started:
//   docker compose ... --profile "*" config --format json |
//     node deploy/local/check-profile.mjs RELEASE_DIRECTORY SECRETS_DIRECTORY
// deploy.sh runs it on every start. Settings, mounts, secrets, entry points and environment names
// are compared with the lists below, so anything that is not listed is refused, also when it is new.
// It checks the configuration, not the content of start.sh or of the images.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const start = "/run/harborops/start.sh";
const connection = ["HARBOROPS_DB_CONNECTION"];
const identity = ["Identity__AllowInsecureLoopbackHttp", "Identity__KeyRingPath"];
const optIn = ["M10__EnableProjector", "M11__EnableEvaluator", "M15__EnableDelivery"];
const cleanup = "M13__EnableIdleCleanup";
const expected = {
  api: {
    secrets: ["api_db_password", "m10_proof_key", "m12_proof_key"], volumes: ["keys:/keys"], tmpfs: ["/tmp"],
    environment: [...connection, ...identity, ...optIn, cleanup, "ASPNETCORE_ENVIRONMENT", "Identity__TrustedLocalHttpPeers",
      "ReverseProxy__KnownProxies__0"],
  },
  migrator: {
    secrets: ["api_db_password", "db_password", "m10_proof_key", "m12_proof_key", "worker_db_password"],
    volumes: [], tmpfs: ["/tmp"], environment: [...connection, ...identity],
  },
  postgres: {
    secrets: ["db_password"], volumes: ["db:/var/lib/postgresql/data"], tmpfs: ["/tmp", "/var/run/postgresql"],
    environment: ["POSTGRES_DB", "POSTGRES_PASSWORD_FILE", "POSTGRES_USER"],
  },
  web: { secrets: [], volumes: [], tmpfs: ["/tmp"], environment: [] },
  worker: { secrets: ["worker_db_password"], volumes: [], tmpfs: ["/tmp"], environment: connection },
};
const settings = ["build", "cap_add", "cap_drop", "command", "cpus", "depends_on", "entrypoint", "environment",
  "healthcheck", "image", "labels", "logging", "mem_limit", "networks", "pids_limit", "ports", "privileged",
  "profiles", "pull_policy", "read_only", "restart", "secrets", "security_opt", "shm_size", "stop_grace_period",
  "tmpfs", "ulimits", "user", "volumes"];

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const list = (items) => [...items].sort();
const path = (text) => String(text ?? "").replaceAll("\\", "/").replace(/^[A-Z]:/, (drive) => drive.toLowerCase());

export function profileProblems(config, releaseDirectory, secretsDirectory) {
  const problems = [];
  const need = (ok, message) => { if (!ok) problems.push(message); };
  const found = Object.keys(config.services ?? {}).sort();
  need(same(found, Object.keys(expected)), `services are ${found}, expected ${Object.keys(expected)}`);

  for (const [name, service] of Object.entries(config.services ?? {})) {
    const fail = (ok, message) => need(ok, `${name}: ${message}`);
    const wanted = expected[name];
    if (!wanted) continue;
    for (const key of Object.keys(service)) fail(settings.includes(key), `setting ${key} is not allowed`);
    fail(/^[1-9]\d*:[1-9]\d*$/.test(service.user ?? ""), "no numeric non-root user");
    fail(service.read_only === true, "root filesystem is writable");
    fail(service.cap_drop?.includes("ALL"), "capabilities are not dropped");
    fail(!service.cap_add?.length, "capabilities are added");
    fail(!service.privileged, "privileged");
    fail(same(service.security_opt, ["no-new-privileges:true"]), "security options differ from no-new-privileges only");
    // Compose prints a limit of 0 as an empty object.
    fail(same(service.ulimits, { core: {} }) || same(service.ulimits, { core: 0 }), "core dumps are not disabled");
    fail(Number(service.mem_limit) > 0, "no memory limit");
    fail(Number(service.cpus) > 0, "no CPU limit");
    fail(Number(service.pids_limit) > 0, "no process limit");
    fail(service.logging?.driver === "local" && service.logging.options?.["max-size"] === "10m" &&
      service.logging.options?.["max-file"] === "3", "logs are not capped at 3 files of 10 MB");
    fail(service.pull_policy === "never", "images could be pulled at start");
    fail(service.image?.startsWith(`${config.name}-${name === "migrator" ? "api" : name}:`),
      "image is not built by this deployment");
    fail(name === "migrator" || service.healthcheck?.test?.length > 1, "no health check");
    fail(same(service.entrypoint ?? null, name === "web" ? null : ["/bin/sh", start, name]), "entry point differs");
    fail(!service.command, "command differs");

    const secrets = list((service.secrets ?? []).map((secret) => secret.source));
    fail(same(secrets, wanted.secrets), `secrets are ${secrets}, expected ${wanted.secrets}`);
    for (const secret of service.secrets ?? [])
      fail(secret.target === `/run/secrets/${secret.source}`, `secret ${secret.source} is mounted elsewhere`);
    const mounts = [...wanted.volumes, ...(name === "web" ? [] : [start])];
    for (const volume of service.volumes ?? []) {
      const entryPoint = volume.type === "bind" && volume.read_only === true && volume.target === start &&
        path(volume.source) === `${path(releaseDirectory)}/start.sh`;
      const mount = entryPoint ? start : volume.type === "volume" ? `${volume.source}:${volume.target}` : "";
      const index = mounts.indexOf(mount);
      if (index < 0) fail(false, `unexpected mount at ${volume.target}`); else mounts.splice(index, 1);
    }
    fail(!mounts.length, `mount missing: ${mounts}`);
    const writable = list((service.tmpfs ?? []).map((entry) => entry.split(":")[0]));
    fail(same(writable, wanted.tmpfs), `writable paths are ${writable}, expected ${wanted.tmpfs}`);

    for (const port of service.ports ?? [])
      fail(name === "web" && port.host_ip === "127.0.0.1", `publishes port ${port.target} on ${port.host_ip ?? "all interfaces"}`);
    for (const [key, value] of Object.entries(service.environment ?? {})) {
      const secret = /pass(word|wd)|secret|token|_key(__|$)|proof/i;
      fail(!/pass(word|wd)\s*=/i.test(value ?? "") && (!secret.test(key) || key.endsWith("_FILE")),
        `${key} carries a secret in the configuration`);
      fail(!/PUBLIC_HOST|OTLP|EXPORTER/i.test(key), `${key} configures an external endpoint`);
      fail(!optIn.includes(key) || value === "false", `${key} is enabled`);
      fail(wanted.environment.includes(key), `${key} is not a known setting`);
    }
    const networks = Object.keys(service.networks ?? {}).sort().join();
    fail(networks === (name === "web" ? "backend,edge" : "backend"), `is on networks ${networks}`);
  }
  need(config.services?.api?.environment?.[cleanup] === "true", "api: removal of expired report snapshots is switched off");
  need(config.services?.worker?.profiles?.includes("worker"), "worker: starts by default");
  need(config.networks?.backend?.internal === true, "backend network has an outbound route");
  need(same(Object.keys(config.networks ?? {}).sort(), ["backend", "edge"]), "networks differ from backend and edge");
  for (const [name, network] of Object.entries(config.networks ?? {}))
    for (const key of Object.keys(network ?? {}))
      need(["name", "ipam", "internal", "labels"].includes(key), `network ${name} has setting ${key}`);
  for (const [name, volume] of Object.entries(config.volumes ?? {}))
    need(volume.external === true, `volume ${name} could be deleted by Compose`);
  for (const [name, secret] of Object.entries(config.secrets ?? {}))
    need(path(secret.file) === `${path(secretsDirectory)}/${name}` && !secret.environment && !secret.content,
      `secret ${name} does not come from its file in the deployment home`);
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [releaseDirectory, secretsDirectory] = process.argv.slice(2);
  const problems = releaseDirectory && secretsDirectory
    ? profileProblems(JSON.parse(readFileSync(0, "utf8")), releaseDirectory, secretsDirectory)
    : ["the release and secrets directories are required"];
  for (const problem of problems) console.error(`profile refused: ${problem}`);
  process.exitCode = problems.length ? 1 : 0;
}
