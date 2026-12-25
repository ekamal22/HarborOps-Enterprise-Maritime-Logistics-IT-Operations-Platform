import assert from "node:assert/strict";
import test from "node:test";
import { buildPlan, MAX_EVENTS_PER_RUN, MAX_TRANSPORT_EVENTS_PER_RUN, MIN_INTERVAL_MS, SCENARIOS, submit } from "../lib/simulator.mjs";

const input = { scenario: "journey", seed: "unit-1", startUtc: "2026-12-25T08:00:00Z", equipment: "SYN-BOX-UNIT1", transport: "SIM-VESSEL-1" };
const local = "http://localhost:5224";

test("the same seed gives the same events and another seed gives other ids", () => {
  assert.deepEqual(buildPlan(input), buildPlan(input));
  assert.notEqual(buildPlan(input)[0].sourceEventId, buildPlan({ ...input, seed: "unit-2" })[0].sourceEventId);
});
test("every scenario is labelled simulated, inside the admitted profile and inside the run limits", () => {
  for (const scenario of SCENARIOS) {
    const plan = buildPlan({ ...input, scenario });
    assert.ok(plan.length <= MAX_EVENTS_PER_RUN);
    assert.ok(plan.filter(x => x.eventFamily === "Transport").length <= MAX_TRANSPORT_EVENTS_PER_RUN);
    for (const event of plan) {
      assert.match(event.sourceEventId, /^SIM-[A-Za-z0-9._:-]{1,124}$/);
      assert.ok(event.eventFamily === "Equipment" ? ["GTIN", "GTOT"].includes(event.eventCode) : ["ARRI", "DEPA"].includes(event.eventCode));
      assert.equal(Boolean(event.equipmentReference) + Boolean(event.transportReference), 1);
    }
  }
});
test("the journey holds the departure and the transshipment call", () => {
  assert.deepEqual(buildPlan(input).map(x => x.eventCode), ["GTIN", "DEPA", "ARRI", "DEPA", "GTOT"]);
});
test("missing or invalid input is refused", () => {
  assert.throws(() => buildPlan({ ...input, scenario: "forever" }), /Unknown/);
  assert.throws(() => buildPlan({ ...input, seed: "" }), /seed/);
  assert.throws(() => buildPlan({ ...input, startUtc: "2026-12-25T08:00:00+03:00" }), /UTC/);
  assert.throws(() => buildPlan({ ...input, transport: undefined }), /Transport reference/);
});
const accept = async () => new Response(JSON.stringify({ receiptId: "r", duplicate: false, status: "Pending" }), { status: 202 });
test("events are paced below the source limit", async () => {
  const waits = [];
  const receipts = await submit({ baseUrl: local, bearer: "x", events: buildPlan(input), fetcher: accept, wait: async ms => waits.push(ms) });
  assert.equal(receipts.length, 5);
  assert.deepEqual(waits, Array(4).fill(MIN_INTERVAL_MS));
  assert.ok(60_000 / MIN_INTERVAL_MS < 60);
});
test("nothing is sent to a remote address, beyond the limits or without the simulated label", async () => {
  let sent = 0;
  const fetcher = async () => { sent += 1; return accept(); };
  const plan = buildPlan(input), wait = async () => {};
  const transport = plan.filter(x => x.eventFamily === "Transport");
  await assert.rejects(submit({ baseUrl: "https://example.com", bearer: "x", events: plan, fetcher, wait }), /loopback/);
  await assert.rejects(submit({ baseUrl: local, bearer: "x", events: [], fetcher, wait }), /limited/);
  await assert.rejects(submit({ baseUrl: local, bearer: "x", events: [...plan, ...plan, ...plan], fetcher, wait }), /limited to 12 events/);
  await assert.rejects(submit({ baseUrl: local, bearer: "x", events: [...transport, ...transport], fetcher, wait }), /4 transport events/);
  await assert.rejects(submit({ baseUrl: local, bearer: "x", events: [{ ...plan[0], sourceEventId: "REAL-1" }], fetcher, wait }), /SIM-/);
  assert.equal(sent, 0);
});
test("a rejected event stops the run", async () => {
  let sent = 0;
  const fetcher = async () => { sent += 1; return new Response(JSON.stringify({ code: "source_event_collision" }), { status: 409 }); };
  await assert.rejects(submit({ baseUrl: local, bearer: "x", events: buildPlan(input), fetcher, wait: async () => {} }), /HTTP 409 source_event_collision/);
  assert.equal(sent, 1);
});
