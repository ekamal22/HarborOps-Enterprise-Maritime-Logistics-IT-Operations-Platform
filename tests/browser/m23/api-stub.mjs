// A small in-memory stand-in for the HarborOps API. The shapes follow the published contracts; the
// real API is covered by its own suites. Tests override single routes to produce a state on demand.
export const ORG = "10000000-0000-4000-8000-000000000001";
export const USER = "20000000-0000-4000-8000-000000000001";
const at = "2026-12-20T08:00:00Z";
const id = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const SHIPMENT = id(3, 1), INCIDENT = id(4, 1), OTHER_INCIDENT = id(4, 2), EXCEPTION = id(5, 1);
// The longest values the contracts accept, without a space to break at.
export const LONG = "Kuzey".repeat(30);
const base = `/api/v1/organizations/${ORG}`;

const ports = [1, 2].map(n => ({ id: id(6, n), organizationId: ORG, referenceCode: n === 1 ? "PORT-IST" : "PORT-RTM",
  name: n === 1 ? "Istanbul " + LONG : "Rotterdam", status: "Active", sourceKind: "Synthetic", version: 1, createdAtUtc: at,
  updatedAtUtc: at, countryCode: n === 1 ? "TR" : "NL", unLocode: null, latitude: n === 1 ? 41 : 51.9, longitude: n === 1 ? 29 : 4.1 }));
const vessel = { id: id(7, 1), organizationId: ORG, referenceCode: "VES-1", name: "Synthetic Vessel", status: "Active",
  sourceKind: "Synthetic", version: 1, createdAtUtc: at, updatedAtUtc: at, imoNumber: null, mmsi: null, flagCountryCode: "TR" };
const voyage = { id: id(8, 1), organizationId: ORG, referenceCode: "VOY-1", recordStatus: "Active", sourceKind: "Synthetic", version: 1,
  createdAtUtc: at, updatedAtUtc: at, vesselId: vessel.id, originPortId: ports[0].id, destinationPortId: ports[1].id,
  plannedDepartureAtUtc: at, plannedArrivalAtUtc: "2026-12-28T08:00:00Z", actualDepartureAtUtc: null, actualArrivalAtUtc: null, voyageStatus: "Planned" };
const container = { id: id(9, 1), organizationId: ORG, referenceCode: "CNT-1", recordStatus: "Active", sourceKind: "Synthetic", version: 1,
  createdAtUtc: at, updatedAtUtc: at, identifierKind: "Synthetic", containerIdentifier: "SYNTHETIC-1", equipmentType: "42G1", displayName: LONG };
const shipment = { id: SHIPMENT, organizationId: ORG, referenceCode: "SHP-" + "9".repeat(60), externalReference: null, displayName: LONG,
  originPortId: ports[0].id, destinationPortId: ports[1].id, plannedDepartureAtUtc: at, plannedArrivalAtUtc: "2026-12-28T08:00:00Z",
  workflowStatus: "Booked", recordStatus: "Active", version: 2, originPortLabel: "PORT-IST", destinationPortLabel: "PORT-RTM", createdAtUtc: at, updatedAtUtc: at };
const exception = { id: EXCEPTION, organizationId: ORG, shipmentId: SHIPMENT, ruleCode: "ArrivalScheduleOverdue", occurrence: 1, condition: "Active",
  state: "Open", severity: "Warning", confidence: "High", reasonCode: "arrival_overdue", sourceFingerprint: "f".repeat(64), referenceAtUtc: at,
  thresholdAtUtc: at, firstDetectedAtUtc: at, lastEvaluatedAtUtc: at, resolvedAtUtc: null, version: 1,
  evidence: { rulePolicyVersion: "m11-v1", trackingInputDigest: "a".repeat(64), trackingInputRevision: 1, correctionGeneration: 0 } };
const notification = { id: id("a", 1), shipmentId: SHIPMENT, exceptionId: EXCEPTION, eventType: "ExceptionOpened", ruleCode: "ArrivalScheduleOverdue",
  title: "Planned arrival overdue; physical arrival unconfirmed", eventLabel: "Exception opened", createdAtUtc: at, readAtUtc: null, acknowledgedAtUtc: null, state: "Unread", version: 1 };
