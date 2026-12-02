// STRAUS STADIUM (zone 'ucla', building way/188532291): the stadium of the Los Angeles Tennis Center. The OSM outline
// is a U of stands round three courts (the courts lie in its notch, open to the east path); the ground behind the
// west and north stands is 8-11 m above the courts, the south stand backs onto the plaza at court level.
//
// Built from that outline and the courts' level pad (world/courts.ts) — nothing positioned by hand:
//   * the INNER BOX is the notch: the pad's rectangle grown on its west, north and south sides until it meets the
//     outline; the east side is open (the courts' way in from the path);
//   * SEATING: concentric rows round the inner box (Chebyshev distance d from it): a FRONT_D walkway behind a
//     FRONT-high wall, then rows ROW_D deep rising ROW_H each, up to `rows` (chosen so the top meets the hillside
//     behind the stands), then a level concourse out to the outline. Seat benches on every row; every AISLE_EVERY
//     metres along each stand an aisle with half-steps, walked as a ramp from the court up to the concourse;
//   * WALKING (surfaceAt): rows and concourse as their heights (a 42 cm row is a step anybody climbs; the 1.1 m front
//     wall is not: from the court the stands are reached by the aisles), aisles as ramps;
//   * PORTALS: where a mapped flight or footway reaches the back of a stand (the south plaza's steps), a PORTAL_W slot
//     is cut through it at court level;
//     where one arrives up on the hillside behind the west / north stands, a BRIDGE deck crosses the trench along
//     their backs onto the concourse;
//   * COLLISION (solids): a rail along the back of the stands wherever the ground outside is more than a step below
//     the concourse (where it is not, the hillside path walks straight in: the west entrances).
// Supersedes the generated lidar model (landmarks/gen/straus_stadium.*, left unedited): landmarks/supersede.ts
// PROCEDURAL_SUPERSEDES.
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { GeomBuilder } from '../world/geomBuilder.ts';
import { pointInRing } from '../world/landmarks.ts';
import { padCorners, type CourtPad } from '../world/courts.ts';
import type { LandmarkModel, LandmarkSolid } from './types.ts';

export const STRAUS_ID = 'straus-stadium';
export const STRAUS_BUILDING_ID = 'way/188532291';

/** Walkway behind the court-side wall (m deep, m high), seating rows (m deep, m rise), aisle spacing / width (m). */
export const FRONT_D = 1.5, FRONT = 1.1, ROW_D = 0.85, ROW_H = 0.42, AISLE_EVERY = 12, AISLE_W = 1.4;
/** Row count limits; the back rail's height over the concourse (m). */
const MIN_ROWS = 6, MAX_ROWS = 24, RAIL_H = 1.1;
/** Sampling step along the stands (m). */
const STEP = 0.5;

/** The notch the courts sit in: x from x0 east (open), z from z0 to z1. */
export interface InnerBox { x0: number; z0: number; z1: number }
export type Side = 'west' | 'north' | 'south';

export interface StrausLayout {
  ring: XZ[];
  inner: InnerBox;
  rows: number;
  /** Aisle centres along each stand (z for the west stand, x for the north / south stands). */
  aisles: Record<Side, number[]>;
  /** Back rail runs (outline stretches where the ground outside is more than a step below the stands). */
  rails: Array<[XZ, XZ]>;
  /** Entrances cut through a stand at court level, where a mapped flight or path enters the outline from behind it. */
  portals: Array<{ side: Side; along: number }>;
  /** Decks from the concourse over the trench behind a stand to the hillside, where a mapped way arrives up there. */
  bridges: Array<{ side: Side; along: number; at: XZ; len: number; y: number }>;
}
/** Width of a portal through the stands (m). */
export const PORTAL_W = 2.4;

/** Chebyshev distance from the inner box (east side open); negative inside it. */
export function innerDistance(b: InnerBox, x: number, z: number): number {
  return Math.max(b.x0 - x, b.z0 - z, z - b.z1);
}
/** The stand a point belongs to (the side of the inner box it is furthest out from). */
export function sideOf(b: InnerBox, x: number, z: number): Side {
  const w = b.x0 - x, n = b.z0 - z, s = z - b.z1;
  return w >= n && w >= s ? 'west' : n >= s ? 'north' : 'south';
}

