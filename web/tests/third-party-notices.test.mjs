import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const text = path => readFileSync(path, "utf8").replaceAll("\r\n", "\n").trim();
const check = directory => spawnSync(process.execPath, [resolve(web, "scripts/check-notices.mjs"), directory],
  { encoding: "utf8" });

test("the published notices carry the ISC text of every redistributed map package", () => {
  const notices = text(resolve(web, "public/third-party-notices.txt"));
  for (const name of ["world-atlas", "topojson-client"])
    assert.ok(notices.includes(text(resolve(web, "node_modules", name, "LICENSE"))), name);
});

test("the production build refuses a bundle without the notices", () => {
  const manifest = JSON.parse(readFileSync(resolve(web, "package.json"), "utf8"));
  assert.match(manifest.scripts.build, /vite build && node scripts\/check-notices\.mjs$/);
  const output = mkdtempSync(join(tmpdir(), "notices-"));
  try {
    mkdirSync(join(output, "assets"));
    assert.equal(check(output).status, 1, "no notices file");
    writeFileSync(join(output, "third-party-notices.txt"), "world-atlas and topojson-client\n");
    assert.equal(check(output).status, 1, "names without licence text");
    writeFileSync(join(output, "third-party-notices.txt"),
      readFileSync(resolve(web, "public/third-party-notices.txt")));
    assert.equal(check(output).status, 0);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
