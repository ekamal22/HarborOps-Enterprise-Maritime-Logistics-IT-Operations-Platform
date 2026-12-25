import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { feature } from "topojson-client";
import { MIN_VIEW_WIDTH, WORLD_VIEW, clampView, fitView, groupRoutes, panView, parseCoordinatePair,
  project, ringsPath, routeSegments, segmentsPath, viewBox, zoomView } from "../src/maps/geometry.mjs";
import { rovingIndex, wheelZoomFactor } from "../src/maps/interaction.mjs";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("projection is equirectangular and keeps zero-zero as a real position", () => {
  assert.deepEqual(project({ latitude: 90, longitude: -180 }), { x: 0, y: 0 });
  assert.deepEqual(project({ latitude: -90, longitude: 180 }), { x: 360, y: 180 });
  assert.deepEqual(project({ latitude: 0, longitude: 0 }), { x: 180, y: 90 });
  assert.deepEqual(project({ latitude: 41.0, longitude: 29.0 }), { x: 209, y: 49 });
});

test("unknown or invalid positions are never placed", () => {
  for (const value of [null, undefined, {}, { latitude: 1 }, { longitude: 1 },
    { latitude: null, longitude: null }, { latitude: "1", longitude: "2" },
    { latitude: 90.1, longitude: 0 }, { latitude: 0, longitude: -180.1 },
    { latitude: Number.NaN, longitude: 0 }, { latitude: 0, longitude: Number.POSITIVE_INFINITY }])
    assert.equal(project(value), null, JSON.stringify(value));
});

test("routes split at the antimeridian instead of crossing the whole map", () => {
  const near = routeSegments({ x: 10, y: 10 }, { x: 100, y: 40 });
  assert.equal(near.length, 1);
  const east = routeSegments({ x: 350, y: 80 }, { x: 10, y: 100 });
  assert.deepEqual(east, [[{ x: 350, y: 80 }, { x: 360, y: 90 }], [{ x: 0, y: 90 }, { x: 10, y: 100 }]]);
  const west = routeSegments({ x: 10, y: 100 }, { x: 350, y: 80 });
  assert.deepEqual(west, [[{ x: 10, y: 100 }, { x: 0, y: 90 }], [{ x: 360, y: 90 }, { x: 350, y: 80 }]]);
  assert.equal(routeSegments({ x: 0, y: 1 }, { x: 180, y: 1 }).length, 1);
  assert.equal(segmentsPath(near), "M10 10L100 40");
});

const port = (id, position) => ({ id, referenceCode: id.toUpperCase(), position });

test("routes group by direction and are drawable only between two known positions", () => {
  const ports = [port("a", { latitude: 0, longitude: 0 }), port("b", { latitude: 1, longitude: 1 }), port("c", null)];
  const link = (originPortId, destinationPortId) => ({ originPortId, destinationPortId });
  const routes = groupRoutes(ports, [link("a", "b"), link("b", "a"), link("a", "c")],
    [link("a", "b"), link("c", "b"), link("a", "missing")]);
  assert.deepEqual(routes.map(item => item.id), ["a>b", "a>c", "b>a", "c>b"]);
  assert.equal(routes[0].voyages.length, 1);
  assert.equal(routes[0].shipments.length, 1);
  assert.ok(routes[0].segments);
  assert.equal(routes[1].segments, null);
  assert.equal(routes[3].segments, null);
});

test("pan and zoom stay inside the world", () => {
  assert.equal(viewBox(WORLD_VIEW), "0 0 360 180");
  assert.equal(viewBox({ x: 7.199999999999999, y: 18, width: 288 }), "7.2 18 288 144");
  assert.deepEqual(panView(WORLD_VIEW, 50, 50), { x: 0, y: 0, width: 360 });
  const zoomed = zoomView(WORLD_VIEW, 0.5);
  assert.deepEqual(zoomed, { x: 90, y: 45, width: 180 });
  assert.deepEqual(panView(zoomed, -10, 10), { x: 80, y: 55, width: 180 });
  assert.deepEqual(panView(zoomed, 1000, 1000), { x: 180, y: 90, width: 180 });
  assert.deepEqual(panView(zoomed, -1000, -1000), { x: 0, y: 0, width: 180 });
  assert.equal(zoomView(WORLD_VIEW, 0.00001).width, MIN_VIEW_WIDTH);
  assert.equal(zoomView(zoomed, 100).width, 360);
  const anchored = zoomView(zoomed, 0.5, 90, 45);
  assert.deepEqual(anchored, { x: 90, y: 45, width: 90 });
  assert.deepEqual(clampView({ x: -5, y: 500, width: 720 }), { x: 0, y: 0, width: 360 });
});