/** Height of the top of the seating (the concourse) above the courts. */
export const topOf = (rows: number): number => FRONT + rows * ROW_H;

/** Seat-row height at distance d from the inner box (no aisle): walkway, rows, concourse. */
export function rowHeight(d: number, rows: number): number {
  if (d < FRONT_D) return FRONT;
  const k = Math.floor((d - FRONT_D) / ROW_D);
  return k >= rows ? topOf(rows) : FRONT + (k + 1) * ROW_H;
}
/** Aisle ramp height at distance d: from the court (0) up the front wall over FRONT_D, then one ROW_H per ROW_D. */
export function aisleHeight(d: number, rows: number): number {
  if (d < FRONT_D) return (FRONT * Math.max(0, d)) / FRONT_D;
  return Math.min(topOf(rows), FRONT + ((d - FRONT_D) / ROW_D) * ROW_H);
}

/**
 * The notch round a court pad: the pad's axis-aligned box grown west, north and south until each side meets the
 * outline (the east side stays open). Null when the pad is not in a notch of the outline on those three sides.
 */
export function innerBoxFor(ring: ReadonlyArray<XZ>, padCorners: ReadonlyArray<XZ>): InnerBox | null {
  const xs = padCorners.map((p) => p[0]), zs = padCorners.map((p) => p[1]);
  let x0 = Math.min(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const x1 = Math.max(...xs), zm = (z0 + z1) / 2, xm = (x0 + Math.min(x1, x0 + 20)) / 2;
  const grow = (at: (t: number) => XZ, limit = 15): number | null => {
    for (let t = 0; t <= limit; t += 0.1) { const p = at(t); if (pointInRing(ring, p[0], p[1])) return t; }
    return null;
  };
  const w = grow((t) => [x0 - t, zm]), n = grow((t) => [xm, z0 - t]), s = grow((t) => [xm, z1 + t]);
  if (w === null || n === null || s === null) return null;
  x0 -= w; z0 -= n; z1 += s;
  return { x0, z0, z1 };
}

/** The stadium court pad of the outline (world/courts.ts CourtPad.stadium) and the notch round it; null when none. */
export function strausSite(ring: ReadonlyArray<XZ>, pads: ReadonlyArray<CourtPad>): { pad: CourtPad; inner: InnerBox } | null {
  const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  for (const pad of pads) {
    if (!pad.stadium || pad.c[0] < Math.min(...xs) || pad.c[0] > Math.max(...xs) || pad.c[1] < Math.min(...zs) || pad.c[1] > Math.max(...zs)) continue;
    const inner = innerBoxFor(ring, padCorners(pad));
    if (inner) return { pad, inner };
  }
  return null;
}

/** Lay the stands out: row count from the ground behind them, aisles, back rails. `ground`: terrain above the courts. */
export function strausLayout(ring: ReadonlyArray<XZ>, inner: InnerBox, ground: (x: number, z: number) => number, entries: ReadonlyArray<ReadonlyArray<XZ>> = []): StrausLayout {
  // the ground just outside the outline, all round the backs of the stands: right behind (g, for the rails) and the
  // highest within 6 m (far: the hillside the west and north stands are dug into, beyond a trench along their backs)
  const outside: Array<{ a: XZ; b: XZ; g: number; far: number; side: Side; edge: number }> = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.1) continue;
    let nx = (b[1] - a[1]) / len, nz = -(b[0] - a[0]) / len;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (pointInRing(ring, mx + nx * 0.5, mz + nz * 0.5)) { nx = -nx; nz = -nz; }   // outward
    const n = Math.max(1, Math.ceil(len / 0.5));
    for (let k = 0; k < n; k++) {
      const p: XZ = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], q: XZ = [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n];
      const mx2 = (p[0] + q[0]) / 2, mz2 = (p[1] + q[1]) / 2;
      // only the backs of the stands (not the edges facing the courts or the open east ends)
      if (innerDistance(inner, mx2, mz2) < FRONT_D + 2) continue;
      const g = ground(mx2 + nx * 2.5, mz2 + nz * 2.5), far = Math.max(g, ground(mx2 + nx * 4, mz2 + nz * 4), ground(mx2 + nx * 6, mz2 + nz * 6));
      outside.push({ a: p, b: q, g, far, side: sideOf(inner, mx2, mz2), edge: i });
    }
  }
  // rows: the top meets the ground behind the stand that backs onto the highest ground (the median along each back)
  let hi = 0;
  for (const side of ['west', 'north', 'south'] as Side[]) {
    const gs = outside.filter((o) => o.side === side).map((o) => o.far).sort((p, q) => p - q);
    if (gs.length) hi = Math.max(hi, gs[gs.length >> 1]);
  }
  const rows = Math.max(MIN_ROWS, Math.min(MAX_ROWS, Math.round((hi - FRONT) / ROW_H)));

  // entries: where a mapped way (an outdoor flight, a footway) arrives at the back of a stand from outside — a point of
  // it within 2.5 m of the outline whose neighbour along the way is further out (not a path running along the stand),
  // on a straight stretch of the stand (a corner has no straight way through to the courts). Ground behind at court
  // level: a PORTAL through the stand; ground behind at the concourse (beyond the trench): a BRIDGE onto it.
  const portals: StrausLayout['portals'] = [], bridges: StrausLayout['bridges'] = [];
  const outOf = (p: XZ): number => (pointInRing(ring, p[0], p[1]) ? -ringDistance(ring, p[0], p[1]) : ringDistance(ring, p[0], p[1]));
  const normal: Record<Side, XZ> = { west: [-1, 0], north: [0, -1], south: [0, 1] };
  for (const line of entries) {
    for (let i = 0; i < line.length; i++) {
      const p = line[i], nb = [line[i - 1], line[i + 1]].filter(Boolean);
      if (innerDistance(inner, p[0], p[1]) < FRONT_D + 2 || Math.abs(outOf(p)) > 2.5 || !nb.some((q) => outOf(q) > outOf(p) + 1.5)) continue;
      const side = sideOf(inner, p[0], p[1]), along = side === 'west' ? p[1] : p[0];
      const straight = side === 'west' ? along >= inner.z0 + PORTAL_W && along <= inner.z1 - PORTAL_W : along >= inner.x0 + PORTAL_W;
      if (!straight || [...portals, ...bridges].some((q) => q.side === side && Math.abs(q.along - along) < PORTAL_W * 1.5)) continue;
      // the outline's edge on this line, straight out from the courts
      const n = normal[side];
      let e: XZ = [p[0], p[1]];
      for (let t = -6; t <= 6; t += 0.1) { const q: XZ = [p[0] + n[0] * t, p[1] + n[1] * t]; if (!pointInRing(ring, q[0], q[1]) && innerDistance(inner, q[0], q[1]) > 0) { e = q; break; } }
      const far = Math.max(...[2.5, 4, 6].map((t) => ground(e[0] + n[0] * t, e[1] + n[1] * t)));
      const top = rowHeight(innerDistance(inner, e[0] - n[0] * 0.5, e[1] - n[1] * 0.5), rows);
      if (far < 1.5) { portals.push({ side, along }); continue; }
      if (far < top - 1.5) continue;
      let len = 0;
      for (let t = 0.5; t <= 10; t += 0.25) if (ground(e[0] + n[0] * t, e[1] + n[1] * t) >= top - 0.3) { len = t + 0.6; break; }
      if (len) bridges.push({ side, along, at: e, len, y: top });
    }
  }
  // (a rail segment is left out only where it lies wholly within a portal or a bridge's deck: no gap beside the deck)
  const opening = (mx: number, mz: number): boolean => inPortal(portals, inner, mx, mz, 0.5) || bridges.some((q) => q.side === sideOf(inner, mx, mz) && Math.abs((q.side === 'west' ? mz : mx) - q.along) <= PORTAL_W / 2 - 0.25);
  const rails: Array<[XZ, XZ]> = [];
  let lastEdge = -1;
  for (const o of outside) {
    const mx = (o.a[0] + o.b[0]) / 2, mz = (o.a[1] + o.b[1]) / 2, top = rowHeight(innerDistance(inner, mx, mz) - 0.3, rows);
    if (o.g < top - 0.9 && !opening(mx, mz)) {
      // (one run per straight stretch of one outline edge)
      const last = rails[rails.length - 1];
      if (last && lastEdge === o.edge && Math.hypot(last[1][0] - o.a[0], last[1][1] - o.a[1]) < 1e-6) last[1] = o.b; else rails.push([o.a, o.b]);
      lastEdge = o.edge;
    } else lastEdge = -1;
  }
  // aisles: every AISLE_EVERY m along each stand's court-side edge (its own east end for the north / south stands)
  const spread = (lo: number, hi2: number): number[] => {
    const n = Math.max(1, Math.round((hi2 - lo) / AISLE_EVERY)), out: number[] = [];
    for (let i = 0; i < n; i++) out.push(lo + ((hi2 - lo) * (i + 0.5)) / n);
    return out;
  };
  const eastEnd = (z: number): number => { let e = inner.x0; for (let x = inner.x0; x < inner.x0 + 400; x += STEP) { if (pointInRing(ring, x, z)) e = x; else if (x - e > 5) break; } return e; };
  const aisles: Record<Side, number[]> = { west: spread(inner.z0, inner.z1), north: spread(inner.x0, eastEnd(inner.z0 - FRONT_D - 0.5)), south: spread(inner.x0, eastEnd(inner.z1 + FRONT_D + 0.5)) };
  // the aisle nearest a bridge runs straight up to it
  for (const b of bridges) {
    const list = aisles[b.side], i = list.reduce((best, a, k) => (Math.abs(a - b.along) < Math.abs(list[best] - b.along) ? k : best), 0);
    if (list.length && Math.abs(list[i] - b.along) < AISLE_EVERY / 2) list[i] = b.along;
  }
  return { ring: ring.map((p) => [p[0], p[1]] as XZ), inner, rows, rails, portals, bridges, aisles };
}

