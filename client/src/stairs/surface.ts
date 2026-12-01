// Walkable height function and rail collision of StairSpecs. Pure (no three.js).
//   * stairSurfaceAt(spec, x, z): tread / landing / ramp height when (x, z) is on the flight, else undefined. The ends
//     are open (nothing beyond them is claimed, no wall across them); the sides are open unless railed.
//   * railSolids(spec): one thin prism per railed side and flight / landing piece, standing from below the treads to
//     rail height, stopping RAIL_END_GAP short of both ends so the entry diagonals stay free.
//   * StairIndex: grid over many specs; surfaceAt(x, z, fromY) = highest reachable surface (<= fromY + stepUp).
import type { XZ } from '../../../shared/types.ts';
import { nosingAtS, pointAt, rampHeightAtS, stairHeightAtS, type StairSpec } from './spec.ts';

export const RAIL_HEIGHT = 0.9;
export const RAIL_INSET = 0.08;
export const RAIL_THICK = 0.12;
export const RAIL_END_GAP = 0.25;
export const MAX_STEP_UP = 0.6;

export interface Projection { s: number; lateral: number; dist: number }

/** Closest point of the run: arc length s, signed lateral offset (+ = right of the climbing direction), distance. */
export function project(spec: StairSpec, x: number, z: number, out: Projection = { s: 0, lateral: 0, dist: 0 }): Projection {
  let best = Infinity;
  const r = spec.run;
  for (let i = 1; i < r.length; i++) {
    const ax = r[i - 1][0], az = r[i - 1][1], dx = r[i][0] - ax, dz = r[i][1] - az;
    const l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const qx = ax + dx * t, qz = az + dz * t;
    const d = Math.hypot(x - qx, z - qz);
    if (d < best) {
      best = d;
      const l = Math.sqrt(l2);
      out.s = spec.cum[i - 1] + t * l;
      // right of the direction (dx, dz) in x-east / z-south coordinates: (-dz, dx)
      out.lateral = ((x - ax) * -dz + (z - az) * dx) / l;
      out.dist = d;
    }
  }
  return out;
}

const tmp: Projection = { s: 0, lateral: 0, dist: 0 };

/** Walkable surface of the flight at (x, z), or undefined when the point is not on it. */
export function stairSurfaceAt(spec: StairSpec, x: number, z: number): number | undefined {
  project(spec, x, z, tmp);
  const hw = spec.width / 2;
  if (tmp.dist > hw + 0.02) return undefined;
  // beyond the end caps the closest point is an end vertex and the offset is longitudinal: not on the flight
  if ((tmp.s <= 1e-6 || tmp.s >= spec.length - 1e-6) && Math.abs(Math.abs(tmp.lateral) - tmp.dist) > 0.02) return undefined;
  const rp = spec.ramp;
  if (rp && rp.width >= 0.6) {
    const edge = rp.side === 'right' ? tmp.lateral > hw - rp.width : tmp.lateral < -hw + rp.width;
    if (edge) return rampHeightAtS(spec, tmp.s);
  }
  return stairHeightAtS(spec, tmp.s);
}

export interface RailSolid { ring: XZ[]; bottom: number; top: number }

/** Lateral offsets of the railed lines (+ = right). */
export function railOffsets(spec: StairSpec): number[] {
  const hw = spec.width / 2 - RAIL_INSET, out: number[] = [];
  if (spec.railing.left) out.push(-hw);
  if (spec.railing.centre) out.push(0);
  if (spec.railing.right) out.push(hw);
  return out;
}

/**
 * Arc-length intervals with no rail: around each bend of the line, hw * tan(turn / 2) on both sides (where the inner
 * rail lines of the two legs would cross into the walkway), capped at 2 m; bends under ~10 degrees need none.
 */
export function railGaps(spec: Pick<StairSpec, 'run' | 'cum' | 'width'>): [number, number][] {
  const out: [number, number][] = [], hw = spec.width / 2;
  for (let i = 1; i < spec.run.length - 1; i++) {
    const a = spec.run[i - 1], b = spec.run[i], c = spec.run[i + 1];
    const t = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])));
    if (t < 0.17) continue;
    const d = Math.min(2, hw * Math.tan(Math.min(t, 2.6) / 2) + 0.1);
    out.push([spec.cum[i] - d, spec.cum[i] + d]);
  }
  return out;
}
export const inGap = (gaps: readonly [number, number][], a: number, b: number): boolean => gaps.some(([g0, g1]) => a < g1 && b > g0);

