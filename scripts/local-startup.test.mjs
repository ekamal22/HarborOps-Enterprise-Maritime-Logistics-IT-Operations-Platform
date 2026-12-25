// The documented local startup: README, .env.example, the secret generator, compose.yaml and the opt-in M18 override.
import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = name => readFileSync(path.join(root, name), "utf8");
const entries = text => Object.fromEntries(text.split(/\r?\n/).filter(line => /^[A-Z0-9_]+=/.test(line))
  .map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
const passwords = ["HARBOROPS_DB_PASSWORD", "HARBOROPS_API_DB_PASSWORD", "HARBOROPS_WORKER_DB_PASSWORD"];
const keys = ["HARBOROPS_M10_CORRECTION_PROOF_KEY", "HARBOROPS_M12_EXPORT_PROOF_KEY"];
const generate = target => spawnSync(process.execPath, [path.join(root, "scripts/generate-local-env.mjs"), "--out", target], {encoding: "utf8"});

function withFolder(run) {
  const folder = mkdtempSync(path.join(tmpdir(), "ho-local-env-"));
  try { run(folder); } finally { rmSync(folder, {recursive: true, force: true}); }
}

test("the template covers every Compose variable and holds no usable secret", () => {
  const template = entries(read(".env.example"));
  const compose = read("compose.yaml");
  const required = [...new Set([...compose.matchAll(/\$\{([A-Z0-9_]+):\?/g)].map(match => match[1]))].sort();
  assert.deepEqual(required, [...passwords, keys[0]].sort());
  const optional = [...new Set([...compose.matchAll(/\$\{([A-Z0-9_]+):-/g)].map(match => match[1]))]
    .filter(name => name !== "HARBOROPS_SOURCE_SHA");
  for (const name of [...required, ...optional]) assert.ok(Object.hasOwn(template, name), name + " is missing from .env.example");
  for (const name of [...passwords, ...keys]) assert.equal(template[name], "", name + " must be empty in .env.example");
  for (const [name, value] of Object.entries(template))
    if (![...passwords, ...keys].includes(name)) assert.equal(value, "false", name + " must default to off");
});

test("the generator writes distinct valid secrets, prints none and never replaces a file", () => withFolder(folder => {
  const first = path.join(folder, "first.env"), second = path.join(folder, "second.env");
  const run = generate(first);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(generate(second).status, 0);
  const written = readFileSync(first, "utf8"), values = entries(written), other = entries(readFileSync(second, "utf8"));
  assert.deepEqual(Object.keys(values), Object.keys(entries(read(".env.example"))));
  const secrets = [...passwords, ...keys].map(name => values[name]);
  assert.equal(new Set(secrets).size, secrets.length, "secrets must differ from each other");
  for (const name of passwords) assert.match(values[name], /^[A-Za-z0-9_-]{43}$/);
  for (const name of keys) {
    assert.match(values[name], /^[A-Za-z0-9+/]{43}=$/);
    assert.equal(Buffer.from(values[name], "base64").length, 32);
  }
  for (const name of [...passwords, ...keys]) {
    assert.notEqual(values[name], other[name], name + " must be random");
    assert.ok(!(run.stdout + run.stderr).includes(values[name]), name + " was printed");
  }
  const again = generate(first);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already exists and was not changed/);
  assert.equal(readFileSync(first, "utf8"), written);
}));

test("an existing file without a required value is reported by name and left alone", () => withFolder(folder => {
  const target = path.join(folder, "old.env");
  assert.equal(generate(target).status, 0);
  const old = readFileSync(target, "utf8").replace(/^HARBOROPS_WORKER_DB_PASSWORD=.*$/m, "HARBOROPS_WORKER_DB_PASSWORD=");
  writeFileSync(target, old);
  const run = generate(target);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no value for: HARBOROPS_WORKER_DB_PASSWORD$/m);
  assert.equal(readFileSync(target, "utf8"), old);
}));

test("the generated file is ignored by Git and the README uses the generator", () => {
  assert.equal(spawnSync("git", ["check-ignore", "-q", ".env"], {cwd: root}).status, 0);
  assert.equal(spawnSync("git", ["ls-files", "--error-unmatch", ".env"], {cwd: root}).status, 1);
  const startup = read("README.md").split("### Baseline Compose startup")[1]?.split("\n### ")[0] ?? "";
  assert.ok(startup.indexOf("node scripts/generate-local-env.mjs") > 0, "README must create .env with the generator");
  assert.ok(startup.indexOf("node scripts/generate-local-env.mjs") < startup.indexOf("docker compose up -d --build"));
  assert.ok(startup.includes("compose.m18.incidents.override.yaml"));
});

test("only the named opt-in override enables M18, and it changes nothing else", () => {
  const name = "compose.m18.incidents.override.yaml";
  const mentions = readdirSync(root).filter(file => /^(docker-)?compose.*\.ya?ml$/.test(file) && /m18/i.test(read(file)));
  // The disposable demonstration stack is the one other file that turns the feature on. It is never a default file.
  const demonstration = "compose.m24.verify.yaml";
  assert.deepEqual(mentions, [name, demonstration]);
  assert.match(read(demonstration), /harborops\.m24: disposable/);
  assert.match(read(demonstration), /^name: ho-m24/m);
  assert.match(read("web/Dockerfile"), /^ARG VITE_M18_ENABLED=false$/m);
  const body = read(name).split(/\r?\n/).filter(line => line && !line.startsWith("#"));
  assert.deepEqual(body, [
    "services:", "  api:", "    environment:", '      M18__EnableIncidents: "true"',
    "  web:", "    image: harborops-web:m18-incidents", "    build:", "      args:", '        VITE_M18_ENABLED: "true"'
  ]);
});
