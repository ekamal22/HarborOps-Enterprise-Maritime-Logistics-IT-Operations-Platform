declare module "topojson-client" {
  type Feature = { type: "Feature"; geometry: { type: string; coordinates: unknown } };
  export function feature(topology: unknown, object: unknown): Feature | { type: "FeatureCollection"; features: Feature[] };
}
declare module "world-atlas/land-50m.json" {
  const topology: { objects: { land: unknown } };
  export default topology;
}