/** Distance (m) from (x, z) to the outline's edges. */
function ringDistance(ring: ReadonlyArray<XZ>, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
    best = Math.min(best, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return best;
}

/** Is (x, z) in a portal through its stand (grown by `grow` m)? */
function inPortal(portals: StrausLayout['portals'], inner: InnerBox, x: number, z: number, grow = 0): boolean {
  const side = sideOf(inner, x, z), along = side === 'west' ? z : x;
  return portals.some((p) => p.side === side && Math.abs(along - p.along) <= PORTAL_W / 2 + grow);
}

/** Is (x, z) in an aisle of its stand? */
function inAisle(L: StrausLayout, x: number, z: number): boolean {
  const side = sideOf(L.inner, x, z), along = side === 'west' ? z : x;
  return L.aisles[side].some((a) => Math.abs(along - a) <= AISLE_W / 2);
}

/** Walking height above the courts on the stands at (x, z); undefined off them (the courts, outside the outline). */
export function strausSurface(L: StrausLayout, x: number, z: number): number | undefined {
  for (const b of L.bridges) {
    const n = b.side === 'west' ? [-1, 0] : b.side === 'north' ? [0, -1] : [0, 1];
    const s = (x - b.at[0]) * n[0] + (z - b.at[1]) * n[1], l = (b.side === 'west' ? z : x) - b.along;
    if (s >= -0.6 && s <= b.len && Math.abs(l) <= PORTAL_W / 2) return b.y;
  }
  const d = innerDistance(L.inner, x, z);
  if (d < 0 || !pointInRing(L.ring, x, z) || inPortal(L.portals, L.inner, x, z)) return undefined;
  return inAisle(L, x, z) ? aisleHeight(d, L.rows) : rowHeight(d, L.rows);
}

/** Collision of the stands: the back rails (thin walls from the ground to RAIL_H over the stands). */
export function strausSolids(L: StrausLayout): LandmarkSolid[] {
  const out: LandmarkSolid[] = [];
  // the bridges' side rails: nobody falls off a deck into the trench
  for (const br of L.bridges) {
    const n: XZ = br.side === 'west' ? [-1, 0] : br.side === 'north' ? [0, -1] : [0, 1], t: XZ = [-n[1], n[0]];
    for (const sg of [-1, 1]) {
      const o = (PORTAL_W / 2 + 0.06) * sg, a: XZ = [br.at[0] + t[0] * o - n[0] * 0.6, br.at[1] + t[1] * o - n[1] * 0.6], b: XZ = [br.at[0] + t[0] * o + n[0] * br.len, br.at[1] + t[1] * o + n[1] * br.len];
      const w: XZ = [t[0] * 0.06, t[1] * 0.06];
      out.push({ ring: [[a[0] + w[0], a[1] + w[1]], [b[0] + w[0], b[1] + w[1]], [b[0] - w[0], b[1] - w[1]], [a[0] - w[0], a[1] - w[1]]], bottom: -1, top: br.y + RAIL_H });
    }
  }
  return [...out, ...L.rails.map(([a, b]) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = (-dz / l) * 0.12, nz = (dx / l) * 0.12;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    const top = rowHeight(innerDistance(L.inner, mx, mz) - 0.3, L.rows) + RAIL_H;
    return { ring: [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]] as XZ[], bottom: -1, top };
  })];
}

