// Fails when the built bundle does not carry the licence notices of the packages it redistributes.
// Runs at the end of the production build, so the container image cannot be built without them.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(web, process.argv[2] ?? "dist");
const text = path => readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim();

let notices;
try {
  notices = text(resolve(output, "third-party-notices.txt"));
} catch {
  console.error("third-party-notices.txt is missing from " + output);
  process.exit(1);
}
const missing = ["world-atlas", "topojson-client"].filter(name =>
  !notices.includes(text(resolve(web, "node_modules", name, "LICENSE"))));
if (missing.length) {
  console.error("licence text missing from third-party-notices.txt: " + missing.join(", "));
  process.exit(1);
}
console.log("third-party notices present in " + output);
