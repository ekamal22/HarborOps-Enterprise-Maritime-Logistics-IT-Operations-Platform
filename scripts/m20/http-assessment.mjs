// M20-03 controlled HTTP assessment of a disposable local stack. It only talks to loopback
// addresses. It sends hostile and excessive requests and ends the sessions of the account it
// signs in with, so it must never be pointed at anything that holds real data.
//
//   HARBOROPS_ASSESS_WEB=http://localhost:5191 HARBOROPS_ASSESS_API=http://127.0.0.1:8191 \
//   HARBOROPS_ASSESS_EMAIL=... HARBOROPS_ASSESS_PASSWORD=... node scripts/m20/http-assessment.mjs report.json
//
// Exit 0 only when every check ran and none failed. Info results do not fail the run.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import http from "node:http";
import { pathToFileURL } from "node:url";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function target(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !loopback.has(url.hostname) || url.username || url.password)
    throw new Error("Only a disposable loopback http target may be assessed: " + url.host);
  return url;
}

// node:http keeps the request path and Host header exactly as written.
function send(base, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: base.hostname.replace(/^\[|\]$/g, ""), port: base.port || 80, path, method,
      headers: { Host: base.host, ...headers, ...(body === undefined ? {} : { "Content-Length": Buffer.byteLength(body) }) }
    }, (response) => {
      const parts = [];
      response.on("data", (part) => parts.push(part));
      response.on("end", () => resolve({
        status: response.statusCode, headers: response.headers, body: Buffer.concat(parts).toString("utf8")
      }));
    });
    // A server may answer and close before an oversized body has been written.
    let answered = false;
    request.on("response", () => { answered = true; });
    request.on("error", (error) => { if (!answered) reject(error); });
    request.setTimeout(30_000, () => request.destroy(new Error("request timed out: " + method + " " + path)));
    request.end(body);
  });
}

