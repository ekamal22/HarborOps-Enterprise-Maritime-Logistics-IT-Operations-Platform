import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {collect, render, target} from "./g13-scenario-disposition.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const result = collect();

test("all 24 scenarios are present and every named witness exists in the source", () => {
  assert.deepEqual(result.scenarios.map(item => item.id),
    Array.from({length: 24}, (_, index) => "G13-S" + String(index + 1).padStart(2, "0")));
  assert.deepEqual(result.missing, []);
});
test("the committed disposition matches the source and claims no result", () => {
  const text = fs.readFileSync(path.join(repo, target), "utf8").replaceAll("\r\n", "\n");
  assert.equal(text, render(result));
  const automated = result.scenarios.flatMap(item => item.assertions).filter(item => item.kind === "automated").length;
  assert.equal(text.split("| Pending combined campaign |").length - 1, automated);
});
