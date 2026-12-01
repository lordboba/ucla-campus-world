// Pure 2D maths shared by the sports-venue landmarks (no three.js, no DOM): frames, ring queries and the
// least-squares fits that recover a stadium's ideal shape (ellipse / circle arcs) from its OSM outline.
import type { XZ } from '../../../shared/types.ts';

/**
 * Rigid 2D frame: local (u, v) -> zone (x, z). With ux = 1, uz = 0 the frame is the identity
 * (u east, v south). Always a pure rotation + translation, so handedness and lengths are preserved.
 */
export class Frame {
  readonly ox: number; readonly oz: number; readonly ux: number; readonly uz: number;
  constructor(ox: number, oz: number, ux = 1, uz = 0) {
    const l = Math.hypot(ux, uz) || 1;
    this.ox = ox; this.oz = oz; this.ux = ux / l; this.uz = uz / l;
  }
  /** Frame whose -v axis ("forward") points along three.js yaw (0 = north, positive turns towards west). */
  static fromYaw(ox: number, oz: number, yaw: number): Frame { return new Frame(ox, oz, Math.cos(yaw), -Math.sin(yaw)); }
  x(u: number, v: number): number { return this.ox + u * this.ux - v * this.uz; }
  z(u: number, v: number): number { return this.oz + u * this.uz + v * this.ux; }
  u(x: number, z: number): number { return (x - this.ox) * this.ux + (z - this.oz) * this.uz; }
  v(x: number, z: number): number { return -(x - this.ox) * this.uz + (z - this.oz) * this.ux; }
  toZone(u: number, v: number): XZ { return [this.x(u, v), this.z(u, v)]; }
  toLocal(x: number, z: number): XZ { return [this.u(x, z), this.v(x, z)]; }
  /** three.js rotation.y of an object whose local -z should point along the frame's -v axis. */
  get yaw(): number { return Math.atan2(-this.uz, this.ux); }
}

export function pointInRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** The ring itself when it has at least `min` points and every coordinate is finite; null otherwise (bad data -> use defaults). */
export function finiteRing<T extends readonly XZ[]>(ring: T | null | undefined, min = 3): T | null {
  if (!ring || ring.length < min) return null;
  for (const p of ring) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
  return ring;
}

export interface BBox2 { minX: number; maxX: number; minZ: number; maxZ: number; }
export function ringBBox(ring: readonly XZ[]): BBox2 {
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const p of ring) {
    if (p[0] < b.minX) b.minX = p[0]; if (p[0] > b.maxX) b.maxX = p[0];
    if (p[1] < b.minZ) b.minZ = p[1]; if (p[1] > b.maxZ) b.maxZ = p[1];
  }
  return b;
}

/** Area-weighted centroid of a simple ring (falls back to the vertex mean for degenerate rings). */
export function ringCentroid(ring: readonly XZ[]): XZ {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += f; cx += (ring[j][0] + ring[i][0]) * f; cz += (ring[j][1] + ring[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sz = 0;
    for (const p of ring) { sx += p[0]; sz += p[1]; }
    return [sx / Math.max(1, ring.length), sz / Math.max(1, ring.length)];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

/** Shortest distance from a point to the ring's boundary. */
export function distToRing(x: number, z: number, ring: readonly XZ[]): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0], az = ring[j][1], bx = ring[i][0], bz = ring[i][1];
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - ax - t * dx, z - az - t * dz);
    if (d < best) best = d;
  }
  return best;
}

/** Unit direction of the largest-variance axis of a point set (sign normalised so that z >= 0, i.e. "south-ish"). */
export function principalAxis(points: readonly XZ[]): XZ {
  let mx = 0, mz = 0;
  for (const p of points) { mx += p[0]; mz += p[1]; }
  mx /= points.length; mz /= points.length;
  let sxx = 0, szz = 0, sxz = 0;
  for (const p of points) { const dx = p[0] - mx, dz = p[1] - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
  const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  let ax = Math.cos(ang), az = Math.sin(ang);
  if (az < 0 || (az === 0 && ax < 0)) { ax = -ax; az = -az; }
  return [ax, az];
}

/** Solve the n x n linear system A x = b (Gaussian elimination with partial pivoting); null when singular. */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

export interface CircleFit { cx: number; cz: number; r: number; rms: number; used: number; }

/** Algebraic (Kasa) least-squares circle through >= 3 points. */
export function fitCircle(points: readonly XZ[]): CircleFit | null {
  if (points.length < 3) return null;
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const [x, z] of points) {
    const w = x * x + z * z, row = [x, z, 1];
    for (let i = 0; i < 3; i++) { b[i] += row[i] * w; for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j]; }
  }
  const s = solveLinear(A, b);
  if (!s) return null;
  const cx = s[0] / 2, cz = s[1] / 2, r2 = s[2] + cx * cx + cz * cz;
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2);
  let e = 0;
  for (const [x, z] of points) { const d = Math.hypot(x - cx, z - cz) - r; e += d * d; }
  return { cx, cz, r, rms: Math.sqrt(e / points.length), used: points.length };
}

