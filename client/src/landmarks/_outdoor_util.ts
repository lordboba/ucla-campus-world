// Pure helpers shared by the outdoor landmarks (no three.js, no DOM): deterministic RNG, hashing,
// circle fitting and small polygon utilities. Unit-tested in client/tests/landmarks-outdoor.
import type { XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';

/** FNV-1a 32-bit hash of a string (stable across platforms). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small deterministic PRNG returning floats in [0, 1). */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Wrap a terrain sampler so a non-finite sample (hole in the heightfield, out-of-range query) becomes
 * `fallback` instead of poisoning every vertex / solid with NaN. Returns undefined for undefined.
 */
export function finiteGround(g: ((x: number, z: number) => number) | undefined, fallback = 0): ((x: number, z: number) => number) | undefined {
  if (!g) return undefined;
  return (x, z) => { const y = g(x, z); return Number.isFinite(y) ? y : fallback; };
}

/** Pick a per-preset value. */
export function byQuality<T>(q: QualityPreset, phone: T, laptop: T, desktop: T): T {
  return q === 'phone' ? phone : q === 'laptop' ? laptop : desktop;
}

export interface Circle { cx: number; cz: number; r: number; }

/** Algebraic (Kåsa) least-squares circle through a set of points. Falls back to centroid + mean radius. */
export function fitCircle(pts: ReadonlyArray<XZ>): Circle {
  const n = pts.length;
  let mx = 0, mz = 0;
  for (const p of pts) { mx += p[0]; mz += p[1]; }
  mx /= Math.max(1, n); mz /= Math.max(1, n);
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of pts) {
    const u = p[0] - mx, v = p[1] - mz;
    suu += u * u; svv += v * v; suv += u * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (n < 3 || Math.abs(det) < 1e-9) {
    let r = 0;
    for (const p of pts) r += Math.hypot(p[0] - mx, p[1] - mz);
    return { cx: mx, cz: mz, r: n ? r / n : 0 };
  }
  const bu = 0.5 * (suuu + suvv), bv = 0.5 * (svvv + svuu);
  const uc = (bu * svv - bv * suv) / det;
  const vc = (bv * suu - bu * suv) / det;
  return { cx: mx + uc, cz: mz + vc, r: Math.sqrt(uc * uc + vc * vc + (suu + svv) / n) };
}

/** Regular polygon ring approximating a circle (counter-clockwise in x/z as seen from above with z south). */
export function circleRing(cx: number, cz: number, r: number, segments: number): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < segments; i++) {
    const a = -(i / segments) * Math.PI * 2;
    out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return out;
}

/** Oriented rectangle ring: centre, half extents along the local axis (ux, uz) and across it. */
export function rectRing(cx: number, cz: number, halfAlong: number, halfAcross: number, ux = 1, uz = 0): XZ[] {
  const vx = -uz, vz = ux;
  return [
    [cx - ux * halfAlong - vx * halfAcross, cz - uz * halfAlong - vz * halfAcross],
    [cx + ux * halfAlong - vx * halfAcross, cz + uz * halfAlong - vz * halfAcross],
    [cx + ux * halfAlong + vx * halfAcross, cz + uz * halfAlong + vz * halfAcross],
    [cx - ux * halfAlong + vx * halfAcross, cz - uz * halfAlong + vz * halfAcross],
  ];
}

export function pointInRing(x: number, z: number, ring: ReadonlyArray<XZ>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Split `total` into integer parts proportional to `weights` (largest remainder), each part >= minEach. */
export function apportion(total: number, weights: ReadonlyArray<number>, minEach = 1): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const w = weights.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  let sum = 0;
  for (const v of w) sum += v;
  const spare = Math.max(0, total - minEach * n);
  const exact = w.map((v) => (sum > 0 ? (v / sum) * spare : spare / n));
  const out = exact.map((v) => Math.floor(v) + minEach);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => ({ i, f: v - Math.floor(v) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) out[order[k]!.i]!++;
  return out;
}

/** Hex colour (0xrrggbb) to linear-ish [r, g, b] 0..1 triple in sRGB space (converted by the mesh builder). */
export function hexRgb(hex: number): [number, number, number] {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

/** three.js rotation.y (0 faces north / -z) for something facing along the direction (dx, dz). */
export function yawOf(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}
