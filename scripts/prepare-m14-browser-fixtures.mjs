// Adds the synthetic M14 map organizations' memberships through the public API of the
// disposable stack. Organizations are bootstrapped beforehand with the operator CLI.
import assert from "node:assert/strict";

const base = process.env.HARBOROPS_BROWSER_BASE_URL || "http://localhost:5173";
const password = process.env.HARBOROPS_TEST_USER_PASSWORD;
if (!password) throw new Error("Disposable fixture password is required");

function session() {
  const cookies = new Map();
  async function call(method, path, data) {
    const headers = { Origin: new URL(base).origin };
    if (method !== "GET") headers["X-HarborOps-CSRF"] = (await call("GET", "/api/v1/auth/csrf")).token;
    if (cookies.size) headers.Cookie = [...cookies].map(([name, value]) => name + "=" + value).join("; ");
    if (data !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(base + path, {
      method, headers, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
    for (const value of response.headers.getSetCookie()) {
      const match = value.match(/^([^=;]+)=([^;]*)/);
      if (match) cookies.set(match[1], match[2]);
    }
    const text = await response.text();
    if (!response.ok) throw new Error(method + " " + path + ": " + response.status);
    return text ? JSON.parse(text) : null;
  }
  return call;
}

async function signIn(email) {
  const call = session();
  await call("POST", "/api/v1/auth/login", { email, password });
  return { call, id: (await call("GET", "/api/v1/auth/session")).user.id };
}

const owner = await signIn("m3-admin-a@example.test");
const members = {
  manager: (await signIn("m3-manager@example.test")).id,
  analyst: (await signIn("m3-analyst@example.test")).id,
  auditor: (await signIn("m4-auditor@example.test")).id
};
const organizations = (await owner.call("GET", "/api/v1/me/organizations")).organizations;
for (const [slug, roles] of [
  ["m14-map", { manager: "Manager", analyst: "Analyst", auditor: "Auditor" }],
  ["m14-empty", { analyst: "Analyst" }]
]) {
  const organization = organizations.find(item => item.slug === slug);
  assert.ok(organization, "Missing organization " + slug);
  await owner.call("PUT", "/api/v1/auth/session/organization", { organizationId: organization.id });
  const root = "/api/v1/organizations/" + organization.id + "/memberships/";
  for (const [name, role] of Object.entries(roles))
    await owner.call("PUT", root + members[name], { role, status: "Active", expectedVersion: null });
}
console.log("M14 browser fixtures prepared");
