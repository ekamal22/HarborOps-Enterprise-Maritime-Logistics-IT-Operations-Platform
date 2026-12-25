// Drives a rehearsed deployment through its published web port with synthetic accounts.
//   node journey.mjs HOME_DIR STATE_FILE seed|session|port
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [home, stateFile, action] = process.argv.slice(2);
const setting = (file, key) => readFileSync(`${home}/${file}`, "utf8").match(new RegExp(`^${key}=(.*)$`, "m"))[1];
const base = `http://localhost:${setting("profile.env", "PORT")}`;
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { jar: {} };

function cli(allow, args, input) {
  const release = setting("current.env", "HARBOROPS_RELEASE");
  const run = spawnSync("docker", ["compose", "--env-file", `${home}/current.env`, "-f",
    `${home}/releases/${release}/compose.yaml`, "run", "--rm", "-T", "--no-deps", "-e", `${allow}=true`, "api", ...args],
  { encoding: "utf8", input });
  assert.equal(run.status, 0, run.stderr);
}
async function send(method, path, body) {
  const headers = { Origin: base };
  const cookies = () => Object.entries(state.jar).map(([name, value]) => `${name}=${value}`).join("; ");
  const capture = (response) => {
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
      state.jar[name] = value;
    }
  };
  if (method !== "GET") {
    const token = await fetch(`${base}/api/v1/auth/csrf`, { headers: { ...headers, Cookie: cookies() } });
    capture(token);
    headers["X-HarborOps-CSRF"] = (await token.json()).token;
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(base + path, { method, headers: { ...headers, Cookie: cookies() },
    body: body && JSON.stringify(body) });
  capture(response);
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}
const save = () => writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
const portsPath = () => `/api/v1/organizations/${state.organization}/ports`;

if (action === "seed") {
  const tag = randomBytes(4).toString("hex"), password = randomBytes(24).toString("hex");
  const accounts = ["admin", "manager"].map((role) => `m22-${role}-${tag}@example.test`);
  for (const email of accounts)
    cli("HARBOROPS_ALLOW_ACCOUNT_CLI", ["--account-cli", "provision", email, "Synthetic M22 account"], password + "\n");
  cli("HARBOROPS_ALLOW_ORGANIZATION_CLI", ["--organization-cli", "bootstrap", `m22-${tag}`, "M22 Rehearsal", accounts[0]]);
  const signIn = async (email) => {
    state.jar = {};
    const login = await send("POST", "/api/v1/auth/login", { email, password });
    assert.equal(login.status, 200, "sign-in through the published web port");
    return login.json;
  };
  const managerId = (await signIn(accounts[1])).user.id;
  await signIn(accounts[0]);
  const organizations = await send("GET", "/api/v1/me/organizations");
  state.organization = JSON.stringify(organizations.json).match(/"(?:organizationId|id)":"([0-9a-f-]{36})"/)[1];
  await send("PUT", "/api/v1/auth/session/organization", { organizationId: state.organization });
  const member = await send("PUT", `/api/v1/organizations/${state.organization}/memberships/${managerId}`,
    { role: "Manager", status: "Active" });
  assert.equal(member.status, 200, "membership");
  await signIn(accounts[1]);
  await send("PUT", "/api/v1/auth/session/organization", { organizationId: state.organization });
  save();
} else if (action === "session") {
  console.log((await send("GET", "/api/v1/auth/session")).status);
} else if (action === "port") {
  const created = await send("POST", portsPath(), { referenceCode: `M22-${randomBytes(4).toString("hex").toUpperCase()}`,
    name: "Synthetic M22 port", countryCode: "US" });
  assert.equal(created.status, 201, JSON.stringify(created));
  save();
}
