// Pure 2D geometry / projection helpers (no three.js, unit tested in tests/).
// Convention (shared/types.ts): x = east, z = south, y = up; XZ = [x, z].

import type { XZ } from '../../../shared/types.ts';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Wrap an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a <= 0) a += Math.PI * 2;
  return a - Math.PI;
}

/** Interpolate angles along the shortest arc. */
export function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}

/** Frame-rate independent smoothing factor: fraction to move this frame for a given rate (1/s). */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/** Shoelace signed area in the (x, z) plane. */
export function ringSignedArea(ring: readonly XZ[]): number {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Area-weighted centroid; falls back to the vertex mean for degenerate rings. */
export function ringCentroid(ring: readonly XZ[]): XZ {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const w = p[0] * q[1] - q[0] * p[1];
    a += w; cx += (p[0] + q[0]) * w; cz += (p[1] + q[1]) * w;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sz = 0;
    for (const p of ring) { sx += p[0]; sz += p[1]; }
    return [sx / Math.max(1, ring.length), sz / Math.max(1, ring.length)];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

/** Even-odd point in ring test. */
export function pointInRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Point in polygon with holes (inside the outer ring and in none of the holes). */
export function pointInPolygon(x: number, z: number, outer: readonly XZ[], holes?: readonly XZ[][]): boolean {
  if (!pointInRing(x, z, outer)) return false;
  if (holes) for (const h of holes) if (pointInRing(x, z, h)) return false;
  return true;
}

/** Parameter t in [0,1] of the point on segment a-b closest to p. */
export function closestTOnSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-12) return 0;
  return clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1);
}

export function distSqToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const t = closestTOnSegment(px, pz, ax, az, bx, bz);
  const cx = ax + (bx - ax) * t - px, cz = az + (bz - az) * t - pz;
  return cx * cx + cz * cz;
}

/**
 * Intersection of segment p→q with segment a→b. Returns the parameter t along p→q
 * in [0,1], or -1 when they do not intersect (parallel segments count as no hit).
 */
export function segmentIntersectT(
  px: number, pz: number, qx: number, qz: number,
  ax: number, az: number, bx: number, bz: number,
): number {
  const rx = qx - px, rz = qz - pz, sx = bx - ax, sz = bz - az;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-12) return -1;
  const t = ((ax - px) * sz - (az - pz) * sx) / den;
  const u = ((ax - px) * rz - (az - pz) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

// ---- geographic projection (must match shared/types.ts header) ----
const M_PER_DEG_LON = 111320, M_PER_DEG_LAT = 110540;

export function lonLatToXZ(lon: number, lat: number, origin: { lat: number; lon: number }): XZ {
  return [
    (lon - origin.lon) * Math.cos((origin.lat * Math.PI) / 180) * M_PER_DEG_LON,
    -(lat - origin.lat) * M_PER_DEG_LAT,
  ];
}

export function xzToLonLat(x: number, z: number, origin: { lat: number; lon: number }): { lon: number; lat: number } {
  return {
    lon: origin.lon + x / (Math.cos((origin.lat * Math.PI) / 180) * M_PER_DEG_LON),
    lat: origin.lat - z / M_PER_DEG_LAT,
  };
}

/** Compass bearing in degrees (0 = north, 90 = east) of the direction from a to b. */
export function bearingDeg(ax: number, az: number, bx: number, bz: number): number {
  const deg = (Math.atan2(bx - ax, -(bz - az)) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Avatar/camera yaw (three.js rotation.y, 0 = facing north/-z) to compass bearing in degrees. */
export function yawToBearingDeg(yaw: number): number {
  return (((-yaw * 180) / Math.PI) % 360 + 360) % 360;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const bearingToCompass = (deg: number): string => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/**
 * Key of an integer grid cell for Map-based spatial grids. Stays a 30-bit integer (a "small integer" for the
 * JS engine: no boxing, no string building in per-frame lookups). Unique while -16384 <= cx, cz < 16384;
 * beyond that cells alias, so users must treat a cell's content as candidates and test the real geometry.
 */
export const cellKey = (cx: number, cz: number): number => ((cx & 0x7fff) << 15) | (cz & 0x7fff);

/** Small deterministic PRNG (mulberry32) for reproducible procedural detail. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash → uint32. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
