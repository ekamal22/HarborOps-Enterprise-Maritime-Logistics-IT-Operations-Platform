export type Position = { latitude: number; longitude: number };
export type Point = { x: number; y: number };
export type Segment = [Point, Point];
export type View = { x: number; y: number; width: number };
export type Route<P, V, S> = {
  id: string; origin: P; destination: P; voyages: V[]; shipments: S[]; segments: Segment[] | null;
};
export const WORLD_WIDTH: number;
export const WORLD_HEIGHT: number;
export const MIN_VIEW_WIDTH: number;
export const WORLD_VIEW: Readonly<View>;
export function validPosition(position: Position | null | undefined): boolean;
export function project(position: Position | null | undefined): Point | null;
export function routeSegments(from: Point, to: Point): Segment[];
export function segmentsPath(segments: Segment[]): string;
export function groupRoutes<
  P extends { id: string; referenceCode: string; position: Position | null },
  V extends { originPortId: string; destinationPortId: string },
  S extends { originPortId: string; destinationPortId: string }
>(ports: P[], voyages: V[], shipments: S[]): Route<P, V, S>[];
export function clampView(view: View): View;
export function zoomView(view: View, factor: number, anchorX?: number, anchorY?: number): View;
export function panView(view: View, dx: number, dy: number): View;
export function fitView(points: Point[]): View;
export function viewBox(view: View): string;
export function ringsPath(geometry: { type: string; coordinates: unknown }): string;
export function parseCoordinatePair(latitudeText: string, longitudeText: string):
  { latitude: number; longitude: number } | { latitude: null; longitude: null } | null;
