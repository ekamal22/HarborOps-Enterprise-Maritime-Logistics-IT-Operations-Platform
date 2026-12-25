import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runMutations } from "./m14-mutation-core.mjs";

const command = { name: "stub" };

function fixture(results) {
  const tree = mkdtempSync(join(tmpdir(), "mutation-core-"));
  writeFileSync(join(tree, "code.txt"), "guard on\n");
  const written = [], tested = [];
  return {
    tree, written, tested,
    options: {
      tree, mutations: [["guard-off", "code.txt", "guard on", "guard off", command]],
      build: (_, path) => ({ status: path && results.buildFails ? 1 : 0, output: "" }),
      test: () => {
        const text = readFileSync(join(tree, "code.txt"), "utf8");
        tested.push(text.trim());
        return { output: "", ...(text.includes("off") ? results.mutated : results.clean) };
      },
      write: name => written.push(name)
    },
    done: () => rmSync(tree, { recursive: true, force: true })
  };
}

const green = { status: 0, passed: 3, failed: 0 };
const red = { status: 1, passed: 2, failed: 1 };

test("a copy that fails or runs no test unchanged stops the run before any mutation", () => {
  for (const clean of [red, { status: 1, passed: 0, failed: 0 }, { status: 0, passed: 0, failed: 0 }]) {
    const value = fixture({ clean, mutated: red });
    try {
      assert.throws(() => runMutations(value.options), /does not pass the stub tests; no mutation was run/);
      assert.deepEqual(value.tested, ["guard on"]);
      assert.deepEqual(value.written, ["mutation-green-baseline-stub.log"]);
    } finally { value.done(); }
  }
});

test("a kill needs a build and failing tests, and the copy is restored", () => {
  for (const [results, killed] of [[{ clean: green, mutated: red }, true], [{ clean: green, mutated: green }, false],
    [{ clean: green, mutated: red, buildFails: true }, false]]) {
    const value = fixture(results);
    try {
      assert.equal(runMutations(value.options)[0].killed, killed);
      assert.equal(readFileSync(join(value.tree, "code.txt"), "utf8"), "guard on\n");
    } finally { value.done(); }
  }
});
