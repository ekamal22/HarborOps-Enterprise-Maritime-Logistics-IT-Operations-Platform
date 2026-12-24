// Pure geometry for the schematic route map. The projection is equirectangular: one unit is one
// degree, x grows eastward from 180W and y grows southward from 90N. Nothing here derives a
// position, a course or a time: only recorded port coordinates are projected.

export const WORLD_WIDTH = 360;
export const WORLD_HEIGHT = 180;
export const MIN_VIEW_WIDTH = 4;

export function validPosition(position) {
  return Boolean(position) &&
    typeof position.latitude === "number" && Number.isFinite(position.latitude) &&
    typeof position.longitude === "number" && Number.isFinite(position.longitude) &&
    Math.abs(position.latitude) <= 90 && Math.abs(position.longitude) <= 180;
}

export function project(position) {
  if (!validPosition(position)) return null;
  // Six decimals is the recorded precision; rounding removes binary floating point noise.
  const round = value => Math.round(value * 1e6) / 1e6;
  return { x: round(position.longitude + 180), y: round(90 - position.latitude) };
}

// A schematic straight connector. When the shorter way crosses the antimeridian the line is
// split in two so that it does not run across the whole map.
export function routeSegments(from, to) {
  const dx = to.x - from.x;
  if (Math.abs(dx) <= WORLD_WIDTH / 2) return [[from, to]];
  const eastward = dx < 0;
  const unwrapped = eastward ? to.x + WORLD_WIDTH : to.x - WORLD_WIDTH;
  const exit = eastward ? WORLD_WIDTH : 0;
  const entry = eastward ? 0 : WORLD_WIDTH;
  const span = unwrapped - from.x;
  const ratio = span === 0 ? 0 : (exit - from.x) / span;
  const y = from.y + (to.y - from.y) * ratio;
  return [[from, { x: exit, y }], [{ x: entry, y }, to]];
}

export function segmentsPath(segments) {
  return segments.map(([a, b]) => "M" + a.x + " " + a.y + "L" + b.x + " " + b.y).join("");
}

// Voyages and shipments are grouped by their recorded origin and destination. A route is
// drawable only when both ports have recorded coordinates.
export function groupRoutes(ports, voyages, shipments) {
  const byId = new Map(ports.map(port => [port.id, port]));
  const routes = new Map();
  const route = item => {
    const id = item.originPortId + ">" + item.destinationPortId;
    let value = routes.get(id);
    if (!value) {
      const origin = byId.get(item.originPortId);
      const destination = byId.get(item.destinationPortId);
      if (!origin || !destination) return null;
      const from = project(origin.position);
      const to = project(destination.position);
      value = { id, origin, destination, voyages: [], shipments: [],
        segments: from && to ? routeSegments(from, to) : null };
      routes.set(id, value);
    }
    return value;
  };
  for (const voyage of voyages) route(voyage)?.voyages.push(voyage);
  for (const shipment of shipments) route(shipment)?.shipments.push(shipment);
  return [...routes.values()].sort((a, b) =>
    (a.origin.referenceCode + " " + a.destination.referenceCode).localeCompare(
      b.origin.referenceCode + " " + b.destination.referenceCode, "en"));
}

export const WORLD_VIEW = Object.freeze({ x: 0, y: 0, width: WORLD_WIDTH });

// The view keeps a two to one aspect ratio and never leaves the world.
export function clampView(view) {
  const width = Math.min(WORLD_WIDTH, Math.max(MIN_VIEW_WIDTH, view.width));
  return {
    x: Math.min(WORLD_WIDTH - width, Math.max(0, view.x)),
    y: Math.min(WORLD_HEIGHT - width / 2, Math.max(0, view.y)),
    width
  };
}

// factor below one zooms in. The anchor (world units) stays under the pointer.
export function zoomView(view, factor, anchorX = view.x + view.width / 2, anchorY = view.y + view.width / 4) {
  const width = Math.min(WORLD_WIDTH, Math.max(MIN_VIEW_WIDTH, view.width * factor));
  const scale = width / view.width;
  return clampView({ x: anchorX - (anchorX - view.x) * scale,
    y: anchorY - (anchorY - view.y) * scale, width });
}

export function panView(view, dx, dy) {
  return clampView({ x: view.x + dx, y: view.y + dy, width: view.width });
}

export function fitView(points) {
  if (!points.length) return { ...WORLD_VIEW };
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  const width = Math.max(40, (right - left) * 1.4, (bottom - top) * 2.8);
  const bounded = Math.min(WORLD_WIDTH, width);
  return clampView({ x: (left + right) / 2 - bounded / 2, y: (top + bottom) / 2 - bounded / 4, width: bounded });
}

export function viewBox(view) {
  return [view.x, view.y, view.width, view.width / 2].map(value => Math.round(value * 1e6) / 1e6).join(" ");
}

// Land rings (longitude, latitude) to one SVG path.
export function ringsPath(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates]
    : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  let path = "";
  for (const polygon of polygons)
    for (const ring of polygon)
      path += ring.map(([longitude, latitude], index) =>
        (index ? "L" : "M") + round(longitude + 180) + " " + round(90 - latitude)).join("") + "Z";
  return path;
}

function round(value) { return Math.round(value * 1000) / 1000; }

// Form input to the API contract: both numbers, both null, or invalid (null result).
// A comma is accepted as the decimal separator.
export function parseCoordinatePair(latitudeText, longitudeText) {
  const latitude = latitudeText.trim(), longitude = longitudeText.trim();
  if (!latitude && !longitude) return { latitude: null, longitude: null };
  const pattern = /^[+-]?\d{1,3}([.,]\d{1,6})?$/;
  if (!pattern.test(latitude) || !pattern.test(longitude)) return null;
  const pair = { latitude: Number(latitude.replace(",", ".")), longitude: Number(longitude.replace(",", ".")) };
  return validPosition(pair) ? pair : null;
}