/** Arc-length pieces a rail is split into: each flight and each landing (so the prisms hug the pitch). */
export function railPieces(spec: StairSpec): [number, number][] {
  const cuts = new Set<number>([RAIL_END_GAP, spec.length - RAIL_END_GAP]);
  for (const f of spec.flights) { cuts.add(f.s0); cuts.add(f.s1); }
  for (const l of spec.landings) { cuts.add(l.s0); cuts.add(l.s1); }
  for (const c of spec.cum) cuts.add(c);   // bends of the line: a prism is a straight chord and must not cut a corner
  // long flights: pieces of at most 3 m so a prism's height range stays tight around the pitched rail
  const sorted = [...cuts].filter((s) => s >= RAIL_END_GAP - 1e-6 && s <= spec.length - RAIL_END_GAP + 1e-6).sort((a, b) => a - b);
  const out: [number, number][] = [];
  const gaps = railGaps(spec);
  for (const g of gaps) { if (g[0] > 0) sorted.push(g[0]); if (g[1] < spec.length) sorted.push(g[1]); }
  sorted.sort((x, y) => x - y);
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i];
    if (b - a < 0.05) continue;
    const n = Math.ceil((b - a) / 3);
    for (let k = 0; k < n; k++) { const p0 = a + ((b - a) * k) / n, p1 = a + ((b - a) * (k + 1)) / n; if (!inGap(gaps, p0 + 1e-3, p1 - 1e-3)) out.push([p0, p1]); }
  }
  return out;
}

/** Collision prisms of the railings (none for an unrailed flight). */
export function railSolids(spec: StairSpec): RailSolid[] {
  if (spec.length < 2 * RAIL_END_GAP + 0.2) return [];
  const out: RailSolid[] = [];
  const p = { x: 0, z: 0, tx: 1, tz: 0 }, q = { x: 0, z: 0, tx: 1, tz: 0 };
  for (const off of railOffsets(spec)) {
    for (const [a, b] of railPieces(spec)) {
      // just inside the piece: at a bend the end points must take THIS segment's tangent
      pointAt(spec.run, spec.cum, a + 1e-4, p); pointAt(spec.run, spec.cum, b - 1e-4, q);
      const h = RAIL_THICK / 2;
      // right normal of the tangent: (-tz, tx)
      const ring: XZ[] = [
        [p.x - p.tz * (off - h), p.z + p.tx * (off - h)], [q.x - q.tz * (off - h), q.z + q.tx * (off - h)],
        [q.x - q.tz * (off + h), q.z + q.tx * (off + h)], [p.x - p.tz * (off + h), p.z + p.tx * (off + h)],
      ];
      const ya = nosingAtS(spec, a), yb = nosingAtS(spec, b);
      out.push({ ring, bottom: Math.min(ya, yb) - 0.6, top: Math.max(ya, yb) + RAIL_HEIGHT });
    }
  }
  return out;
}

/** Grid over specs: surfaceAt returns the highest flight surface under (x, z) reachable from fromY. */
export class StairIndex {
  readonly specs: StairSpec[] = [];
  private cells = new Map<number, StairSpec[]>();
  private readonly cell = 16;
  private key(cx: number, cz: number): number { return (cx + 4096) * 8192 + (cz + 4096); }

  add(spec: StairSpec): void {
    this.specs.push(spec);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of spec.run) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const m = spec.width / 2 + 0.1;
    for (let cx = Math.floor((minX - m) / this.cell); cx <= Math.floor((maxX + m) / this.cell); cx++) {
      for (let cz = Math.floor((minZ - m) / this.cell); cz <= Math.floor((maxZ + m) / this.cell); cz++) {
        const k = this.key(cx, cz), l = this.cells.get(k);
        if (l) l.push(spec); else this.cells.set(k, [spec]);
      }
    }
  }

  surfaceAt(x: number, z: number, fromY?: number, stepUp = MAX_STEP_UP): number | undefined {
    const list = this.cells.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!list) return undefined;
    const limit = fromY === undefined ? Infinity : fromY + stepUp;
    let best: number | undefined;
    for (const s of list) {
      const y = stairSurfaceAt(s, x, z);
      if (y !== undefined && y <= limit && (best === undefined || y > best)) best = y;
    }
    return best;
  }

  /** The flight under (x, z), if any (for tests / debug). */
  specAt(x: number, z: number): StairSpec | undefined {
    const list = this.cells.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    return list?.find((s) => stairSurfaceAt(s, x, z) !== undefined);
  }
}
