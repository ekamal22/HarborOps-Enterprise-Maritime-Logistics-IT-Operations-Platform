import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

// Regression checks for the M20 security review findings F08 and F10.
const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8").replaceAll("\r\n", "\n");

test("the web image ends as an unprivileged user", () => {
  const runtime = read("web/Dockerfile").split(/^FROM /m).at(-1);
  const users = [...runtime.matchAll(/^USER (\S+)$/gm)].map((match) => match[1]);
  assert.equal(users.at(-1), "nginx");
});

test("the web service runs read-only without capabilities", () => {
  for (const file of ["compose.yaml", "compose.baseline.verify.yaml"]) {
    const web = read(file).split(/^ {2}web:\n/m)[1].split(/^(?: {2})?\S[^\n]*:\n/m)[0];
    assert.match(web, /^ {4}read_only: true$/m, file);
    assert.match(web, /^ {4}cap_drop: \[ALL\]$/m, file);
    assert.match(web, /no-new-privileges:true/, file);
  }
});

test("every project has a NuGet lock file and image builds restore in locked mode", () => {
  for (const group of ["src/", "tests/"])
    for (const name of readdirSync(new URL(group, root)).filter((entry) => entry.startsWith("HarborOps.")))
      assert.ok(existsSync(new URL(`${group}${name}/packages.lock.json`, root)), name);
  for (const file of ["src/HarborOps.Api/Dockerfile", "src/HarborOps.Worker/Dockerfile"]) {
    const restores = read(file).split("\n").filter((line) => line.startsWith("RUN dotnet restore"));
    assert.equal(restores.length, 1, file);
    assert.match(restores[0], / --locked-mode$/, file);
  }
});
