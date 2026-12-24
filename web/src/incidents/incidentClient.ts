import { getJson, mutate } from "../auth/organizationClient";

export type IncidentState = "New" | "Triage" | "Investigating" | "Mitigated" |
  "Monitoring" | "Resolved" | "Closed";
export type Severity = "SEV-1" | "SEV-2" | "SEV-3" | "SEV-4";
export type Incident = {
  id: string; title: string; serviceCode: string; severity: Severity;
  state: IncidentState; impactCode: string; version: number;
  updatedAtUtc: string; assignedTo: string | null; rootCauseCode: string | null;
};
export type IncidentEvent = {
  id: string; sequence: number; kind: string; fromState: string | null;
  toState: string | null; reasonCode: string; actorUserId: string;
  occurredAtUtc: string; relatedId: string | null;
  priorValue: string | null; newValue: string | null;
};
export type IncidentNote = { id: string; body: string; actorUserId: string; occurredAtUtc: string };
export type IncidentAction = { id: string; title: string; state: string; ownerUserId: string; version: number };
export type IncidentEvidence = { id: string; kind: string; observationCode: string;
  sourceStatus: string; observedAtUtc: string; capturedAtUtc: string; correlationDigest: string | null };
export type IncidentHistory = { incident: Incident; events: IncidentEvent[];
  notes: IncidentNote[]; actions: IncidentAction[]; evidence: IncidentEvidence[];
  nextEventBefore: number | null; nextNoteBefore: string | null; nextEvidenceBefore: string | null };
export type HistoryCursor = { beforeSeq?: number | null; notesBefore?: string | null; evidenceBefore?: string | null };
export type IncidentPrefill = {
  serviceCode: string; observationCode: string; status: string; observedAtUtc: string;
  statusIsCurrent: boolean; suggestedTitle: string; prefillToken: string; expiresAtUtc: string;
};
export type ReadGrant = { userId: string; status: string; expiresAtUtc: string; version: number; effective: boolean };

const base = (organizationId: string) =>
  "/api/v1/organizations/" + encodeURIComponent(organizationId) + "/incidents";
// Every mutation carries a caller-chosen operation key. The workspace keeps the same key for
// a retry of the same logical command so the server can recognise it after an ambiguous failure.
const header = (key: string) => ({ "X-HarborOps-Operation-Id": key });

export async function listIncidents(org: string, cursor?: string): Promise<{ incidents: Incident[]; nextCursor: string | null }> {
  return getJson<{ incidents: Incident[]; nextCursor: string | null }>(base(org) +
    "?limit=25" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
}
export async function getIncident(org: string, id: string, full = true,
  older: HistoryCursor = {}): Promise<IncidentHistory | Incident> {
  const query = Object.entries(older).filter(([, value]) => value)
    .map(([key, value]) => key + "=" + encodeURIComponent(String(value))).join("&");
  return full ? getJson<IncidentHistory>(base(org) + "/" + encodeURIComponent(id) + "/history" +
      (query ? "?" + query : "")) :
    getJson<Incident>(base(org) + "/" + encodeURIComponent(id) + "/summary");
}
export async function getPrefill(org: string): Promise<IncidentPrefill> {
  return getJson<IncidentPrefill>(base(org) + "/m17-prefill?service=database");
}
export async function createIncident(org: string, data: {
  title: string; serviceCode: string; severity: Severity; impactCode: string;
  detectedAtUtc: string; prefillToken?: string;
}, operationKey: string): Promise<Incident> {
  return (await mutate<Incident>("POST", base(org), data, header(operationKey)))!;
}
export async function updateIncident(org: string, id: string, name: string,
  body: object, operationKey: string): Promise<Incident> {
  return (await mutate<Incident>("POST", base(org) + "/" + encodeURIComponent(id) +
    "/" + name, body, header(operationKey)))!;
}
export async function patchIncident(org: string, id: string, command: "impact" | "severity",
  body: object, operationKey: string): Promise<Incident> {
  return (await mutate<Incident>("PATCH", base(org) + "/" + encodeURIComponent(id) +
    "/" + command, body, header(operationKey)))!;
}
export async function assignIncident(org: string, id: string,
  body: { expectedVersion: number; assignedTo: string; reasonCode: string },
  operationKey: string): Promise<Incident> {
  return (await mutate<Incident>("PATCH", base(org) + "/" + encodeURIComponent(id) +
    "/assignment", body, header(operationKey)))!;
}
export async function addAction(org: string, id: string,
  body: { expectedVersion: number; title: string; ownerUserId: string },
  operationKey: string): Promise<Incident> {
  return (await mutate<Incident>("POST", base(org) + "/" + encodeURIComponent(id) +
    "/actions", body, header(operationKey)))!;
}
export async function updateAction(org: string, id: string, action: IncidentAction,
  state: string, expectedVersion: number, operationKey: string): Promise<Incident> {
  return (await mutate<Incident>("PATCH", base(org) + "/" + encodeURIComponent(id) +
    "/actions/" + encodeURIComponent(action.id), {
      expectedVersion, actionId: action.id, expectedActionVersion: action.version,
      toState: state, reasonCode: "action_progress"
    }, header(operationKey)))!;
}
export async function listReadGrants(org: string): Promise<ReadGrant[]> {
  return (await getJson<{ grants: ReadGrant[] }>(base(org) + "/read-grants")).grants;
}
export async function grantIncidentRead(org: string, recipientId: string): Promise<void> {
  const expiresAtUtc = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  await mutate("PUT", base(org) + "/read-grants/" + encodeURIComponent(recipientId), { expiresAtUtc });
}
export async function revokeIncidentRead(org: string, recipientId: string, expectedVersion: number): Promise<void> {
  await mutate("DELETE", base(org) + "/read-grants/" + encodeURIComponent(recipientId), { expectedVersion });
}
