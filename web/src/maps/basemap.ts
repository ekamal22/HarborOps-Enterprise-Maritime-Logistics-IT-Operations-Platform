import { ringsPath } from "./geometry.mjs";

// Land outlines are bundled Natural Earth data (world-atlas package) and are loaded as a
// same-origin script chunk on first use. No tile server or other external host is contacted.
let cached: Promise<string> | null = null;

export function loadLandPath(): Promise<string> {
  if (!cached) {
    cached = Promise.all([import("topojson-client"), import("world-atlas/land-50m.json")])
      .then(([topojson, atlas]) => {
        const topology = atlas.default;
        const land = topojson.feature(topology, topology.objects.land);
        const features = land.type === "FeatureCollection" ? land.features : [land];
        return features.map(item => ringsPath(item.geometry)).join("");
      })
      .catch(cause => { cached = null; throw cause; });
  }
  return cached;
}
