// Runs the resource sampler in its own process, so neither the load generator nor a blocking step of the
// runner can delay it. Appends to the given file until standard input closes, then reports its state.
import fs from "node:fs";
import { startSampler } from "./stack.mjs";

const sampler = startSampler(record => fs.appendFileSync(process.argv[2], JSON.stringify(record) + "\n"));
process.stdin.resume();
process.stdin.on("end", async () => {
  await sampler.stop();
  console.log(JSON.stringify({ foreign: [...sampler.state.foreign], failures: sampler.state.failures }));
});
