// Everything the loader needs from Docker. Read or written only inside the named ho-m24 project.
import { spawnSync } from "node:child_process";
import { LABEL, MARKER } from "./guard.mjs";

function docker(args, input) {
  const run = spawnSync("docker", args, { encoding: "utf8", input, timeout: 120_000, env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  if (run.status !== 0) throw new Error(`docker ${args[0]} failed: ${(run.stderr || run.error?.message || "").slice(0, 300)}`);
  return run.stdout.trim();
}
const inspect = (kind, name) => {
  try { return JSON.parse(docker([kind, "inspect", name]))[0]; } catch { return null; }
};

export class Stack {
  constructor(project, composeFile) {
    this.project = project; this.composeFile = composeFile;
  }
  compose(args, input) { return docker(["compose", "-p", this.project, "-f", this.composeFile, ...args], input); }

  psql(sql) {
    return docker(["exec", "-i", `${this.project}-postgres-1`, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "harborops",
      "-d", "harborops", "-Atq"], sql);
  }

  // Reads facts only. A missing object simply leaves its fact empty and the guard refuses.
  facts(baseUrl) {
    const describe = name => {
      const labels = inspect("container", `${this.project}-${name}-1`)?.Config?.Labels ?? {};
      return { project: labels["com.docker.compose.project"], label: labels[LABEL] };
    };
    const api = inspect("container", `${this.project}-api-1`);
    const connection = Object.fromEntries((api?.Config?.Env?.find(x => x.startsWith("ConnectionStrings__HarborOps=")) ?? "")
      .replace("ConnectionStrings__HarborOps=", "").split(";").map(x => x.split("=")).filter(x => x[0] === "Host" || x[0] === "Database"));
    const mount = inspect("container", `${this.project}-postgres-1`)?.Mounts?.find(x => x.Destination === "/var/lib/postgresql/data");
    const volume = mount?.Name ? inspect("volume", mount.Name)?.Labels ?? {} : {};
    const ports = inspect("container", `${this.project}-web-1`)?.NetworkSettings?.Ports ?? {};
    const published = Object.values(ports).flat().filter(Boolean).map(x => x.HostPort);
    const facts = {
      optIn: process.env.HARBOROPS_M24_ALLOW_DISPOSABLE_LOAD, project: this.project, baseUrl,
      database: describe("postgres"),
      api: { ...describe("api"), databaseHost: connection.Host, databaseName: connection.Database },
      volume: { project: volume["com.docker.compose.project"], label: volume[LABEL] },
      publishedByProject: published.includes(new URL(baseUrl).port)
    };
    try {
      facts.marker = this.psql("SELECT purpose FROM m24_fixture.disposable_marker");
      facts.loads = this.psql("SELECT dataset_version||':'||state FROM m24_fixture.dataset_loads").split("\n").filter(Boolean);
      const [organizations, users, shipments] = this.psql(
        "SELECT (SELECT count(*) FROM organizations)||' '||(SELECT count(*) FROM users)||' '||(SELECT count(*) FROM shipments)")
        .split(" ").map(Number);
      Object.assign(facts, { organizations, users, shipments });
    } catch { /* no marker, no schema or no database: the guard refuses */ }
    return facts;
  }
}
export { MARKER };
