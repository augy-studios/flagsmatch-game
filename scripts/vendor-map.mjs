#!/usr/bin/env node
// Builds Pinpoint's world map:
//
//   main-site/js/mapdata.js   every country's outline as an SVG path on one
//                             Mercator plane, where to point at it, and a
//                             dot for the countries too small to see
//
// From Natural Earth's 1:50m countries (public domain), by way of
// world-atlas (ISC), matched to js/countries.js by numeric ISO code from
// mledoze/countries (ODbL), the same data countries.js comes from. Run by
// hand when a border changes, never on deploy.
//
// Run from the repo root, with Node 20 or later. The three packages are
// only needed here and are never part of the site:
//   npm install --no-save --no-package-lock world-atlas@2.0.2 world-countries@5.1.0 topojson-client@3.1.0
//   node scripts/vendor-map.mjs
// or, with the three unpacked under some other node_modules folder:
//   MAP_PACKAGES=/path/to/node_modules node scripts/vendor-map.mjs
//
// Bump VERSION in main-site/sw.js afterwards.

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(process.env.MAP_PACKAGES ? join(process.env.MAP_PACKAGES, "x.js") : import.meta.url);
let topo;
let atlas;
let world;
try {
  topo = require("topojson-client");
  atlas = JSON.parse(readFileSync(require.resolve("world-atlas/countries-50m.json"), "utf8"));
  world = JSON.parse(readFileSync(require.resolve("world-countries/countries.json"), "utf8"));
} catch {
  console.error("Needs: npm install --no-save --no-package-lock world-atlas@2.0.2 world-countries@5.1.0 topojson-client@3.1.0");
  process.exit(1);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "main-site");
const { COUNTRIES } = await import(pathToFileURL(join(ROOT, "js", "countries.js")).href);

// The plane: the world WIDTH across, Mercator, cut short of the poles.
// Coordinates are kept to 0.1 of a unit.
const WIDTH = 1000;
const NORTH = 84;
const SOUTH = -58;
const SCALE = 10;
const project = ([lon, lat]) => {
  const phi = (Math.max(SOUTH, Math.min(NORTH, lat)) * Math.PI) / 180;
  const x = ((lon + 180) / 360) * WIDTH;
  const y = ((1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2) * WIDTH;
  return [x, y];
};
const TOP = project([0, NORTH])[1];
const HEIGHT = project([0, SOUTH])[1] - TOP;
const at = (pt) => {
  const [x, y] = project(pt);
  return [Math.round(x * SCALE), Math.round((y - TOP) * SCALE)];
};

// A ring as relative path commands in tenths of a unit: "M12 34l3-2 5 0z".
// Points that round onto the last are dropped.
function ringPath(ring) {
  const pts = [];
  for (const p of ring) {
    const q = at(p);
    const last = pts[pts.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) pts.push(q);
  }
  if (pts.length < 3) return "";
  let d = `M${pts[0][0]} ${pts[0][1]}l`;
  const parts = [];
  for (let i = 1; i < pts.length; i++) parts.push(`${pts[i][0] - pts[i - 1][0]} ${pts[i][1] - pts[i - 1][1]}`);
  d += parts.join(" ").replace(/ -/g, "-");
  return `${d}z`;
}

function ringStats(ring) {
  const pts = ring.map(at);
  let area = 0;
  let cx = 0;
  let cy = 0;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    const cross = ax * by - bx * ay;
    area += cross;
    cx += (ax + bx) * cross;
    cy += (ay + by) * cross;
    x0 = Math.min(x0, ax);
    y0 = Math.min(y0, ay);
    x1 = Math.max(x1, ax);
    y1 = Math.max(y1, ay);
  }
  area /= 2;
  return { area: Math.abs(area), cx: area ? cx / (6 * area) : x0, cy: area ? cy / (6 * area) : y0, box: [x0, y0, x1, y1] };
}

// A ring that crosses the 180th meridian would draw a line across the
// world; its western points are moved a world east, past the plane's edge.
function unwrap(ring) {
  let crosses = false;
  for (let i = 1; i < ring.length; i++) if (Math.abs(ring[i][0] - ring[i - 1][0]) > 180) crosses = true;
  return crosses ? ring.map(([lon, lat]) => [lon < 0 ? lon + 360 : lon, lat]) : ring;
}
const polygons = (geom) =>
  (geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : []).map((poly) => poly.map(unwrap));

