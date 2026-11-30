// Pure geometry / hashing helpers for the POI layer (no three.js, no DOM).
import type { XZ } from '../../../shared/types.ts';

export const CHUNK_SIZE = 256;

/** FNV-1a hash of a string (plus an optional salt) mapped to [0, 1). Deterministic across runs and platforms. */
export function hash01(s: string, salt = 0): number {
  let h = (0x811c9dc5 ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function chunkCoord(v: number): number { return Math.floor(v / CHUNK_SIZE); }
export function chunkKey(x: number, z: number): string { return `${chunkCoord(x)},${chunkCoord(z)}`; }

export function pointInRing(x: number, z: number, ring: ReadonlyArray<XZ>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function ringArea(ring: ReadonlyArray<XZ>): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

/** Drops a duplicated closing vertex and consecutive duplicates. */
export function cleanRing(ring: ReadonlyArray<XZ>): XZ[] {
  const out: XZ[] = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.01) out.push([p[0], p[1]]);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.01) out.pop();
  }
  return out;
}

export function cleanLine(line: ReadonlyArray<XZ>): XZ[] {
  const out: XZ[] = [];
  for (const p of line) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.01) out.push([p[0], p[1]]);
  }
  return out;
}

export function cumulative(line: ReadonlyArray<XZ>): number[] {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  return cum;
}

/** Point and unit tangent at arc length s along a polyline (clamped to its ends). */
export function pointAt(line: ReadonlyArray<XZ>, cum: ReadonlyArray<number>, s: number, out: { x: number; z: number; tx: number; tz: number }): void {
  const n = line.length;
  let i = 1;
  while (i < n - 1 && cum[i] < s) i++;
  const a = line[i - 1], b = line[i];
  const seg = cum[i] - cum[i - 1] || 1;
  let t = (s - cum[i - 1]) / seg;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  out.x = a[0] + (b[0] - a[0]) * t;
  out.z = a[1] + (b[1] - a[1]) * t;
  out.tx = (b[0] - a[0]) / seg;
  out.tz = (b[1] - a[1]) / seg;
}

/** Resample a polyline so that consecutive points are at most `maxStep` apart (original vertices are kept). */
export function densify(line: ReadonlyArray<XZ>, maxStep: number): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < line.length; i++) {
    if (i > 0) {
      const a = line[i - 1], b = line[i];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxStep));
      for (let k = 1; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    out.push([line[i][0], line[i][1]]);
  }
  return out;
}

export interface Projection { s: number; lateral: number; dist: number }
/**
 * Project (x, z) on a polyline: arc length `s` of the closest point, signed lateral offset (+ = right of travel
 * direction when looking from above with z south, i.e. along the left-hand normal (tz, -tx)), and the distance.
 */
export function projectOnLine(line: ReadonlyArray<XZ>, cum: ReadonlyArray<number>, x: number, z: number, out: Projection): Projection {
  let best = Infinity;
  out.s = 0; out.lateral = 0; out.dist = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = line[i - 1][0], az = line[i - 1][1];
    const dx = line[i][0] - ax, dz = line[i][1] - az;
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-9) continue;
    let t = ((x - ax) * dx + (z - az) * dz) / l2;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const px = ax + dx * t, pz = az + dz * t;
    const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d2 < best) {
      best = d2;
      const l = Math.sqrt(l2);
      out.s = cum[i - 1] + t * l;
      out.lateral = ((x - ax) * dz - (z - az) * dx) / l;
      out.dist = Math.sqrt(d2);
    }
  }
  return out;
}

export interface OrientedBox { cx: number; cz: number; ux: number; uz: number; halfL: number; halfW: number }
/** Minimum-area oriented bounding box of a ring. (ux, uz) is the unit direction of the LONG side; the short axis is (-uz, ux). */
export function orientedBox(ring: ReadonlyArray<XZ>): OrientedBox {
  let best: OrientedBox = { cx: 0, cz: 0, ux: 1, uz: 0, halfL: 0, halfW: 0 };
  let bestArea = Infinity;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of ring) {
      const u = p[0] * ux + p[1] * uz, v = -p[0] * uz + p[1] * ux;
      if (u < minU) minU = u; if (u > maxU) maxU = u;
      if (v < minV) minV = v; if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea - 1e-9) {
      bestArea = area;
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      const cx = cu * ux - cv * uz, cz = cu * uz + cv * ux;
      const hu = (maxU - minU) / 2, hv = (maxV - minV) / 2;
      best = hu >= hv ? { cx, cz, ux, uz, halfL: hu, halfW: hv } : { cx, cz, ux: -uz, uz: ux, halfL: hv, halfW: hu };
    }
  }
  return best;
}

/** Yaw (three.js rotation.y, 0 = facing north / -z) whose forward vector (-sin, -cos) points along (dx, dz). */
export function yawToward(dx: number, dz: number): number { return Math.atan2(-dx, -dz); }

export interface PathLike { points: ReadonlyArray<XZ> }
export interface NearestPath { dist: number; px: number; pz: number; tx: number; tz: number }

/** Uniform-grid index over path / road segments for "which way does the nearest path run" queries. */
export class PathIndex {
  private cells = new Map<number, number[]>();
  private segs: number[] = [];   // ax, az, bx, bz per segment
  private readonly cell: number;
  constructor(paths: ReadonlyArray<PathLike>, cell = 16) {
    this.cell = cell;
    for (const p of paths) {
      for (let i = 1; i < p.points.length; i++) {
        const a = p.points[i - 1], b = p.points[i];
        const idx = this.segs.length / 4;
        this.segs.push(a[0], a[1], b[0], b[1]);
        const x0 = Math.floor(Math.min(a[0], b[0]) / cell), x1 = Math.floor(Math.max(a[0], b[0]) / cell);
        const z0 = Math.floor(Math.min(a[1], b[1]) / cell), z1 = Math.floor(Math.max(a[1], b[1]) / cell);
        for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
          const k = this.key(cx, cz);
          const list = this.cells.get(k);
          if (list) list.push(idx); else this.cells.set(k, [idx]);
        }
      }
    }
  }
  private key(cx: number, cz: number): number { return (cx + 4096) * 8192 + (cz + 4096); }
  get size(): number { return this.segs.length / 4; }

  /** Nearest point on any indexed segment within maxDist (<= 2 cells), or null. */
  nearest(x: number, z: number, maxDist: number): NearestPath | null {
    const c = this.cell, r = Math.ceil(maxDist / c);
    const cx0 = Math.floor(x / c), cz0 = Math.floor(z / c);
    let best = maxDist * maxDist, found: NearestPath | null = null;
    for (let cx = cx0 - r; cx <= cx0 + r; cx++) for (let cz = cz0 - r; cz <= cz0 + r; cz++) {
      const list = this.cells.get(this.key(cx, cz));
      if (!list) continue;
      for (const idx of list) {
        const ax = this.segs[idx * 4], az = this.segs[idx * 4 + 1];
        const dx = this.segs[idx * 4 + 2] - ax, dz = this.segs[idx * 4 + 3] - az;
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-9) continue;
        let t = ((x - ax) * dx + (z - az) * dz) / l2;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        const px = ax + dx * t, pz = az + dz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < best) {
          best = d2;
          const l = Math.sqrt(l2);
          found = { dist: Math.sqrt(d2), px, pz, tx: dx / l, tz: dz / l };
        }
      }
    }
    return found;
  }
}

/** Lower-case, strip diacritics and punctuation, collapse whitespace. */
export function normalizeText(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’`]/g, '').replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
