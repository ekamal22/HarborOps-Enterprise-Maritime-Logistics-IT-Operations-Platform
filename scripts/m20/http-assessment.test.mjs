// The assessment must be able to fail: run it against a deliberately careless server.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { assess, target } from "./http-assessment.mjs";

test("only loopback http targets are accepted", () => {
  for (const value of ["http://example.com", "https://localhost", "http://10.0.0.5:8080",
    "http://user:secret@localhost", "http://localhost.example.com"])
    assert.throws(() => target(value), value);
  assert.equal(target("http://127.0.0.1:8191").port, "8191");
});

test("a careless server fails the checks", async () => {
  const careless = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, {
        "Access-Control-Allow-Origin": request.headers.origin ?? "*",
        "Access-Control-Allow-Credentials": "true",
        "Set-Cookie": "HarborOps.Session=abc; Path=/",
        Server: "careless/1.0"
      });
      response.end(JSON.stringify({ status: "ok", database: "db.internal", token: "t",
        echo: request.headers["x-probe"], passwd: "root:x:0:0", trace: "Npgsql" }));
    });
  });
  await new Promise((resolve) => careless.listen(0, "127.0.0.1", resolve));
  const base = target("http://127.0.0.1:" + careless.address().port);
  try {
    const results = await assess({ web: base, api: base, email: "a@example.test", password: "x" });
    const outcome = Object.fromEntries(results.map((entry) => [entry.id, entry.result]));
    for (const id of ["H01", "H02", "H04", "H05", "H06", "H07", "H08", "H09", "H10", "H11", "H12",
      "H13", "H14", "H15", "H16", "H17", "H18", "H19"])
      assert.equal(outcome[id], "fail", id);
    assert.equal(outcome["H03-web"], "info");
  } finally {
    careless.close();
  }
});

test("signed-in checks without an account are skipped, never passed", async () => {
  const silent = http.createServer((request, response) => { request.resume(); response.writeHead(404); response.end(); });
  await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const base = target("http://127.0.0.1:" + silent.address().port);
  try {
    const results = await assess({ web: base, api: base });
    for (const id of ["H15", "H16", "H17", "H18"])
      assert.equal(results.find((entry) => entry.id === id).result, "skipped", id);
  } finally {
    silent.close();
  }
});
