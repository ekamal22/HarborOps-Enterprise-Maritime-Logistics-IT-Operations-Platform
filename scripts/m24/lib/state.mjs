// Normalised product state, read only through the public API and keyed by business codes. Server generated
// identifiers and clock readings are left out, so two loads of the same dataset give the same state hash.
import { kpiWindow, minutesFrom, sha256 } from "./dataset.mjs";

const KPI_CODES = ["D01", "K01", "K03", "K04", "D05", "K05", "K06", "K07", "K08", "K09", "K10", "K11", "D13", "K13", "K14"];

export function kpiValues(counts) {
  const total = (code, dimension) => counts.filter(x => x.metricCode === code && (x.dimension ?? "") === dimension)
    .reduce((sum, x) => sum + x.count, 0);
  const values = Object.fromEntries(KPI_CODES.map(code => [code, total(code, "")]));
  for (const status of ["Draft", "Booked", "InTransit", "Arrived", "Completed", "Cancelled"])
    values["K02:" + status] = total("K02", status);
  for (const rule of ["ArrivalScheduleOverdue", "RecordedArrivalLate"]) values["K12:" + rule] = total("K12", rule);
  return values;
}

export async function readKpis(client, organizationId, window) {
  const report = await client.request("GET", `/api/v1/organizations/${organizationId}/analytics/overview` +
    `?fromUtc=${window.fromUtc}&beforeUtc=${window.beforeUtc}&bucket=day`);
  return kpiValues(report.counts);
}

// The client must be signed in as a Manager with the organization selected.
export async function readState(client, organizationId, anchor, trackedReferences) {
  const api = "/api/v1/organizations/" + organizationId;
  const shipments = {}, tracking = {}, queue = {};
  for (const row of await client.all(api + "/shipments?recordStatus=All", "shipments")) {
    const exceptions = (await client.request("GET", `${api}/shipments/${row.id}/exceptions`)).items
      .map(x => `${x.ruleCode}:${x.condition}:${x.state}`).sort();
    shipments[row.referenceCode] = { workflowStatus: row.workflowStatus, recordStatus: row.recordStatus, exceptions };
    if (!trackedReferences.includes(row.referenceCode)) continue;
    const projection = await client.request("GET", `${api}/shipments/${row.id}/tracking-projection`);
    const events = await client.request("GET", `${api}/shipments/${row.id}/events`);
    tracking[row.referenceCode] = {
      observedTrackingState: projection.observedTrackingState, correctionGeneration: projection.correctionGeneration,
      timeline: events.items.map(x => ({ id: x.sourceEventId, code: x.eventCode,
        occurredMinutes: minutesFrom(anchor, x.occurredAtUtc), superseded: x.superseded }))
    };
  }
  for (const item of await client.all(api + "/tracking-work", "items")) queue[item.state] = (queue[item.state] ?? 0) + 1;
  return { shipments, tracking, queue, kpis: await readKpis(client, organizationId, kpiWindow(anchor)) };
}

export function stateDifferences(actual, expected, path = "") {
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    return [...new Set([...Object.keys(actual), ...Object.keys(expected)])].sort()
      .flatMap(key => stateDifferences(actual[key], expected[key], path + "/" + key));
  }
  return Object.is(actual, expected) ? [] : [`${path}: expected ${JSON.stringify(expected)}, found ${JSON.stringify(actual)}`];
}

export const stateHash = state => sha256(state);
