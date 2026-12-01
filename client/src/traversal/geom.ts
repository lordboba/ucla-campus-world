// Pure geometry against prisms (extruded polygons with holes). No allocation in the query paths.
import type { XZ } from '../../../shared/types.ts';
import type { Prism, TraversalWorld } from './types.ts';

export function pointInRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Point inside the prism footprint (ignoring height). */
export function insidePrismXZ(p: Prism, x: number, z: number): boolean {
  if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) return false;
  if (!pointInRing(x, z, p.ring)) return false;
  const holes = p.holes;
  if (holes) for (let i = 0; i < holes.length; i++) if (pointInRing(x, z, holes[i])) return false;
  return true;
}

/** Result of nearestEdge(): closest point on any ring edge and that edge's direction. */
export const nearest = { d2: 0, x: 0, z: 0, ex: 0, ez: 0 };

function nearestOnRing(ring: readonly XZ[], x: number, z: number): void {
  for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
    const ax = ring[j][0], az = ring[j][1], ex = ring[k][0] - ax, ez = ring[k][1] - az;
    const len2 = ex * ex + ez * ez;
    let t = len2 < 1e-12 ? 0 : ((x - ax) * ex + (z - az) * ez) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + ex * t, qz = az + ez * t;
    const d2 = (qx - x) * (qx - x) + (qz - z) * (qz - z);
    if (d2 < nearest.d2) { nearest.d2 = d2; nearest.x = qx; nearest.z = qz; nearest.ex = ex; nearest.ez = ez; }
  }
}

/** Closest point on the prism outline (outer ring and holes) to (x, z); result in `nearest`. */
export function nearestEdge(p: Prism, x: number, z: number): void {
  nearest.d2 = Infinity;
  nearestOnRing(p.ring, x, z);
  const holes = p.holes;
  if (holes) for (let i = 0; i < holes.length; i++) nearestOnRing(holes[i], x, z);
}

/** Parameter t in [0,1] along a→b where it crosses c→d, or -1. */
function segT(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz;
  const den = rx * sz - rz * sx;
  if (den > -1e-12 && den < 1e-12) return -1;
  const t = ((cx - ax) * sz - (cz - az) * sx) / den;
  const u = ((cx - ax) * rz - (cz - az) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

function ringCrossed(ring: readonly XZ[], ax: number, az: number, bx: number, bz: number, ay: number, by: number, bottom: number, top: number): boolean {
  for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
    const t = segT(ax, az, bx, bz, ring[j][0], ring[j][1], ring[k][0], ring[k][1]);
    if (t < 0) continue;
    const y = ay + (by - ay) * t;
    if (y > bottom && y < top) return true;
  }
  return false;
}

/** True when the 3D segment a→b passes through the solid volume of prism p. */
export function segmentHitsPrism(p: Prism, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  if ((ax < p.minX && bx < p.minX) || (ax > p.maxX && bx > p.maxX) || (az < p.minZ && bz < p.minZ) || (az > p.maxZ && bz > p.maxZ)) return false;
  if ((ay >= p.top && by >= p.top) || (ay <= p.bottom && by <= p.bottom)) return false;
  if (ringCrossed(p.ring, ax, az, bx, bz, ay, by, p.bottom, p.top)) return true;
  const holes = p.holes;
  if (holes) for (let i = 0; i < holes.length; i++) if (ringCrossed(holes[i], ax, az, bx, bz, ay, by, p.bottom, p.top)) return true;
  // through the top or bottom face
  const dy = by - ay;
  if (dy !== 0) {
    let t = (p.top - ay) / dy;
    if (t > 0 && t < 1 && insidePrismXZ(p, ax + (bx - ax) * t, az + (bz - az) * t)) return true;
    t = (p.bottom - ay) / dy;
    if (t > 0 && t < 1 && insidePrismXZ(p, ax + (bx - ax) * t, az + (bz - az) * t)) return true;
  }
  // entirely inside
  return ay > p.bottom && ay < p.top && insidePrismXZ(p, ax, az);
}

const segScratch: number[] = [];

/** True when the 3D segment a→b is blocked by any solid of the world. */
export function segmentBlocked(world: TraversalWorld, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  const n = world.queryPrisms(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), segScratch);
  const prisms = world.prisms;
  for (let i = 0; i < n; i++) if (segmentHitsPrism(prisms[segScratch[i]], ax, ay, az, bx, by, bz)) return true;
  return false;
}

const supScratch: number[] = [];

/**
 * Highest surface (terrain or prism top) at (x, z) that is not above maxY.
 * Prisms whose top is above maxY are walls / ceilings from the caller's point of view and are ignored.
 */
export function supportAt(world: TraversalWorld, x: number, z: number, maxY: number): number {
  let best = world.groundAt(x, z, maxY);
  const n = world.queryPrisms(x, z, x, z, supScratch);
  const prisms = world.prisms;
  for (let i = 0; i < n; i++) {
    const p = prisms[supScratch[i]];
    if (p.top > best && p.top <= maxY && insidePrismXZ(p, x, z)) best = p.top;
  }
  return best;
}

/** Index of a prism whose solid volume contains the point (with tolerance eps on the vertical faces), or -1. */
export function prismContaining(world: TraversalWorld, x: number, y: number, z: number, height: number, eps: number): number {
  const n = world.queryPrisms(x, z, x, z, supScratch);
  const prisms = world.prisms;
  for (let i = 0; i < n; i++) {
    const p = prisms[supScratch[i]];
    if (y < p.top - eps && y + height > p.bottom + eps && insidePrismXZ(p, x, z)) return supScratch[i];
  }
  return -1;
}
