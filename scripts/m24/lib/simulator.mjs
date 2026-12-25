// Deterministic tracking event simulator (PRODUCT_SCOPE: "Versioned event ingestion from a simulator").
// It is a finite client of the ordinary ingestion interface, clearly labelled simulated. It has no loop,
// daemon or schedule and keeps far below the admission limits, so it never enables sustained transport
// processing: the accepted M9 operating condition stays in force and transport events stay parked.
import { createHash } from "node:crypto";

export const PROFILE = "tnt-2.2-harborops-v1";
export const MAX_EVENTS_PER_RUN = 12;
export const MAX_TRANSPORT_EVENTS_PER_RUN = 4;
export const MIN_INTERVAL_MS = 1_100; // under 60 requests per minute for one source

const iso = value => new Date(value).toISOString().replace(/\.\d{3}Z$/, "Z");

// Same scenario, seed and step always give the same source event id, so a second run is a replay.
export const simulatedId = (scenario, seed, step) =>
  `SIM-${scenario.toUpperCase()}-${step}-` + createHash("sha256").update(`${scenario}|${seed}|${step}`).digest("hex").slice(0, 16);

const STEPS = {
  // Equipment through the origin gate, a transshipment call and the destination gate.
  journey: [
    ["origin-gate-in", "Equipment", "GTIN", 0],
    ["origin-departure", "Transport", "DEPA", 60],
    ["transshipment-arrival", "Transport", "ARRI", 120],
    ["transshipment-departure", "Transport", "DEPA", 180],
    ["destination-gate-out", "Equipment", "GTOT", 240]
  ],
  // The later occurrence is delivered first.
  reversed: [
    ["gate-out", "Equipment", "GTOT", 120],
    ["gate-in", "Equipment", "GTIN", 0]
  ],
  "corrected-gate-in": [["gate-in-corrected", "Equipment", "GTIN", 180]],
  "single-gate-in": [["gate-in", "Equipment", "GTIN", 0]]
};
export const SCENARIOS = Object.keys(STEPS);

export function buildPlan({ scenario, seed, startUtc, equipment, transport }) {
  const steps = STEPS[scenario];
  if (!steps) throw new Error("Unknown simulation scenario");
  if (!seed || !/^[A-Za-z0-9-]{1,64}$/.test(seed)) throw new Error("A simulation seed is required");
  const start = Date.parse(startUtc);
  if (!Number.isFinite(start) || !startUtc.endsWith("Z")) throw new Error("An explicit UTC start is required");
  return steps.map(([step, eventFamily, eventCode, minutes]) => {
    const reference = eventFamily === "Equipment" ? equipment : transport;
    if (!reference) throw new Error(`${eventFamily} reference required for ${step}`);
    return {
      sourceEventId: simulatedId(scenario, seed, step), eventFamily, eventCode, classifier: "ACT",
      occurredAtUtc: iso(start + minutes * 60_000),
      ...(eventFamily === "Equipment" ? { equipmentReference: reference } : { transportReference: reference }),
      externalSchemaVersion: "2.2.0"
    };
  });
}

export function planProblems(baseUrl, events) {
  const problems = [];
  let host = "";
  try { host = new URL(baseUrl).hostname; } catch { /* reported below */ }
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) problems.push("simulated events may only be sent to a loopback address");
  if (!events.length || events.length > MAX_EVENTS_PER_RUN) problems.push(`a run is limited to ${MAX_EVENTS_PER_RUN} events`);
  if (events.filter(x => x.eventFamily === "Transport").length > MAX_TRANSPORT_EVENTS_PER_RUN)
    problems.push(`a run is limited to ${MAX_TRANSPORT_EVENTS_PER_RUN} transport events`);
  if (events.some(x => !x.sourceEventId.startsWith("SIM-"))) problems.push("every simulated event must carry the SIM- prefix");
  return problems;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function submit({ baseUrl, bearer, events, fetcher = fetch, wait = sleep }) {
  const problems = planProblems(baseUrl, events);
  if (problems.length) throw new Error("Simulation refused: " + problems.join("; "));
  const receipts = [];
  for (const [index, event] of events.entries()) {
    if (index) await wait(MIN_INTERVAL_MS);
    const response = await fetcher(baseUrl + "/integrations/v1/tracking-events", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + bearer, "Content-Type": "application/json; charset=utf-8",
        "X-HarborOps-Tracking-Profile": PROFILE
      },
      body: JSON.stringify(event)
    });
    const body = await response.json().catch(() => ({}));
    if (response.status !== 202)
      throw new Error(`Simulated event ${event.sourceEventId} was not accepted: HTTP ${response.status} ${body.code ?? ""}`);
    receipts.push({ sourceEventId: event.sourceEventId, eventFamily: event.eventFamily, eventCode: event.eventCode,
      occurredAtUtc: event.occurredAtUtc, receiptId: body.receiptId, duplicate: body.duplicate, status: body.status });
  }
  return receipts;
}
