// Serves a production build of the interface with the Content-Security-Policy of the shipped web
// server, so a style or script the deployed page would refuse is refused here too. It answers no API
// request: every API answer comes from the stub in the browser context.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.env.HARBOROPS_M23_DIST || path.join(here, "../../../web/dist"));
const nginx = fs.readFileSync(path.join(here, "../../../web/nginx.conf"), "utf8");
const policy = nginx.match(/Content-Security-Policy "([^"]+)"/)[1];
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("No production build at " + dist);
http.createServer((request, response) => {
  const name = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  const file = path.resolve(dist, "." + (name === "/" ? "/index.html" : name));
  if (!file.startsWith(dist) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    response.writeHead(404, { "Content-Type": "text/plain" }); response.end("not found"); return;
  }
  response.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream",
    "Content-Security-Policy": policy, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
  fs.createReadStream(file).pipe(response);
}).listen(Number(process.env.HARBOROPS_M23_PORT || 4323), "127.0.0.1");