/** One stand's strip of a distance band [d0, d1): axis-aligned boxes along it, clipped to the outline. */
function strips(L: StrausLayout, d0: number, d1: number): Array<{ x0: number; x1: number; z0: number; z1: number; side: Side }> {
  const { inner: b, ring } = L, out: Array<{ x0: number; x1: number; z0: number; z1: number; side: Side }> = [];
  const xs = ring.map((p) => p[0]), xMax = Math.max(...xs);
  const zs = ring.map((p) => p[1]), zMin = Math.min(...zs), zMax = Math.max(...zs);
  const run = (side: Side, lo: number, hi: number, at: (t: number) => XZ, box: (t0: number, t1: number) => { x0: number; x1: number; z0: number; z1: number }): void => {
    let start: number | null = null;
    for (let t = lo; t <= hi + 1e-6; t += STEP) {
      const p = at(Math.min(t + STEP / 2, hi)), inside = t < hi && pointInRing(ring, p[0], p[1]) && !L.portals.some((q) => q.side === side && Math.abs(t + STEP / 2 - q.along) <= PORTAL_W / 2);
      if (inside && start === null) start = t;
      if (!inside && start !== null) { out.push({ ...box(start, Math.min(t, hi)), side }); start = null; }
    }
    if (start !== null) out.push({ ...box(start, hi), side });     // (a run inside to its very end)
  };
  const mid = (d0 + d1) / 2;
  // west (corners included), north and south (from the west corner on, east to the end of the outline)
  run('west', Math.max(zMin, b.z0 - d1), Math.min(zMax, b.z1 + d1), (t) => [b.x0 - mid, t], (t0, t1) => ({ x0: b.x0 - d1, x1: b.x0 - d0, z0: t0, z1: t1 }));
  run('north', b.x0 - d0, xMax, (t) => [t, b.z0 - mid], (t0, t1) => ({ x0: t0, x1: t1, z0: b.z0 - d1, z1: b.z0 - d0 }));
  run('south', b.x0 - d0, xMax, (t) => [t, b.z1 + mid], (t0, t1) => ({ x0: t0, x1: t1, z0: b.z1 + d0, z1: b.z1 + d1 }));
  return out;
}

