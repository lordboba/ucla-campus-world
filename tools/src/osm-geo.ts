// Pure geometry + tag helpers for the OSM world pipeline (no I/O; unit-tested in osm.test.ts).
import type { XZ } from '../../shared/types.ts';

export const M_PER_DEG_LON = 111320;
export const M_PER_DEG_LAT = 110540;

export interface LatLon { lat: number; lon: number }
export type Tags = Record<string, string>;

/** Local metres: x = east, z = south (north is -z). Unrounded. */
export function project(lat: number, lon: number, origin: LatLon): XZ {
  const x = (lon - origin.lon) * Math.cos((origin.lat * Math.PI) / 180) * M_PER_DEG_LON;
  const z = (origin.lat - lat) * M_PER_DEG_LAT;
  return [x, z];
}

export function unproject(p: XZ, origin: LatLon): LatLon {
  return {
    lat: origin.lat - p[1] / M_PER_DEG_LAT,
    lon: origin.lon + p[0] / (Math.cos((origin.lat * Math.PI) / 180) * M_PER_DEG_LON),
  };
}

/** Round to 0.1 m (never returns -0). */
export function r1(v: number): number {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r;
}
export const roundPt = (p: XZ): XZ => [r1(p[0]), r1(p[1])];

/**
 * Shoelace signed area treating [x, z] as plain 2D coordinates.
 * Positive = counter-clockwise in the (x, z) plane (i.e. x→z turns are positive).
 * NOTE: because z points south, a ring that is CCW by this definition looks
 * clockwise on a north-up map. Every ring we emit has signedArea > 0.
 */
export function signedArea(ring: XZ[]): number {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
export const isCCW = (ring: XZ[]): boolean => signedArea(ring) > 0;
export function ensureCCW(ring: XZ[]): XZ[] { return isCCW(ring) ? ring : ring.slice().reverse(); }
export function ensureCW(ring: XZ[]): XZ[] { return isCCW(ring) ? ring.slice().reverse() : ring; }

const same = (a: XZ, b: XZ) => a[0] === b[0] && a[1] === b[1];

/** Drop consecutive duplicates. */
export function dedupeLine(pts: XZ[]): XZ[] {
  const out: XZ[] = [];
  for (const p of pts) if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  return out;
}

/** Remove explicit closing point, consecutive duplicates and exactly-collinear spikes (A,B,A). */
export function cleanRing(ring: XZ[]): XZ[] {
  let out = dedupeRing(ring);
  let changed = true;
  while (changed && out.length >= 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length], c = out[(i + 1) % out.length];
      if (same(a, c)) { out.splice(i, 1); out = dedupeRing(out); changed = true; break; }
    }
  }
  return out;
}
/** Drop consecutive duplicates, including the wrap-around pair (explicit closing point). */
function dedupeRing(r: XZ[]): XZ[] {
  const out = dedupeLine(r);
  while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
}

export function distPointSeg(p: XZ, a: XZ, b: XZ): number {
  const c = closestOnSeg(p, a, b);
  return Math.hypot(p[0] - c[0], p[1] - c[1]);
}
function closestOnSeg(p: XZ, a: XZ, b: XZ): XZ {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  if (l2 === 0) return a;
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2;
  t = Math.max(0, Math.min(1, t));
  return [a[0] + t * dx, a[1] + t * dz];
}