const features = topo.feature(atlas, atlas.objects.countries).features;
// Some codes cover more than one feature (Australia and the Ashmore and
// Cartier Islands are both 036); a country is all of them.
const byNumeric = new Map();
for (const f of features) {
  if (f.id === undefined) continue;
  const id = String(f.id).padStart(3, "0");
  byNumeric.set(id, [...(byNumeric.get(id) ?? []), f]);
}
const numericOf = new Map(world.map((c) => [c.cca2, c.ccn3]));
const latlngOf = new Map(world.map((c) => [c.cca2, c.latlng]));

// A country whose outline would be under this many units across, in
// tenths, gets a dot as well: it would be a speck at any sensible zoom.
const DOT_BELOW = 40;

const paths = {};
const points = {};
const boxes = {};
const dots = [];
const used = new Set();
for (const c of COUNTRIES) {
  const fs = byNumeric.get(numericOf.get(c.code)) ?? [];
  const rings = fs.flatMap((f) => polygons(f.geometry));
  fs.forEach((f) => used.add(f));
  let main = null;
  const d = [];
  for (const poly of rings) {
    for (const ring of poly) {
      const path = ringPath(ring);
      if (path) d.push(path);
    }
    const s = ringStats(poly[0]);
    if (!main || s.area > main.area) main = s;
  }
  if (d.length) paths[c.code] = d.join("");
  const [lat, lng] = latlngOf.get(c.code) ?? [0, 0];
  const size = main ? Math.max(main.box[2] - main.box[0], main.box[3] - main.box[1]) : 0;
  if (!main || size < DOT_BELOW) {
    const [x, y] = at([lng, lat]);
    dots.push(c.code);
    points[c.code] = [x, y];
    boxes[c.code] = [x - 20, y - 20, x + 20, y + 20];
    if (main) {
      points[c.code] = [Math.round(main.cx), Math.round(main.cy)];
      boxes[c.code] = main.box;
    }
  } else {
    points[c.code] = [Math.round(main.cx), Math.round(main.cy)];
    boxes[c.code] = main.box;
  }
}

// Everything else on the map (Greenland, Western Sahara, Taiwan, Kosovo,
// territories): land, never asked about. Antarctica is left off.
const rest = [];
for (const f of features) {
  if (used.has(f) || f.properties?.name === "Antarctica") continue;
  for (const poly of polygons(f.geometry)) for (const ring of poly) rest.push(ringPath(ring));
}

const missing = COUNTRIES.filter((c) => !paths[c.code]).map((c) => c.code);
const out = `// Generated by scripts/vendor-map.mjs from Natural Earth 1:50m (public
// domain) by way of world-atlas (ISC), matched to countries.js by ISO code
// from mledoze/countries (ODbL). Do not edit by hand.
//
// One Mercator plane, WIDTH x HEIGHT units, coordinates in tenths of a unit
// (so the viewBox is ten times these). paths: each country's outline as
// relative SVG path commands. points: where the pointer points, the middle
// of its largest piece. boxes: that piece's bounds, [x0, y0, x1, y1], to
// zoom to. dots: countries too small to see, drawn as a dot at their point.
// rest: land that is no country in the game.

export const MAP_WIDTH = ${WIDTH * SCALE};
export const MAP_HEIGHT = ${Math.round(HEIGHT * SCALE)};
export const PATHS = ${JSON.stringify(paths)};
export const POINTS = ${JSON.stringify(points)};
export const BOXES = ${JSON.stringify(boxes)};
export const DOTS = ${JSON.stringify(dots)};
export const REST = ${JSON.stringify(rest.join(""))};
`;
writeFileSync(join(ROOT, "js", "mapdata.js"), out);
console.log(
  `mapdata.js: ${Object.keys(paths).length} outlines, ${dots.length} dots (${dots.join(" ")}), ` +
    `${missing.length} with no outline (${missing.join(" ") || "none"}), ${(out.length / 1024).toFixed(0)} KB.`
);