const CONCRETE = '#b8b2a6', WALL = '#8f8a80', SEAT = '#2f6fa8', SEAT_GOLD = '#d9b23a', RAIL = '#3a3f44';

export interface StrausInput {
  quality: QualityPreset; ring: XZ[]; inner: InnerBox; ground: (x: number, z: number) => number; buildingId?: string;
  /** Mapped ways that may enter the stands from behind (outdoor flights, footways): portals where they do. */
  entries?: ReadonlyArray<ReadonlyArray<XZ>>;
}

export function createStrausStadium(input: StrausInput): LandmarkModel & { layout: StrausLayout } {
  const L = strausLayout(input.ring, input.inner, input.ground, input.entries);
  const top = topOf(L.rows), xs = L.ring.map((p) => p[0]), zs = L.ring.map((p) => p[1]);
  const depth = Math.max(L.inner.x0 - Math.min(...xs), L.inner.z0 - Math.min(...zs), Math.max(...zs) - L.inner.z1) + 1;
  const gb = new GeomBuilder();
  const base = -1.2;                                   // blocks reach below the court level (the ground under the outline)
  const box = (s: { x0: number; x1: number; z0: number; z1: number }, y0: number, y1: number, color: string): void => {
    if (s.x1 - s.x0 < 0.05 || s.z1 - s.z0 < 0.05 || y1 - y0 < 0.01) return;
    gb.box((s.x0 + s.x1) / 2, 0, (s.z0 + s.z1) / 2, 0, 0, (y0 + y1) / 2, 0, s.x1 - s.x0, y1 - y0, s.z1 - s.z0, color);
  };
  // the court-side walkway and its wall
  for (const s of strips(L, 0, FRONT_D)) box(s, base, FRONT, CONCRETE);
  // rows, with a bench on the back half of each (blue, gold every fifth row); none in the aisles
  for (let k = 0; k < L.rows; k++) {
    const d0 = FRONT_D + k * ROW_D, d1 = d0 + ROW_D, h = FRONT + (k + 1) * ROW_H;
    for (const s of strips(L, d0, d1)) {
      box(s, base, h, CONCRETE);
      // benches: the band's back half, cut round the aisles
      const along0 = s.side === 'west' ? s.z0 : s.x0, along1 = s.side === 'west' ? s.z1 : s.x1;
      const cuts = [along0, ...L.aisles[s.side].filter((a) => a > along0 && a < along1).flatMap((a) => [a - AISLE_W / 2, a + AISLE_W / 2]), along1];
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const a0 = cuts[i], a1 = cuts[i + 1];
        if (a1 - a0 < 0.3) continue;
        const bd0 = d0 + ROW_D * 0.45, bd1 = d0 + ROW_D * 0.9;
        const bench = s.side === 'west' ? { x0: L.inner.x0 - bd1, x1: L.inner.x0 - bd0, z0: a0, z1: a1 }
          : s.side === 'north' ? { x0: a0, x1: a1, z0: L.inner.z0 - bd1, z1: L.inner.z0 - bd0 } : { x0: a0, x1: a1, z0: L.inner.z1 + bd0, z1: L.inner.z1 + bd1 };
        box(bench, h, h + 0.42, k % 5 === 4 ? SEAT_GOLD : SEAT);
      }
      // aisle half-steps (the stair between two rows)
      for (const a of L.aisles[s.side]) {
        if (a - AISLE_W / 2 < along0 || a + AISLE_W / 2 > along1) continue;
        const hd0 = d0, hd1 = d0 + ROW_D / 2;
        const st = s.side === 'west' ? { x0: L.inner.x0 - hd1, x1: L.inner.x0 - hd0, z0: a - AISLE_W / 2, z1: a + AISLE_W / 2 }
          : s.side === 'north' ? { x0: a - AISLE_W / 2, x1: a + AISLE_W / 2, z0: L.inner.z0 - hd1, z1: L.inner.z0 - hd0 } : { x0: a - AISLE_W / 2, x1: a + AISLE_W / 2, z0: L.inner.z1 + hd0, z1: L.inner.z1 + hd1 };
        box(st, h - ROW_H, h - ROW_H / 2, WALL);
      }
    }
  }
  // the aisles' entry steps up the front wall from the court
  for (const side of ['west', 'north', 'south'] as Side[]) {
    for (const a of L.aisles[side]) {
      for (let k = 0; k < 3; k++) {
        const d0 = (FRONT_D * k) / 3, d1 = (FRONT_D * (k + 1)) / 3, y = (FRONT * (k + 1)) / 3;
        const st = side === 'west' ? { x0: L.inner.x0 - d1, x1: L.inner.x0 - d0, z0: a - AISLE_W / 2, z1: a + AISLE_W / 2 }
          : side === 'north' ? { x0: a - AISLE_W / 2, x1: a + AISLE_W / 2, z0: L.inner.z0 - d1, z1: L.inner.z0 - d0 } : { x0: a - AISLE_W / 2, x1: a + AISLE_W / 2, z0: L.inner.z1 + d0, z1: L.inner.z1 + d1 };
        if (pointInRing(L.ring, (st.x0 + st.x1) / 2, (st.z0 + st.z1) / 2)) box(st, base, y + 0.01, WALL);
      }
    }
  }
  // the concourse out to the outline
  for (const s of strips(L, FRONT_D + L.rows * ROW_D, depth)) box(s, base, top, CONCRETE);
  // bridges: a deck over the trench, side rails along it
  for (const br of L.bridges) {
    const n: XZ = br.side === 'west' ? [-1, 0] : br.side === 'north' ? [0, -1] : [0, 1], t: XZ = [-n[1], n[0]];
    const c: XZ = [br.at[0] + n[0] * (br.len / 2 - 0.3), br.at[1] + n[1] * (br.len / 2 - 0.3)], yaw = Math.atan2(n[0], n[1]);
    gb.box(c[0], 0, c[1], yaw, 0, br.y - 0.2, 0, PORTAL_W, 0.4, br.len + 0.6, CONCRETE);
    for (const sg of [-1, 1]) {
      const r: XZ = [c[0] + t[0] * sg * (PORTAL_W / 2), c[1] + t[1] * sg * (PORTAL_W / 2)];
      gb.box(r[0], 0, r[1], yaw, 0, br.y + RAIL_H - 0.03, 0, 0.06, 0.06, br.len + 0.6, RAIL);
      for (let k = 0; k <= 3; k++) gb.box(r[0] + n[0] * ((k / 3 - 0.5) * br.len), 0, r[1] + n[1] * ((k / 3 - 0.5) * br.len), yaw, 0, br.y + RAIL_H / 2, 0, 0.05, RAIL_H, 0.05, RAIL);
    }
  }
  // back rails: posts and a top bar, plus the stands' back wall down to the ground outside
  for (const [a, b] of L.rails) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, h = rowHeight(innerDistance(L.inner, mx, mz) - 0.3, L.rows);
    gb.box(mx, 0, mz, yaw, 0, h + RAIL_H - 0.03, 0, 0.06, 0.06, len, RAIL);
    gb.box(mx, 0, mz, yaw, 0, h + RAIL_H / 2 - 0.25, 0, 0.04, 0.04, len, RAIL);
    for (let t = 0; t <= len; t += 2) gb.box(a[0] + ((b[0] - a[0]) * t) / len, 0, a[1] + ((b[1] - a[1]) * t) / len, yaw, 0, h + RAIL_H / 2, 0, 0.05, RAIL_H, 0.05, RAIL);
  }
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  const mesh = new THREE.Mesh(gb.build(), mat);
  mesh.name = 'straus:stands'; mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
  const group = new THREE.Group(); group.name = STRAUS_ID; group.add(mesh);
  // far stand-in: the stands as three blocks at their mean height
  const lowGroup = new THREE.Group(); lowGroup.name = `${STRAUS_ID}:low`;
  const lgb = new GeomBuilder();
  for (const s of strips(L, 0, depth)) if (s.x1 - s.x0 > 0.05 && s.z1 - s.z0 > 0.05) lgb.box((s.x0 + s.x1) / 2, 0, (s.z0 + s.z1) / 2, 0, 0, (base + top * 0.6) / 2, 0, s.x1 - s.x0, top * 0.6 - base, s.z1 - s.z0, CONCRETE);
  const lowMesh = new THREE.Mesh(lgb.build(), mat);
  lowMesh.matrixAutoUpdate = false; lowGroup.add(lowMesh);
  return {
    id: STRAUS_ID, name: 'Straus Stadium', group, lowGroup, lodDistance: 260, layout: L,
    solids: strausSolids(L),
    surfaceAt: (x, z) => strausSurface(L, x, z),
    grapplePoints: [],
    plaque: { pos: [L.inner.x0 + 4, 0, L.inner.z1 - 2], facing: Math.PI / 2 },
    replaces: input.buildingId ? [input.buildingId] : [STRAUS_BUILDING_ID],
    dispose: () => { mesh.geometry.dispose(); lowMesh.geometry.dispose(); mat.dispose(); },
  };
}
