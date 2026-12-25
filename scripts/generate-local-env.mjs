// Creates the local, untracked .env file from .env.example with fresh random secrets.
// Usage: node scripts/generate-local-env.mjs [--out <file>]
// It never prints a secret and never changes a file that already exists: PostgreSQL keeps the
// password of the first start, so replacing .env would lock the stack out of its own database.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const password = () => randomBytes(32).toString("base64url");
const key = () => randomBytes(32).toString("base64");
const SECRETS = {
  HARBOROPS_DB_PASSWORD: password,
  HARBOROPS_API_DB_PASSWORD: password,
  HARBOROPS_WORKER_DB_PASSWORD: password,
  HARBOROPS_M10_CORRECTION_PROOF_KEY: key,
  HARBOROPS_M12_EXPORT_PROOF_KEY: key
};

const args = process.argv.slice(2);
if (args.length !== 0 && !(args.length === 2 && args[0] === "--out" && args[1])) {
  console.error("Usage: node scripts/generate-local-env.mjs [--out <file>]");
  process.exit(2);
}
const target = args.length ? resolve(args[1]) : resolve(root, ".env");

if (existsSync(target)) {
  const present = readFileSync(target, "utf8");
  const missing = Object.keys(SECRETS).filter(name => !new RegExp(`^${name}=\\S`, "m").test(present));
  console.error(`${target} already exists and was not changed.`);
  if (missing.length) console.error("It has no value for: " + missing.join(", "));
  process.exit(1);
}

let text = readFileSync(resolve(root, ".env.example"), "utf8");
for (const [name, create] of Object.entries(SECRETS)) {
  const empty = new RegExp(`^${name}=[ \\t]*$`, "m");
  if (!empty.test(text)) {
    console.error(`.env.example has no empty ${name} entry; nothing was written.`);
    process.exit(1);
  }
  text = text.replace(empty, () => `${name}=${create()}`);
}
text = text.replace(/^(?:#.*\r?\n)+/, "# Local secrets created by scripts/generate-local-env.mjs. Do not commit or share this file.\n");
writeFileSync(target, text, { flag: "wx", mode: 0o600 });
console.log(`Created ${target} with new values for: ${Object.keys(SECRETS).join(", ")}`);