const definition = (code, label, denominatorCode = null) => ({ code, label, sourceClass: "Operational", denominatorCode, description: "Active records other than Completed or Cancelled" });
export const incident = (key, n, title) => ({ id: key, title, serviceCode: "api", severity: n === 1 ? "SEV-1" : "SEV-4", state: "Monitoring",
  impactCode: n === 1 ? "partial_outage" : "none_reported", version: 5, updatedAtUtc: at, assignedTo: null, rootCauseCode: null });

export const ok = body => ({ status: 200, body });
export const fail = (status, code, message = "Untranslated server wording") => ({ status, body: { code, message } });

export async function installApi(page, { role = "Manager", locale = "en", signedIn = true, overrides = {} } = {}) {
  const incidents = [incident(INCIDENT, 1, "API latency " + LONG.slice(0, 100)), incident(OTHER_INCIDENT, 2, "Delayed notifications")];
  const history = Object.fromEntries(incidents.map(item => [item.id, { incident: item, events: [
    { id: id("b", 1), sequence: 1, kind: "Created", fromState: null, toState: "New", reasonCode: "incident_reported", actorUserId: USER,
      occurredAtUtc: at, relatedId: null, priorValue: null, newValue: null }],
  notes: [], actions: [], evidence: [], nextEventBefore: null, nextNoteBefore: null, nextEvidenceBefore: null }]));
  const api = { calls: [], unexpected: [], offline: false, overrides: { ...overrides }, signedIn };
  const page_ = (key, rows) => () => ok({ [key]: rows, nextAfter: null });
  const routes = {
    "GET /api/v1/system/baseline": () => ok({ service: "HarborOps", source: "synthetic", datasetVersion: "m0-synthetic-v1", seededAtUtc: at }),
    "GET /api/v1/auth/csrf": () => ok({ token: "stub" }),
    "GET /api/v1/auth/session": () => api.signedIn
      ? ok({ user: { id: USER, email: "user@example.test", displayName: "Synthetic User" }, session: { expiresAtUtc: "2027-01-01T00:00:00Z" } })
      : fail(401, "authentication_required", "Authentication required"),
    "GET /api/v1/me/organizations": () => ok({ organizations: [{ id: ORG, slug: "alpha", displayName: "Alpha " + LONG, role, membershipVersion: 1 }] }),
    "GET /api/v1/me/organization-context": () => ok({ selected: { id: ORG, slug: "alpha", displayName: "Alpha " + LONG, role, membershipVersion: 1 } }),
    ["GET " + base]: () => ok({ id: ORG, slug: "alpha", displayName: "Alpha " + LONG, status: "Active", version: 1 }),
    [`GET ${base}/memberships`]: () => ok({ memberships: [{ userId: USER, email: LONG + "@example.test", displayName: "Synthetic User", role, status: "Active", version: 1 }], nextAfter: null }),
    [`GET ${base}/ports`]: page_("ports", ports),
    [`GET ${base}/vessels`]: page_("vessels", [vessel]),
    [`GET ${base}/voyages`]: page_("voyages", [voyage]),
    [`GET ${base}/containers`]: page_("containers", [container]),
    [`GET ${base}/route-map`]: () => ok({ routeKind: "PlannedSchematic", simulated: true,
      ports: ports.map(p => ({ ...p, position: { latitude: p.latitude, longitude: p.longitude } })), voyages: [voyage], shipments: [shipment],
      truncated: { ports: false, voyages: false, shipments: false } }),
    [`GET ${base}/notifications`]: () => ok({ items: [notification], nextCursor: null, snapshotAtUtc: at }),
    [`GET ${base}/notifications/unread-count`]: () => ok({ unreadCount: 1, unreadCountCapped: false, asOfUtc: at }),
    [`GET ${base}/shipments/search`]: () => ok({ shipments: [shipment], nextCursor: null, asOfUtc: at }),
    [`GET ${base}/shipments/${SHIPMENT}`]: () => ok(shipment),
    [`GET ${base}/shipments/${SHIPMENT}/status-changes`]: () => ok({ changes: [{ id: id("c", 1), version: 2, fromStatus: "Draft", toStatus: "Booked", changedAtUtc: at }] }),
    [`GET ${base}/shipments/${SHIPMENT}/exceptions`]: () => ok({ items: [exception], nextCursor: null }),
    [`GET ${base}/exceptions/${EXCEPTION}`]: () => ok({ exception, history: [], historyTruncated: false, nextHistoryCursor: null }),
    [`GET ${base}/shipments/${SHIPMENT}/tracking-projection`]: () => ok({ observedTrackingState: "Unknown", lastOccurredAtUtc: null, materializationRevision: 1,
      materializationStale: false, eventCount: 0, snapshotToken: "snapshot", containerCount: 0, containerObservations: [], containerObservationsTruncated: false }),
    [`GET ${base}/shipments/${SHIPMENT}/events`]: () => ok({ items: [], nextCursor: null, eventCount: 0 }),
    [`GET ${base}/shipments/${SHIPMENT}/container-assignments`]: page_("assignments", []),
    [`GET ${base}/shipments/${SHIPMENT}/voyage-assignments`]: page_("assignments", []),
    [`GET ${base}/analytics/catalog`]: () => ok({ policyVersion: "m13-kpi-v1", definitions: [definition("K01", "Active shipments"),
      definition("K02", "Workflow distribution"), definition("K12", "Exception occurrence openings")] }),
    [`GET ${base}/analytics/overview`]: () => ok({ policyVersion: "m13-kpi-v1", reportId: id("d", 1), reportToken: "token", fromUtc: at, beforeUtc: at,
      evaluatedAtUtc: at, expiresAtUtc: at, memberCount: 1, bucket: "day", originPortId: null, destinationPortId: null, voyageId: null, sourceKind: null,
      counts: [{ metricCode: "K01", dimension: "", bucketStartUtc: null, count: 1 }, { metricCode: "K02", dimension: "Booked", bucketStartUtc: null, count: 1 }] }),
    [`GET ${base}/analytics/reports/${id("d", 1)}/members`]: () => ok({ items: [{ memberKey: "m1", shipmentId: SHIPMENT, exceptionId: null, referenceCode: shipment.referenceCode }], nextAfter: null, reportId: id("d", 1) }),
    [`GET ${base}/analytics/grants`]: () => ok({ grants: [] }),
    [`GET ${base}/incidents`]: () => ok({ incidents, nextCursor: null }),
    [`GET ${base}/incidents/read-grants`]: () => ok({ grants: [] })
  };
  for (const item of incidents) {
    routes[`GET ${base}/incidents/${item.id}/summary`] = () => ok(item);
    routes[`GET ${base}/incidents/${item.id}/history`] = () => ok(history[item.id]);
    routes[`POST ${base}/incidents/${item.id}/evidence`] = body => {
      item.version += 1;
      history[item.id].evidence.push({ id: id("e", item.version), kind: "Observation", observationCode: body.observationCode,
        sourceStatus: body.observedStatus ?? "unknown", observedAtUtc: at, capturedAtUtc: at, correlationDigest: null });
      return ok(item);
    };
  }
  await page.addInitScript(value => localStorage.setItem("harborops.language", value), locale);
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const name = request.method() + " " + url.pathname;
    if (api.offline) { await route.abort("internetdisconnected"); return; }
    let body = null;
    try { body = request.postDataJSON(); } catch { /* no JSON body */ }
    api.calls.push({ name, body });
    const handler = api.overrides[name] ?? routes[name];
    if (!handler) { api.unexpected.push(name); await route.fulfill({ status: 404, json: { code: "resource_not_found" } }); return; }
    const answer = await handler(body, url);
    await route.fulfill({ status: answer.status, json: answer.body, headers: { "X-Correlation-ID": "stub-reference-1" } });
  });
  return api;
}

export const routeName = (method, suffix) => `${method} ${base}${suffix}`;