function session(base) {
  const cookies = new Map();
  const set = [];
  async function call(path, options = {}) {
    const headers = { Origin: base.origin, ...options.headers };
    if (cookies.size) headers.Cookie = [...cookies].map(([name, value]) => name + "=" + value).join("; ");
    const response = await send(base, path, { ...options, headers });
    for (const line of response.headers["set-cookie"] ?? []) {
      set.push(line);
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }
  async function post(path, payload, headers = {}) {
    const token = await call("/api/v1/auth/csrf");
    return call(path, {
      method: "POST", body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json", "X-HarborOps-CSRF": JSON.parse(token.body).token, ...headers }
    });
  }
  return { call, post, cookies, set };
}

const internals = /(Npgsql|PostgresException|System\.[A-Z]\w+Exception|StackTrace|\n\s+at |\$argon2)/;

export async function assess({ web, api, email, password }) {
  const results = [];
  const record = (id, title, result, detail = "") => results.push({ id, title, result, detail });
  async function check(id, title, work) {
    try {
      const problem = await work();
      record(id, title, problem ? "fail" : "pass", problem || "");
    } catch (error) {
      record(id, title, "fail", "could not be checked: " + error.message);
    }
  }
  const bases = [["web", web], ["api", api]];

  await check("H01", "web pages carry the security headers", async () => {
    const page = await send(web, "/");
    const problems = [];
    const csp = page.headers["content-security-policy"] ?? "";
    for (const part of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "script-src 'self'"])
      if (!csp.includes(part)) problems.push("CSP lacks " + part);
    if (/unsafe-inline|unsafe-eval/.test(csp)) problems.push("CSP allows unsafe script or style");
    if (page.headers["x-frame-options"] !== "DENY") problems.push("X-Frame-Options");
    if (page.headers["x-content-type-options"] !== "nosniff") problems.push("X-Content-Type-Options");
    if (!page.headers["referrer-policy"]) problems.push("Referrer-Policy");
    if (!page.headers["permissions-policy"]) problems.push("Permissions-Policy");
    return problems.join("; ");
  });
  await check("H02", "API responses are not cacheable", async () => {
    const problems = [];
    for (const [name, base] of bases)
      for (const path of ["/api/v1/auth/csrf", "/api/v1/auth/session", "/api/v1/unknown"]) {
        const response = await send(base, path);
        if (!/no-store/.test(response.headers["cache-control"] ?? "")) problems.push(name + " " + path);
      }
    return problems.join("; ");
  });
  for (const [name, base] of bases) {
    const banner = (await send(base, "/").catch(() => ({ headers: {} }))).headers.server ?? "";
    record("H03-" + name, "server banner discloses no version", /\d/.test(banner) ? "info" : "pass", banner);
  }
  await check("H04", "an unexpected Host header is refused by the web server", async () => {
    const response = await send(web, "/", { headers: { Host: "attacker.example" } });
    return response.status === 421 ? "" : "status " + response.status;
  });
  await check("H05", "TRACE does not reflect the request", async () => {
    const problems = [];
    for (const [name, base] of bases)
      for (const path of ["/", "/api/v1/auth/session"]) {
        const response = await send(base, path, { method: "TRACE", headers: { "X-Probe": "reflect-me" } });
        if (response.status < 400 || response.body.includes("reflect-me")) problems.push(name + path + " " + response.status);
      }
    return problems.join("; ");
  });
  await check("H06", "path traversal does not leave the web root", async () => {
    const problems = [];
    for (const path of ["/..%2f..%2f..%2f..%2fetc%2fpasswd", "/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
      "/assets/../../../../etc/passwd", "/assets/..%5c..%5cetc%5cpasswd", "//etc/passwd", "/%00/etc/passwd"]) {
      const response = await send(web, path);
      if (response.body.includes("root:x:")) problems.push(path);
    }
    return problems.join("; ");
  });
  await check("H07", "configuration, repository and schema files are not served", async () => {
    const problems = [];
    for (const [name, base] of bases)
      for (const path of ["/.env", "/.git/config", "/appsettings.json", "/nginx.conf", "/swagger/index.html",
        "/openapi/v1.json", "/metrics"]) {
        const response = await send(base, path);
        // The web server answers unknown paths with the application shell.
        const shell = response.status === 200 && response.body.includes('id="root"');
        if (response.status !== 404 && !shell) problems.push(name + path + " " + response.status);
      }
    return problems.join("; ");
  });
  await check("H08", "no other origin is granted credentialed access", async () => {
    const problems = [];
    for (const [name, base] of bases)
      for (const method of ["GET", "OPTIONS"]) {
        const response = await send(base, "/api/v1/auth/session", {
          method, headers: { Origin: "https://attacker.example", "Access-Control-Request-Method": "GET" }
        });
        const allowed = response.headers["access-control-allow-origin"];
        if (allowed === "*" || allowed === "https://attacker.example" ||
            response.headers["access-control-allow-credentials"] === "true") problems.push(name + " " + method);
      }
    return problems.join("; ");
  });
  await check("H09", "anonymous requests to protected routes are refused without detail", async () => {
    const problems = [];
    const id = randomUUID();
    for (const [name, base] of bases)
      for (const path of ["/api/v1/me/organizations", `/api/v1/organizations/${id}`,
        `/api/v1/organizations/${id}/shipments/search`, `/api/v1/organizations/${id}/exports/shipments`,
        `/api/v1/organizations/${id}/audit-events`]) {
        const response = await send(base, path);
        if (response.status !== 401 || internals.test(response.body)) problems.push(name + " " + path + " " + response.status);
      }
    return problems.join("; ");
  });
  await check("H10", "sign-in requires an antiforgery token and the same origin", async () => {
    const problems = [];
    const payload = JSON.stringify({ email: "probe@example.test", password: "not-a-password" });
    const bare = await send(web, "/api/v1/auth/login",
      { method: "POST", headers: { "Content-Type": "application/json", Origin: web.origin }, body: payload });
    if (bare.status !== 403) problems.push("without token " + bare.status);
    const client = session(web);
    const foreign = await client.post("/api/v1/auth/login", JSON.parse(payload), { Origin: "https://attacker.example" });
    if (foreign.status !== 403) problems.push("foreign origin " + foreign.status);
    return problems.join("; ");
  });
  await check("H11", "malformed sign-in bodies are refused without internals", async () => {
    const problems = [];
    const client = session(web);
    const token = JSON.parse((await client.call("/api/v1/auth/csrf")).body).token;
    for (const [type, body] of [["application/json", "{"], ["application/json", "[[[[[["], ["text/plain", "x"],
      ["application/json", '{"email":{"$ne":null}}']]) {
      const response = await client.call("/api/v1/auth/login",
        { method: "POST", headers: { "Content-Type": type, "X-HarborOps-CSRF": token }, body });
      if (response.status < 400 || response.status >= 500 || internals.test(response.body))
        problems.push(type + " " + body + " -> " + response.status);
    }
    return problems.join("; ");
  });
  await check("H12", "bodies above one mebibyte are refused by proxy and API", async () => {
    const problems = [];
    const body = JSON.stringify({ email: "", password: "a".repeat(1024 * 1024) });
    for (const [name, base] of bases) {
      const response = await send(base, "/api/v1/auth/login",
        { method: "POST", headers: { "Content-Type": "application/json", Origin: base.origin }, body });
      if (response.status !== 413) problems.push(name + " " + response.status);
    }
    return problems.join("; ");
  });
  await check("H13", "source intake refuses a missing or forged credential", async () => {
    const problems = [];
    for (const authorization of [undefined, "Bearer forged", "Basic Zm9yZ2VkOmZvcmdlZA=="]) {
      const headers = { "Content-Type": "application/json", ...(authorization ? { Authorization: authorization } : {}) };
      const response = await send(web, "/integrations/v1/tracking-events", { method: "POST", headers, body: "{}" });
      if (response.status !== 401 || internals.test(response.body)) problems.push(String(authorization) + " " + response.status);
    }
    return problems.join("; ");
  });
  await check("H14", "health endpoints report a status only", async () => {
    const problems = [];
    for (const path of ["/health/live", "/health/ready"]) {
      const response = await send(api, path);
      if (Object.keys(JSON.parse(response.body)).join() !== "status") problems.push(path + " " + response.body);
    }
    return problems.join("; ");
  });

  const signedIn = ["H15", "H16", "H17", "H18"];
  if (!email || !password) {
    for (const id of signedIn) record(id, "signed-in check", "skipped", "no disposable account was supplied");
  } else {
    const client = session(web);
    const login = await client.post("/api/v1/auth/login", { email, password });
    if (login.status !== 200) {
      for (const id of signedIn) record(id, "signed-in check", "fail", "sign-in status " + login.status);
    } else {
      await check("H15", "cookies are HttpOnly and SameSite=Strict", async () => {
        const names = new Set();
        const problems = [];
        for (const line of client.set) {
          names.add(line.split("=")[0]);
          if (!/;\s*httponly/i.test(line) || !/;\s*samesite=strict/i.test(line)) problems.push(line.split("=")[0]);
        }
        for (const name of ["HarborOps.Session", "HarborOps.Antiforgery"])
          if (!names.has(name)) problems.push("missing " + name);
        return problems.join("; ");
      });
      await check("H16", "password reconfirmation is limited", async () => {
        const statuses = [];
        for (let guess = 0; guess < 6; guess++)
          statuses.push((await client.post("/api/v1/auth/account/disable-self", { password: "wrong-" + guess })).status);
        return statuses.join() === "403,403,403,403,403,429" ? "" : "statuses " + statuses.join();
      });
      await check("H17", "signed-in requests are limited per user", async () => {
        let served = 0;
        while (served <= 300) {
          const response = await client.call("/api/v1/me/organizations");
          if (response.status === 429) return "";
          if (response.status !== 200) return "status " + response.status;
          served++;
        }
        return "no 429 after " + served + " requests";
      });
      await check("H18", "sign-out revokes the session even when the quota is spent", async () => {
        const stolen = client.cookies.get("HarborOps.Session");
        const logout = await client.post("/api/v1/auth/logout", {});
        if (logout.status !== 204) return "logout status " + logout.status;
        const replay = await send(web, "/api/v1/auth/session", { headers: { Cookie: "HarborOps.Session=" + stolen } });
        return replay.status === 401 ? "" : "replayed cookie answered " + replay.status;
      });
    }
  }

  // Last: it spends the sign-in quota of this source address.
  await check("H19", "repeated sign-in failures are throttled", async () => {
    const client = session(web);
    const victim = "probe-" + randomUUID() + "@example.test";
    for (let attempt = 1; attempt <= 11; attempt++) {
      const response = await client.post("/api/v1/auth/login", { email: victim, password: "wrong-password" });
      if (response.status === 429) return "";
      if (response.status !== 401) return "attempt " + attempt + " status " + response.status;
    }
    return "eleven failures were all answered 401";
  });
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await assess({
    web: target(process.env.HARBOROPS_ASSESS_WEB ?? ""),
    api: target(process.env.HARBOROPS_ASSESS_API ?? ""),
    email: process.env.HARBOROPS_ASSESS_EMAIL,
    password: process.env.HARBOROPS_ASSESS_PASSWORD
  });
  const count = (kind) => results.filter((entry) => entry.result === kind).length;
  const summary = { pass: count("pass"), fail: count("fail"), skipped: count("skipped"), info: count("info") };
  for (const entry of results) console.log(entry.result.padEnd(7), entry.id, entry.title, entry.detail);
  console.log(JSON.stringify(summary));
  if (process.argv[2])
    writeFileSync(process.argv[2], JSON.stringify({ assessedAtUtc: new Date().toISOString(), summary, results }, null, 2));
  process.exit(summary.fail || summary.skipped ? 1 : 0);
}