/** Douglas–Peucker on an open polyline (end points are kept). */
export function simplifyLine(pts: XZ[], tol: number): XZ[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let best = -1, bestD = tol;
    for (let k = i + 1; k < j; k++) {
      const d = distPointSeg(pts[k], pts[i], pts[j]);
      if (d > bestD) { bestD = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Douglas–Peucker on a closed ring (implicitly closed, no duplicate end point). */
export function simplifyRing(ring: XZ[], tol: number): XZ[] {
  const n = ring.length;
  if (n <= 4) return ring.slice();
  // anchor: point 0 and the point farthest from it
  let far = 1, farD = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (d > farD) { farD = d; far = i; }
  }
  const a = simplifyLine(ring.slice(0, far + 1), tol);
  const b = simplifyLine([...ring.slice(far), ring[0]], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/** Area centroid (falls back to vertex mean for degenerate rings). */
export function centroid(ring: XZ[]): XZ {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cz += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const m = ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]] as XZ, [0, 0] as XZ);
    return [m[0] / ring.length, m[1] / ring.length];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

export function pointInRing(p: XZ, ring: XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function nearestOnRing(ring: XZ[], p: XZ): { point: XZ; dist: number; edge: number } {
  let best: XZ = ring[0], bestD = Infinity, edge = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const c = closestOnSeg(p, ring[i], ring[(i + 1) % n]);
    const d = Math.hypot(p[0] - c[0], p[1] - c[1]);
    if (d < bestD) { bestD = d; best = c; edge = i; }
  }
  return { point: best, dist: bestD, edge };
}

/** Distance from p to the nearest edge of any of the rings. */
export function distToRings(p: XZ, rings: XZ[][]): number {
  let d = Infinity;
  for (const r of rings) for (let i = 0, n = r.length; i < n; i++) d = Math.min(d, distPointSeg(p, r[i], r[(i + 1) % n]));
  return d;
}

export interface EntranceFrame { x: number; z: number; nx: number; nz: number }

/**
 * Wall point and outward unit normal of an entrance. MUST stay identical to
 * client/src/world/entrances.ts entranceFrame (same edge order, same tie-breaking):
 * the pipeline uses it to check that the spot in front of a door is walkable.
 */
export function entranceFrame(footprint: XZ[], holes: XZ[][] | undefined, e: XZ): EntranceFrame {
  let best = Infinity, qx = e[0], qz = e[1], ex = 1, ez = 0;
  const rings = holes && holes.length ? [footprint, ...holes] : [footprint];
  for (const ring of rings) {
    for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
      const c = closestOnSeg(e, ring[j], ring[k]);
      const d = (c[0] - e[0]) ** 2 + (c[1] - e[1]) ** 2;
      if (d < best) { best = d; qx = c[0]; qz = c[1]; ex = ring[k][0] - ring[j][0]; ez = ring[k][1] - ring[j][1]; }
    }
  }
  const len = Math.hypot(ex, ez) || 1;
  let nx = ez / len, nz = -ex / len;
  const probe: XZ = [qx + nx * 0.25, qz + nz * 0.25];
  if (pointInRing(probe, footprint) && !(holes ?? []).some(h => pointInRing(probe, h))) { nx = -nx; nz = -nz; }
  return { x: qx, z: qz, nx, nz };
}

export function lineLength(pts: XZ[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
}

export interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }
export const inRect = (p: XZ, r: Rect) => p[0] >= r.minX && p[0] <= r.maxX && p[1] >= r.minZ && p[1] <= r.maxZ;

/** Clip a polyline to a rectangle (Liang–Barsky per segment); returns 0..n pieces. */
export function clipLineToRect(pts: XZ[], r: Rect): XZ[][] {
  const out: XZ[][] = [];
  let cur: XZ[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    let t0 = 0, t1 = 1, ok = true;
    const P = [-dx, dx, -dz, dz];
    const Q = [a[0] - r.minX, r.maxX - a[0], a[1] - r.minZ, r.maxZ - a[1]];
    for (let k = 0; k < 4 && ok; k++) {
      if (P[k] === 0) { if (Q[k] < 0) ok = false; }
      else {
        const t = Q[k] / P[k];
        if (P[k] < 0) { if (t > t1) ok = false; else if (t > t0) t0 = t; }
        else { if (t < t0) ok = false; else if (t < t1) t1 = t; }
      }
    }
    if (!ok) { if (cur.length > 1) out.push(cur); cur = []; continue; }
    const p0: XZ = t0 === 0 ? a : [a[0] + t0 * dx, a[1] + t0 * dz];
    const p1: XZ = t1 === 1 ? b : [a[0] + t1 * dx, a[1] + t1 * dz];
    if (t0 > 0 && cur.length) { if (cur.length > 1) out.push(cur); cur = []; }
    if (!cur.length) cur.push(p0);
    cur.push(p1);
    if (t1 < 1) { if (cur.length > 1) out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** Sutherland–Hodgman clip of a ring against a rectangle. */
export function clipRingToRect(ring: XZ[], r: Rect): XZ[] {
  let pts = ring;
  const edges: [(p: XZ) => boolean, (a: XZ, b: XZ) => XZ][] = [
    [p => p[0] >= r.minX, (a, b) => [r.minX, a[1] + ((r.minX - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]],
    [p => p[0] <= r.maxX, (a, b) => [r.maxX, a[1] + ((r.maxX - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]],
    [p => p[1] >= r.minZ, (a, b) => [a[0] + ((r.minZ - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), r.minZ]],
    [p => p[1] <= r.maxZ, (a, b) => [a[0] + ((r.maxZ - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), r.maxZ]],
  ];
  for (const [inside, isect] of edges) {
    const out: XZ[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(isect(a, b));
    }
    pts = out;
    if (pts.length < 3) return [];
  }
  return pts;
}

// ---------------------------------------------------------------- tags

/** Parse an OSM length ("12", "12.5 m", "40 ft", "40'", "12'6\"") into metres. */
export function parseLength(raw: string | undefined): number | undefined {
  if (raw == null) return undefined;
  const s = raw.trim().toLowerCase().replace(',', '.');
  let m = /^(-?\d+(?:\.\d+)?)\s*(m|meters?|metres?)?$/.exec(s);
  if (m) return parseFloat(m[1]);
  m = /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch(?:es)?)?)?$/.exec(s);
  if (m) return parseFloat(m[1]) * 0.3048 + (m[2] ? parseFloat(m[2]) * 0.0254 : 0);
  return undefined;
}

export const LEVEL_HEIGHT = 3.6;

const DEFAULT_HEIGHT: Record<string, number> = {
  university: 15, college: 15, school: 10, dormitory: 18, residential: 12, apartments: 12, hotel: 20,
  house: 7, detached: 7, semidetached_house: 7, terrace: 7, bungalow: 5,
  hospital: 24, office: 16, commercial: 12, retail: 7, industrial: 9, warehouse: 9, public: 12, civic: 12,
  church: 14, chapel: 9, stadium: 22, grandstand: 12, sports_centre: 12, sports_hall: 12, pavilion: 6,
  parking: 12, garage: 3.5, garages: 3.5, carport: 3, shed: 3, hut: 3, roof: 4, kiosk: 3.5, toilets: 3.5,
  service: 4, greenhouse: 4, bleachers: 6, yes: 10, part: 10,
};
export function defaultHeight(kind: string): number { return DEFAULT_HEIGHT[kind] ?? 10; }

/** Where Building.levels came from (see shared/types.ts Building.levelsSource). */
export type LevelsSource = 'osm' | 'height' | 'default' | 'parts' | 'override' | 'rooms';
export interface HeightInfo { height: number; levels: number; minHeight?: number; levelsSource?: LevelsSource }

/**
 * Storey height used to turn a bare `height` into a storey count. OSM `height` on imported footprints
 * (LA County LARIAC) is the roof / tower top, and institutional floors are well above the 3.6 m used for
 * drawing, so (height - 1) / 3.6 over-counts badly (Royce Hall 35.6 m -> "10 levels"). 4.0 m is still
 * only an estimate: buildings with towers or on slopes need a row in data/building-overrides.json.
 */
export const HEIGHT_PER_LEVEL = 4.0;
/** Storeys estimated from a height in metres (>= 1). */
export function levelsFromHeight(height: number): number {
  return Math.max(1, Math.round((height - 1) / HEIGHT_PER_LEVEL));
}

/**
 * Tagged heights below this are treated as missing for whole buildings: the LA County import
 * carries values such as 0.4 m for multi-storey car parks and houses. building:part keeps them.
 */
const MIN_PLAUSIBLE_HEIGHT = 2;
export function plausibleTagHeight(tags: Tags, kind: string): number | undefined {
  const h = parseLength(tags['height'] ?? tags['building:height']);
  if (h == null || !(h > 0)) return undefined;
  if (kind !== 'part' && h < MIN_PLAUSIBLE_HEIGHT) return undefined;
  return h;
}

/**
 * height: `height` tag (ignored when implausibly low, see MIN_PLAUSIBLE_HEIGHT), else building:levels*3.6+1, else default by kind.
 * levels: building:levels (>=1, source 'osm'), else estimated from the (plausible) height tag at 4.0 m per storey
 *         (source 'height'), else from the kind's default height at 3.6 m per storey (source 'default').
 * minHeight: min_height, else building:min_level*3.6 (only when > 0).
 */
export function deriveHeight(tags: Tags, kind: string): HeightInfo {
  const tagH = plausibleTagHeight(tags, kind);
  const lvRaw = parseFloat(tags['building:levels'] ?? '');
  const tagLv = Number.isFinite(lvRaw) && lvRaw > 0 ? lvRaw : undefined;
  let minHeight = parseLength(tags['min_height'] ?? tags['building:min_height']);
  if (minHeight == null) {
    const ml = parseFloat(tags['building:min_level'] ?? '');
    if (Number.isFinite(ml) && ml > 0) minHeight = ml * LEVEL_HEIGHT;
  }
  if (minHeight != null && !(minHeight > 0)) minHeight = undefined;

  const hasH = tagH != null && tagH > 0;
  let height: number;
  if (hasH) height = tagH!;
  else if (tagLv != null) height = tagLv * LEVEL_HEIGHT + 1 + (minHeight ?? 0);
  else height = defaultHeight(kind) + (minHeight ?? 0);
  if (minHeight != null && height <= minHeight) height = minHeight + 3;

  // the kind defaults are synthetic heights tuned to 3.6 m storeys; only a real height tag uses the 4.0 m estimate
  const levels = tagLv != null ? Math.max(1, Math.round(tagLv))
    : hasH ? levelsFromHeight(height - (minHeight ?? 0))
      : Math.max(1, Math.round((height - (minHeight ?? 0) - 1) / LEVEL_HEIGHT));
  const out: HeightInfo = { height: r1(height), levels, levelsSource: tagLv != null ? 'osm' : hasH ? 'height' : 'default' };
  if (minHeight != null) out.minHeight = r1(minHeight);
  return out;
}

const NAMED_COLOURS: Record<string, string> = {
  white: '#f2f2f2', black: '#2b2b2b', grey: '#9a9a9a', gray: '#9a9a9a', red: '#b5483a', brown: '#8a5a3c',
  beige: '#d9c7a3', tan: '#c8ab82', yellow: '#e2c95a', orange: '#d98b3a', green: '#5c8a5a', blue: '#4f7fb5',
  pink: '#e3a6b0', cream: '#efe6cc', silver: '#c2c6ca', maroon: '#7a2f2f', brick: '#a8553f', sandstone: '#d4b98c',
};
const KIND_COLOUR: Record<string, string> = {
  university: '#c98f66', college: '#c98f66', school: '#cfa37a', dormitory: '#d4a880', residential: '#d8c3a5',
  apartments: '#d6bfa0', house: '#e0d2ba', detached: '#e0d2ba', hospital: '#dfe3e6', office: '#b9c2c9',
  commercial: '#c5bfb3', retail: '#d0bfa8', hotel: '#cdb89c', parking: '#a9a9a4', garage: '#b5b0a8',
  garages: '#b5b0a8', stadium: '#cfc8ba', grandstand: '#bdb7ab', sports_centre: '#c2b59b', church: '#d9cdb8',
  roof: '#9fa3a6', shed: '#a89f91', part: '#c9a27f', yes: '#cdbfae',
};
export function buildingColour(tags: Tags, kind: string): string {
  const raw = (tags['building:colour'] ?? tags['building:color'] ?? '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/.test(raw)) return '#' + [...raw.slice(1)].map(c => c + c).join('');
  if (NAMED_COLOURS[raw]) return NAMED_COLOURS[raw];
  return KIND_COLOUR[kind] ?? '#cdbfae';
}

export const ROAD_KINDS = new Set([
  'motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
  'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'road', 'busway',
]);
export const PATH_KINDS = new Set(['footway', 'path', 'steps', 'pedestrian', 'cycleway', 'bridleway', 'track']);

const ROAD_WIDTH: Record<string, number> = {
  motorway: 14, motorway_link: 7, trunk: 13, trunk_link: 7, primary: 12, primary_link: 6, secondary: 10,
  secondary_link: 6, tertiary: 8, tertiary_link: 5.5, residential: 7, unclassified: 7, living_street: 6,
  service: 4.5, road: 6, busway: 7,
  footway: 2.5, path: 2, steps: 2.5, pedestrian: 5, cycleway: 2.5, bridleway: 2.5, track: 3,
};
export function highwayWidth(tags: Tags): number {
  const kind = tags['highway'];
  const w = parseLength(tags['width']);
  if (w != null && w >= 0.5 && w <= 40) return r1(w);
  const lanes = parseFloat(tags['lanes'] ?? '');
  if (ROAD_KINDS.has(kind) && Number.isFinite(lanes) && lanes >= 1 && lanes <= 12) return r1(Math.max(lanes * 3.3, 3.5));
  if (kind === 'service') {
    if (tags['service'] === 'driveway') return 3.5;
    if (tags['service'] === 'parking_aisle') return 5;
    if (tags['service'] === 'alley') return 4;
  }
  if (kind === 'footway') {
    if (tags['footway'] === 'sidewalk') return 2;
    if (tags['footway'] === 'crossing') return 3;
  }
  return ROAD_WIDTH[kind] ?? 3;
}
