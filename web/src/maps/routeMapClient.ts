import { getJson } from "../auth/organizationClient";
import type { Position } from "./geometry.mjs";

export type MapPort = {
  id: string; referenceCode: string; name: string; countryCode: string; unLocode: string | null;
  status: "Active" | "Archived"; sourceKind: "UserProvided" | "Synthetic"; position: Position | null;
};
export type MapVoyage = {
  id: string; referenceCode: string; voyageStatus: string; originPortId: string; destinationPortId: string;
  plannedDepartureAtUtc: string | null; plannedArrivalAtUtc: string | null; sourceKind: string;
};
export type MapShipment = {
  id: string; referenceCode: string; displayName: string | null; workflowStatus: string;
  originPortId: string; destinationPortId: string;
  plannedDepartureAtUtc: string | null; plannedArrivalAtUtc: string | null; sourceKind: string;
};
export type RouteMapData = {
  routeKind: "PlannedSchematic"; simulated: boolean;
  ports: MapPort[]; voyages: MapVoyage[]; shipments: MapShipment[];
  truncated: { ports: boolean; voyages: boolean; shipments: boolean };
};

export function loadRouteMap(organizationId: string): Promise<RouteMapData> {
  return getJson<RouteMapData>(
    "/api/v1/organizations/" + encodeURIComponent(organizationId) + "/route-map");
}