test("fit view contains every point and falls back to the world", () => {
  assert.deepEqual(fitView([]), WORLD_VIEW);
  for (const points of [[{ x: 100, y: 50 }], [{ x: 100, y: 50 }, { x: 140, y: 120 }],
    [{ x: 0, y: 0 }, { x: 360, y: 180 }]]) {
    const view = fitView(points);
    for (const point of points) {
      assert.ok(point.x >= view.x && point.x <= view.x + view.width, "x in view");
      assert.ok(point.y >= view.y && point.y <= view.y + view.width / 2, "y in view");
    }
  }
});

test("coordinate form input is a complete valid pair, empty, or rejected", () => {
  assert.deepEqual(parseCoordinatePair("", " "), { latitude: null, longitude: null });
  assert.deepEqual(parseCoordinatePair("41,015", "28.979"), { latitude: 41.015, longitude: 28.979 });
  assert.deepEqual(parseCoordinatePair("0", "0"), { latitude: 0, longitude: 0 });
  assert.deepEqual(parseCoordinatePair("-90", "+180"), { latitude: -90, longitude: 180 });
  for (const [a, b] of [["1", ""], ["", "1"], ["91", "0"], ["0", "181"], ["1.1234567", "0"],
    ["abc", "1"], ["1e1", "1"], ["1.2.3", "1"]])
    assert.equal(parseCoordinatePair(a, b), null, a + "/" + b);
});

test("the pinned Natural Earth atlas renders locally inside the world bounds", () => {
  const manifest = JSON.parse(readFileSync(resolve(web, "package.json"), "utf8"));
  assert.equal(manifest.dependencies["world-atlas"], "2.0.2");
  assert.equal(manifest.dependencies["topojson-client"], "3.1.0");
  const atlas = JSON.parse(readFileSync(resolve(web, "node_modules/world-atlas/land-50m.json"), "utf8"));
  const land = feature(atlas, atlas.objects.land);
  const features = land.type === "FeatureCollection" ? land.features : [land];
  const path = features.map(item => ringsPath(item.geometry)).join("");
  const numbers = [...path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)];
  assert.ok(numbers.length > 10000, "coastline detail expected");
  assert.ok(numbers.every(([, x, y]) => +x >= 0 && +x <= 360 && +y >= 0 && +y <= 180));
  assert.doesNotMatch(path, /NaN|undefined/);
});

test("a list is one tab stop and arrow keys, Home and End move inside it", () => {
  assert.equal(rovingIndex("ArrowDown", 0, 3), 1);
  assert.equal(rovingIndex("ArrowRight", 2, 3), 0);
  assert.equal(rovingIndex("ArrowUp", 0, 3), 2);
  assert.equal(rovingIndex("ArrowLeft", 1, 3), 0);
  assert.equal(rovingIndex("Home", 2, 3), 0);
  assert.equal(rovingIndex("End", 0, 3), 2);
  assert.equal(rovingIndex("Tab", 0, 3), null);
  assert.equal(rovingIndex("ArrowDown", 0, 0), null);
});

test("the plain wheel is left to the page and only Ctrl or Command with the wheel zooms", () => {
  const wheel = (deltaY, ctrlKey = false, metaKey = false) => ({ deltaY, ctrlKey, metaKey });
  assert.equal(wheelZoomFactor(wheel(120)), null);
  assert.equal(wheelZoomFactor(wheel(-120)), null);
  assert.equal(wheelZoomFactor(wheel(-120, true)), 0.8);
  assert.equal(wheelZoomFactor(wheel(120, false, true)), 1.25);
  assert.equal(wheelZoomFactor(wheel(0, true)), null);
});

test("recorded statuses are not described as absent or as part of the plan", () => {
  const view = readFileSync(resolve(web, "src/maps/RouteMapWorkspace.tsx"), "utf8");
  assert.match(view, /statuses are the values recorded in this application, not live transport status\./);
  assert.match(view, /Statuses below are recorded values, not part of the plan and not live\./);
  assert.doesNotMatch(view, /transport status or arrival estimates are shown/);
  assert.doesNotMatch(view, /touch-none/);
});

test("map sources reference no external host and keep the simulated notice and attribution", () => {
  const files = ["RouteMapWorkspace.tsx", "RovingList.tsx", "basemap.ts", "geometry.mjs", "interaction.mjs",
    "routeMapClient.ts"];
  for (const name of files)
    assert.doesNotMatch(readFileSync(resolve(web, "src/maps", name), "utf8"),
      /https?:\/\/|\/\/[a-z0-9-]+\.[a-z]{2,}/i, name);
  const view = readFileSync(resolve(web, "src/maps/RouteMapWorkspace.tsx"), "utf8");
  assert.match(view, /Schematic, simulated view\./);
  assert.match(view, /Geography: Natural Earth \(public domain\)/);
  assert.doesNotMatch(view, /estimatedArrival|actualArrival|actualDeparture|vesselPosition/);
});
