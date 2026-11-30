// Pure 2D polygon helpers for the stream module (x east, z south). No three.js / DOM.
import type { XZ } from '../../../shared/types.ts';

/** Shoelace area in the x/z plane (same sign convention as core/math.ts ringSignedArea). */
export function signedArea(ring: readonly XZ[]): number {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Drop non-finite vertices, consecutive duplicates (closer than `eps`) and the closing duplicate. */
export function cleanRing(ring: readonly XZ[], eps = 0.02): XZ[] {
  const out: XZ[] = [];
  for (const p of ring) {
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < eps && Math.abs(last[1] - p[1]) < eps) continue;
    out.push([p[0], p[1]]);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) < eps && Math.abs(out[0][1] - out[out.length - 1][1]) < eps) out.pop();
  return out;
}

/** The ring with the requested shoelace sign (reversed copy when needed). */
export function orientRing(ring: XZ[], positive: boolean): XZ[] {
  return signedArea(ring) > 0 === positive ? ring : ring.slice().reverse();
}

export function pointInRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const a = ring[i], b = ring[j];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(x: number, z: number, outer: readonly XZ[], holes?: readonly (readonly XZ[])[]): boolean {
  if (!pointInRing(x, z, outer)) return false;
  if (holes) for (const h of holes) if (pointInRing(x, z, h)) return false;
  return true;
}

export function distSqToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px, qz = az + dz * t - pz;
  return qx * qx + qz * qz;
}

/** Squared distance from a point to the boundary of a ring. */
export function distSqToRing(px: number, pz: number, ring: readonly XZ[]): number {
  let best = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const d = distSqToSegment(px, pz, a[0], a[1], b[0], b[1]);
    if (d < best) best = d;
  }
  return best;
}

function dpRange(ring: readonly XZ[], i0: number, i1: number, tol2: number, keep: Uint8Array): void {
  // indices run i0 .. i1 with wrap-around (i1 may be < i0 + n)
  const n = ring.length;
  const stack: number[] = [i0, i1];
  while (stack.length) {
    const hi = stack.pop() as number, lo = stack.pop() as number;
    if (hi - lo < 2) continue;
    const a = ring[lo % n], b = ring[hi % n];
    let worst = -1, wi = -1;
    for (let i = lo + 1; i < hi; i++) {
      const p = ring[i % n];
      const d = distSqToSegment(p[0], p[1], a[0], a[1], b[0], b[1]);
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > tol2) { keep[wi % n] = 1; stack.push(lo, wi, wi, hi); }
  }
}

/**
 * Douglas-Peucker for a closed ring. Never returns fewer than 3 vertices; when simplification would collapse the
 * ring (or lose more than half of its area) the input ring is returned unchanged.
 */
export function simplifyRing(ring: XZ[], tolerance: number): XZ[] {
  const n = ring.length;
  if (n <= 4 || !(tolerance > 0)) return ring;
  // anchors: vertex 0 and the vertex farthest from it
  let far = 1, fd = -1;
  for (let i = 1; i < n; i++) {
    const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2;
    if (d > fd) { fd = d; far = i; }
  }
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[far] = 1;
  const tol2 = tolerance * tolerance;
  dpRange(ring, 0, far, tol2, keep);
  dpRange(ring, far, n, tol2, keep);
  const out: XZ[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(ring[i]);
  if (out.length < 3) return ring;
  const a0 = signedArea(ring), a1 = signedArea(out);
  if (a0 > 0 !== a1 > 0 || Math.abs(a1) < Math.abs(a0) * 0.5) return ring;
  return out;
}

function segmentsCross(a: XZ, b: XZ, c: XZ, d: XZ): boolean {
  const o = (p: XZ, q: XZ, r: XZ): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** True when no two non-adjacent edges of the ring properly cross (O(n^2), rings here are small). */
export function isSimpleRing(ring: readonly XZ[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(a, b, ring[j], ring[(j + 1) % n])) return false;
    }
  }
  return true;
}

/**
 * Mitered inset of a ring by `d` metres towards its interior (works for either winding). Returns null when the
 * result is not a faithful shrunken copy: an edge flipped direction, a miter exploded, the ring self-intersects
 * or it lost its orientation. One output vertex per input vertex, same order.
 */
export function insetRing(ring: readonly XZ[], d: number): XZ[] | null {
  const n = ring.length;
  if (n < 3 || !(d > 0)) return null;
  const sign = signedArea(ring) > 0 ? 1 : -1;
  const out: XZ[] = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i + n - 1) % n], c = ring[i], q = ring[(i + 1) % n];
    let e0x = c[0] - p[0], e0z = c[1] - p[1], e1x = q[0] - c[0], e1z = q[1] - c[1];
    const l0 = Math.hypot(e0x, e0z), l1 = Math.hypot(e1x, e1z);
    if (l0 < 1e-6 || l1 < 1e-6) return null;
    e0x /= l0; e0z /= l0; e1x /= l1; e1z /= l1;
    // inward normal of an edge (outward is sign * (dz, -dx))
    const n0x = -sign * e0z, n0z = sign * e0x, n1x = -sign * e1z, n1z = sign * e1x;
    let mx = n0x + n1x, mz = n0z + n1z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-3) return null; // 180 degree spike
    mx /= ml; mz /= ml;
    const cos = mx * n0x + mz * n0z;
    if (cos < 0.3) return null; // miter longer than ~3.3 d
    out.push([c[0] + (mx * d) / cos, c[1] + (mz * d) / cos]);
  }
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], ia = out[i], ib = out[(i + 1) % n];
    if ((b[0] - a[0]) * (ib[0] - ia[0]) + (b[1] - a[1]) * (ib[1] - ia[1]) <= 1e-4) return null; // edge collapsed / flipped
  }
  const a1 = signedArea(out);
  if (a1 > 0 !== sign > 0 || Math.abs(a1) < 1) return null;
  if (!isSimpleRing(out)) return null;
  return out;
}

export interface EntranceFrame { x: number; z: number; nx: number; nz: number; }

/** Closest point on the footprint boundary to an entrance + the outward wall normal there. */
export function entranceFrame(outer: readonly XZ[], holes: readonly (readonly XZ[])[], e: XZ): EntranceFrame {
  let best = Infinity, qx = e[0], qz = e[1], ex = 1, ez = 0;
  const visit = (ring: readonly XZ[]): void => {
    for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
      const ax = ring[j][0], az = ring[j][1], bx = ring[k][0], bz = ring[k][1];
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((e[0] - ax) * dx + (e[1] - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const x = ax + dx * t, z = az + dz * t;
      const d = (x - e[0]) ** 2 + (z - e[1]) ** 2;
      if (d < best) { best = d; qx = x; qz = z; ex = dx; ez = dz; }
    }
  };
  visit(outer);
  for (const h of holes) visit(h);
  const len = Math.hypot(ex, ez) || 1;
  let nx = ez / len, nz = -ex / len;
  if (pointInPolygon(qx + nx * 0.25, qz + nz * 0.25, outer, holes)) { nx = -nx; nz = -nz; }
  return { x: qx, z: qz, nx, nz };
}

/** FNV-1a (identical to materials/facade.ts hashId, duplicated so pure files need no cross-module import). */
export function hashId(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** Integer hash -> [0, 1). */
export function hash01(a: number, b = 0, c = 0): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b) ^ Math.imul(c | 0, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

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
