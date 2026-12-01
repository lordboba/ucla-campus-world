// Bus path along the road next to a stop — pure maths (unit tested in tests/bus.test.ts).
// The bus follows the polyline of the nearest road, shifted sideways so that it halts
// KERB_OFFSET metres from the stop point with the stop on its right-hand (door) side.

import type { Polyline, XZ } from '../../../shared/types.ts';

export const KERB_OFFSET = 3.0;
/**
 * Stops that are not at a kerb (the stadium gate stops stand 9 - 25 m from the nearest road, on a plaza): the bus
 * halts further out, so it does not park on top of the sign and whoever waits next to it (fun review r1).
 */
export const PLAZA_KERB_OFFSET = 5.5, PLAZA_ROAD_DIST = 7.5;
/** How far from `stop` the bus halts, given the distance to the nearest road (undefined: no road at all). */
export function kerbOffsetFor(roadDist: number | undefined): number { return roadDist === undefined || roadDist >= PLAZA_ROAD_DIST ? PLAZA_KERB_OFFSET : KERB_OFFSET; }

export interface RoadHit { road: Polyline; /** point index: the hit lies between points[index-1] and points[index] */ index: number; q: XZ; dist: number; tx: number; tz: number; }

function closestT(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  if (l2 < 1e-12) return 0;
  return Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
}

/** Nearest point on any road; service lanes only win when much closer (same rule as the shelters). */
export function nearestRoadPoint(pos: XZ, roads: readonly Polyline[]): RoadHit | null {
  let best: RoadHit | null = null, bestScore = Infinity;
  for (const road of roads) {
    const penalty = road.kind === 'service' ? 4 : 1;
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const t = closestT(pos[0], pos[1], a[0], a[1], b[0], b[1]);
      const qx = a[0] + (b[0] - a[0]) * t, qz = a[1] + (b[1] - a[1]) * t;
      const dist = Math.hypot(qx - pos[0], qz - pos[1]);
      if (dist * penalty < bestScore) {
        bestScore = dist * penalty;
        best = { road, index: i, q: [qx, qz], dist, tx: (b[0] - a[0]) / len, tz: (b[1] - a[1]) / len };
      }
    }
  }
  return best;
}

export interface BusPath {
  points: XZ[];
  /** Cumulative length at each point. */
  cum: number[];
  /** Arc length at which the bus doors are level with the stop. */
  stopS: number;
  total: number;
  /** Unit vector from the stop towards the road (where the bus stands). */
  toRoad: XZ;
}

/** Walk along `pts` from index `from` in direction `step`, starting at `start`, for up to `want` metres. */
function walk(pts: readonly XZ[], start: XZ, from: number, step: 1 | -1, want: number, minLen: number, fallbackDir: XZ): XZ[] {
  const out: XZ[] = [];
  let prev = start, acc = 0;
  for (let i = from; i >= 0 && i < pts.length && acc < want; i += step) {
    const p = pts[i];
    const d = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    if (d < 1e-6) continue;
    if (acc + d > want) { const k = (want - acc) / d; out.push([prev[0] + (p[0] - prev[0]) * k, prev[1] + (p[1] - prev[1]) * k]); acc = want; break; }
    out.push([p[0], p[1]]); acc += d; prev = p;
  }
  if (acc < minLen) { // the mapped way ends: carry straight on
    let dx = fallbackDir[0], dz = fallbackDir[1];
    if (out.length) {
      const a = out.length > 1 ? out[out.length - 2] : start, b = out[out.length - 1];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > 1e-6) { dx = (b[0] - a[0]) / l; dz = (b[1] - a[1]) / l; }
    }
    const r = minLen - acc;
    out.push([prev[0] + dx * r, prev[1] + dz * r]);
  }
  return out;
}

export function buildBusPath(stop: XZ, roads: readonly Polyline[], approach = 70, depart = 70, maxRoadDist = 45): BusPath {
  const hit = nearestRoadPoint(stop, roads);
  const KERB = kerbOffsetFor(hit?.dist);
  let q: XZ, tx: number, tz: number, pts: readonly XZ[], index: number;
  if (hit && hit.dist <= maxRoadDist) { q = hit.q; tx = hit.tx; tz = hit.tz; pts = hit.road.points; index = hit.index; }
  else {
    // No road close by (plaza stops): a straight run past the stop. It lies on the side of the
    // nearest road, parallel to it, so the bus stays in front of the shelter (which faces that road).
    let ux = 0, uz = 1; tx = 1; tz = 0;
    if (hit && hit.dist > 1e-6) { ux = (hit.q[0] - stop[0]) / hit.dist; uz = (hit.q[1] - stop[1]) / hit.dist; tx = hit.tx; tz = hit.tz; }
    q = [stop[0] + ux * KERB, stop[1] + uz * KERB];
    pts = [[q[0] - tx, q[1] - tz], [q[0] + tx, q[1] + tz]]; index = 1;
  }
  // unit vector stop -> road
  let nx = q[0] - stop[0], nz = q[1] - stop[1];
  const nl = Math.hypot(nx, nz);
  // travel direction: the stop must be on the right (right of heading (dx,dz) is (-dz, dx))
  let dir: 1 | -1 = 1;
  if (nl > 0.3) { nx /= nl; nz /= nl; if (-tz * -nx + tx * -nz < 0) dir = -1; }
  else { nx = tz; nz = -tx; } // stop mapped on the centre line: put the bus on the left of +T
  const dx = tx * dir, dz = tz * dir;
  const ox = stop[0] + nx * KERB - q[0], oz = stop[1] + nz * KERB - q[1];
  const before = walk(pts, q, dir === 1 ? index - 1 : index, dir === 1 ? -1 : 1, approach, Math.min(approach, 30), [-dx, -dz]);
  const after = walk(pts, q, dir === 1 ? index : index - 1, dir, depart, Math.min(depart, 30), [dx, dz]);
  const points: XZ[] = [...before.reverse(), q, ...after].map((p) => [p[0] + ox, p[1] + oz] as XZ);
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, cum, stopS: cum[before.length], total: cum[cum.length - 1], toRoad: [nx, nz] };
}

/** Position and heading (yaw: 0 = north, three.js rotation.y) at arc length s. */
export function samplePath(path: BusPath, s: number, out: { x: number; z: number; yaw: number } = { x: 0, z: 0, yaw: 0 }): { x: number; z: number; yaw: number } {
  const { points, cum } = path;
  s = Math.max(0, Math.min(path.total, s));
  let i = 1;
  while (i < points.length - 1 && cum[i] < s) i++;
  const a = points[i - 1], b = points[i], len = cum[i] - cum[i - 1] || 1;
  const k = (s - cum[i - 1]) / len;
  out.x = a[0] + (b[0] - a[0]) * k; out.z = a[1] + (b[1] - a[1]) * k;
  out.yaw = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
  return out;
}