/** Circle fit that repeatedly drops the worst outlier until every residual is below `tol` (or `minPoints` remain). */
export function fitCircleTrimmed(points: readonly XZ[], tol: number, minPoints = 5): CircleFit | null {
  let pts = points.slice();
  let fit = fitCircle(pts);
  while (fit && pts.length > minPoints) {
    let worst = -1, wd = tol;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.abs(Math.hypot(pts[i][0] - fit.cx, pts[i][1] - fit.cz) - fit.r);
      if (d > wd) { wd = d; worst = i; }
    }
    if (worst < 0) break;
    pts = pts.filter((_, i) => i !== worst);
    fit = fitCircle(pts);
  }
  return fit;
}

export interface EllipseFit { a: number; b: number; used: number; }

/**
 * Least-squares semi-axes (a along u, b along v) of an origin-centred, axis-aligned ellipse through local
 * points, iteratively discarding outliers (press-box bumps, tunnel notches) whose normalised radius
 * deviates by more than `tol`.
 */
export function fitCentredEllipse(points: readonly XZ[], tol = 0.06): EllipseFit | null {
  let pts = points.slice();
  let out: EllipseFit | null = null;
  for (let iter = 0; iter < 12 && pts.length >= 4; iter++) {
    let s11 = 0, s12 = 0, s22 = 0, b1 = 0, b2 = 0;
    for (const [u, v] of pts) { const p = u * u, q = v * v; s11 += p * p; s12 += p * q; s22 += q * q; b1 += p; b2 += q; }
    const s = solveLinear([[s11, s12], [s12, s22]], [b1, b2]);
    if (!s || !(s[0] > 0) || !(s[1] > 0)) return out;
    const a = 1 / Math.sqrt(s[0]), b = 1 / Math.sqrt(s[1]);
    out = { a, b, used: pts.length };
    const keep = pts.filter(([u, v]) => Math.abs(Math.hypot(u / a, v / b) - 1) <= tol);
    if (keep.length === pts.length || keep.length < Math.max(4, points.length * 0.5)) break;
    pts = keep;
  }
  return out;
}

export interface SuperellipseFit { a: number; b: number; n: number; }

/**
 * Fit an origin-centred, axis-aligned superellipse |u/a|^n + |v/b|^n = 1 to local outline points. The
 * semi-axes are medians of the points near each axis (robust against bumps and notches); the exponent is
 * scanned over [nMin, nMax] to best match the remaining "corner" points (2 = ellipse, larger = boxier).
 */
export function fitSuperellipse(points: readonly XZ[], nMin = 2, nMax = 6): SuperellipseFit | null {
  if (points.length < 8) return null;
  let um = 0, vm = 0;
  for (const [u, v] of points) { if (Math.abs(u) > um) um = Math.abs(u); if (Math.abs(v) > vm) vm = Math.abs(v); }
  const median = (xs: number[]): number => { xs.sort((p, q) => p - q); return xs.length ? xs[Math.floor(xs.length / 2)] : NaN; };
  const a = median(points.filter(p => Math.abs(p[1]) < vm * 0.3).map(p => Math.abs(p[0])));
  const b = median(points.filter(p => Math.abs(p[0]) < um * 0.3).map(p => Math.abs(p[1])));
  if (!(a > 0) || !(b > 0)) return null;
  const corner = points.filter(p => Math.abs(p[0]) > a * 0.45 && Math.abs(p[1]) > b * 0.45);
  let best = 2, be = Infinity;
  if (corner.length >= 4) {
    for (let n = nMin; n <= nMax + 1e-9; n += 0.05) {
      const errs = corner.map(([u, v]) => Math.abs(Math.pow(Math.pow(Math.abs(u) / a, n) + Math.pow(Math.abs(v) / b, n), 1 / n) - 1));
      const e = median(errs);
      if (e < be) { be = e; best = n; }
    }
  }
  return { a, b, n: Math.round(best * 100) / 100 };
}

/** Deterministic 0..1 hash of an integer (for per-section variety without Math.random). */
export function hash01(n: number): number {
  let t = (n + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const FT = 0.3048;
export const YD = 0.9144;
export function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }
