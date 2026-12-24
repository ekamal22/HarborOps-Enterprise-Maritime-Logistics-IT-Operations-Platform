import assert from "node:assert/strict";
import test from "node:test";
import { mergeHistory } from "../src/incidents/historyMerge.mjs";

const entry = sequence => ({ id: "e" + sequence, sequence });
const order = merged => merged.map(e => e.sequence);

test("older incident history keeps newer entries after older ones and never repeats", () => {
  const shown = [entry(3), entry(4)];
  // the older page, plus a list without a cursor that returned newest entries including a new one
  const merged = mergeHistory([entry(1), entry(2), entry(4), entry(5)], shown, e => e.sequence);
  assert.deepEqual(order(merged), [1, 2, 3, 4, 5]);
});
