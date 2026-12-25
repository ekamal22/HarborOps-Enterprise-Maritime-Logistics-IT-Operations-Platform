#!/usr/bin/env node
// Command line entry to the simulator. Usage:
//   node scripts/m24/simulate-events.mjs --fixture FILE --source alphaSimulator --scenario journey \
//     --seed demo-1 --start 2026-12-25T08:00:00Z --equipment SYN-BOX-DEMO1 --transport SIM-VESSEL-1
// The fixture file is written by load-dataset.mjs and holds the disposable source credential.
import fs from "node:fs";
import { parseArgs } from "node:util";
import { buildPlan, submit } from "./lib/simulator.mjs";

const { values } = parseArgs({ options: Object.fromEntries(
  ["fixture", "source", "scenario", "seed", "start", "equipment", "transport"].map(k => [k, { type: "string" }])) });
const fixture = JSON.parse(fs.readFileSync(values.fixture, "utf8"));
const source = fixture.sources[values.source ?? "alphaSimulator"];
if (!source) throw new Error("Unknown simulated source");
const events = buildPlan({ scenario: values.scenario, seed: values.seed, startUtc: values.start ?? "",
  equipment: values.equipment, transport: values.transport });
console.log("SIMULATED EVENTS, not real vessel or equipment data");
console.log(JSON.stringify(await submit({ baseUrl: fixture.baseUrl, bearer: source.bearer, events }), null, 2));
