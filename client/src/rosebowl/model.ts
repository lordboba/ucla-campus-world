// Rose Bowl stadium model — pure maths (no three.js, unit tested in tests/rosebowl.test.ts).
//
// The bowl is a family of concentric ellipses in a local frame fitted to the OSM
// stadium footprint:   world = centre + u·L + v·W   (L = long axis of the pitch, W ⟂ L)
//   point(t, φ) = ( a(t)·cos φ , b(t)·sin φ ),   a(t) = a0 + t·(A − a0),  b(t) = b0 + t·(B − b0)
// t = 0 is the field wall, t = SEAT_END the top row, t = 1 the outer facade.
// φ is cut into SEGMENTS wedges (segment i is centred on φ = i·2π/SEGMENTS); some wedges are
// tunnels (ground-level corridors from outside to the field), some are aisles, a few aisles
// have stairs from the field up to the first row.
//
// This is a procedural approximation of the real stadium (row count, tunnel positions and
// heights are invented); only the position, orientation and overall size come from OSM.

import type { Area, Building, XZ, Zone } from '../../../shared/types.ts';

export const SEGMENTS = 192;
export const ROWS = 46;
/** Height of the first row above the field and rise per row (m). */
export const ROW0_H = 1.3;
export const ROW_RISE = 0.42;
/** Fraction of the stand depth taken by seating; the rest is the rim concourse. */
export const SEAT_END = 0.84;
/** Height of the rim concourse (top of the last row). */
export const RIM_H = ROW0_H + ROWS * ROW_RISE;
/** Parapet / railing height above a walking surface. */
export const RAIL = 1.1;
/** Tunnel: clear ceiling height, and height from which the stands bridge over it. */
export const TUNNEL_CEIL = 3.6;
export const TUNNEL_TOP = 4.3;
/** A player whose feet are below this is "in" the tunnel layer, otherwise on the stands above it. */
const TUNNEL_LAYER_Y = 2.6;
/** First row that bridges over a tunnel (its height ≥ TUNNEL_TOP). */
export const MOUTH_ROW = Math.ceil((TUNNEL_TOP - ROW0_H) / ROW_RISE);
export const MOUTH_T = (MOUTH_ROW / ROWS) * SEAT_END;
/** Field stairs reach this far (in t) in front of the field wall. */
export const STAIR_T = -0.065;
export const STAIR_STEPS = 3;
/** American football field incl. end zones: 120 yd × 53⅓ yd. */
export const YARD = 0.9144;
export const FIELD_LEN = 120 * YARD;
export const FIELD_WID = (160 / 3) * YARD;

const TAU = Math.PI * 2;
const DPHI = TAU / SEGMENTS;

export interface StadiumFrame {
  /** Centre of the field in zone coordinates. */
  cx: number; cz: number;
  /** Unit vector of the long axis (points towards the "south" end, φ = 0). */
  lx: number; lz: number;
  /** Unit vector of the short axis (= GeomBuilder local +x when rotY = atan2(lx, lz)). */
  wx: number; wz: number;
  /** Inner (field wall) and outer (facade) semi-axes along L (a) and W (b). */
  a0: number; b0: number; A: number; B: number;
}

export interface WallSolid { ring: XZ[]; bottom: number; top: number; }

export type SegmentKind = 'seats' | 'aisle' | 'stairs' | 'tunnel';

/** Tunnel centres (segment indices): south end, east side, north end, west side. */
export const TUNNEL_CENTRES = [0, SEGMENTS / 4, SEGMENTS / 2, (3 * SEGMENTS) / 4] as const;
export const TUNNEL_NAMES = ['South', 'East', 'North', 'West'] as const;

export function segmentKind(i: number): SegmentKind {
  i = ((i % SEGMENTS) + SEGMENTS) % SEGMENTS;
  for (const c of TUNNEL_CENTRES) {
    const d = Math.min((i - c + SEGMENTS) % SEGMENTS, (c - i + SEGMENTS) % SEGMENTS);
    if (d <= 1) return 'tunnel';
  }
  if (i % 8 === 4) return i % 24 === 12 ? 'stairs' : 'aisle';
  return 'seats';
}

export const rowHeight = (k: number): number => ROW0_H + k * ROW_RISE;
/** t at the front edge of row k. */
export const rowT = (k: number): number => (k / ROWS) * SEAT_END;

// ------------------------------------------------------------------ fitting
function bbox(ring: readonly XZ[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
  return { minX, maxX, minZ, maxZ };
}

function inRing(x: number, z: number, ring: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** The stadium structure of a zone: a big building of kind 'stadium' (or named "Rose Bowl") with a hole. */
export function findStadium(zone: Pick<Zone, 'buildings'>): Building | null {
  let best: Building | null = null, bestSize = 150; // minimum bounding-box diagonal (m)
  for (const b of zone.buildings) {
    if (b.kind !== 'stadium' && !/rose bowl/i.test(b.name ?? '')) continue;
    if (!b.holes?.length || b.footprint.length < 8) continue;
    const bb = bbox(b.footprint);
    const size = Math.hypot(bb.maxX - bb.minX, bb.maxZ - bb.minZ);
    if (size > bestSize) { bestSize = size; best = b; }
  }
  return best;
}

/** The pitch area lying inside the stadium's hole, if mapped. */
export function findPitch(zone: Pick<Zone, 'areas'>, stadium: Building): Area | null {
  const hole = stadium.holes?.[0];
  if (!hole) return null;
  for (const a of zone.areas) {
    if (a.kind !== 'pitch' || a.ring.length < 4) continue;
    let cx = 0, cz = 0;
    for (const p of a.ring) { cx += p[0]; cz += p[1]; }
    if (inRing(cx / a.ring.length, cz / a.ring.length, hole)) return a;
  }
  return null;
}

/**
 * Fit the ellipse frame: centre and axis from the pitch (longest edge) when it is a quad,
 * else from the hole's principal axis; semi-axes from the hole and footprint extents.
 */
export function fitStadium(stadium: Building, pitch?: Area | null): StadiumFrame {
  const hole = stadium.holes![0];
  let cx = 0, cz = 0, lx = 0, lz = 1;
  if (pitch && pitch.ring.length >= 4) {
    for (const p of pitch.ring) { cx += p[0]; cz += p[1]; }
    cx /= pitch.ring.length; cz /= pitch.ring.length;
    let best = 0;
    for (let i = 0, n = pitch.ring.length; i < n; i++) {
      const p = pitch.ring[i], q = pitch.ring[(i + 1) % n];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d > best) { best = d; lx = (q[0] - p[0]) / d; lz = (q[1] - p[1]) / d; }
    }
  } else {
    for (const p of hole) { cx += p[0]; cz += p[1]; }
    cx /= hole.length; cz /= hole.length;
    let xx = 0, xz = 0, zz = 0;
    for (const p of hole) { const x = p[0] - cx, z = p[1] - cz; xx += x * x; xz += x * z; zz += z * z; }
    const th = 0.5 * Math.atan2(2 * xz, xx - zz);
    lx = Math.cos(th); lz = Math.sin(th);
  }
  if (lz < 0) { lx = -lx; lz = -lz; } // φ = 0 is the south end
  const wx = lz, wz = -lx;
  const ext = (ring: readonly XZ[]): { uMin: number; uMax: number; vMin: number; vMax: number } => {
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const p of ring) {
      const dx = p[0] - cx, dz = p[1] - cz;
      const u = dx * lx + dz * lz, v = dx * wx + dz * wz;
      uMin = Math.min(uMin, u); uMax = Math.max(uMax, u); vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
    }
    return { uMin, uMax, vMin, vMax };
  };
  const h = ext(hole), f = ext(stadium.footprint);
  // inner ellipse: must contain the football field corners with a small apron
  const needA = FIELD_LEN / 2 + 6, needB = FIELD_WID / 2 + 8;
  let a0 = Math.max((h.uMax - h.uMin) / 2 * 0.97, needA);
  let b0 = Math.max((h.vMax - h.vMin) / 2 * 0.97, needB);
  const corner = (a: number, b: number): number => ((FIELD_LEN / 2 + 2) / a) ** 2 + ((FIELD_WID / 2 + 2) / b) ** 2;
  while (corner(a0, b0) > 0.97) { a0 += 1; b0 += 1; }
  // outer ellipse: the smaller of the two extents per axis keeps it inside the mapped footprint
  let A = Math.min(-f.uMin, f.uMax), B = Math.min(-f.vMin, f.vMax);
  A = Math.max(A, a0 + 40); B = Math.max(B, b0 + 40);
  return { cx, cz, lx, lz, wx, wz, a0, b0, A, B };
}

// ------------------------------------------------------------------ parametrisation
export class StadiumModel {
  private da: number; private db: number;
  /** Lowest t for which the ellipse is still well defined. */
  private tMin: number;
  /** Wall thickness expressed in t. */
  readonly wallT: number;

  constructor(readonly f: StadiumFrame) {
    this.da = f.A - f.a0; this.db = f.B - f.b0;
    this.tMin = -Math.min((f.a0 - 4) / this.da, (f.b0 - 4) / this.db);
    this.wallT = 0.5 / Math.min(this.da, this.db);
  }

  a(t: number): number { return this.f.a0 + t * this.da; }
  b(t: number): number { return this.f.b0 + t * this.db; }

  toLocal(x: number, z: number): [number, number] {
    const f = this.f, dx = x - f.cx, dz = z - f.cz;
    return [dx * f.lx + dz * f.lz, dx * f.wx + dz * f.wz];
  }

  toWorld(u: number, v: number): XZ {
    const f = this.f;
    return [f.cx + u * f.lx + v * f.wx, f.cz + u * f.lz + v * f.wz];
  }

  /** World position of the point (t, φ). */
  point(t: number, phi: number): XZ { return this.toWorld(this.a(t) * Math.cos(phi), this.b(t) * Math.sin(phi)); }

  /** φ of the boundary between segment i−1 and segment i. */
  static edgePhi(i: number): number { return (i - 0.5) * DPHI; }
  static centrePhi(i: number): number { return i * DPHI; }

  /** Inverse of point(): t (clamped to [tMin, 3]) and φ in [0, 2π). */
  param(x: number, z: number): { t: number; phi: number } {
    const [u, v] = this.toLocal(x, z);
    const g = (t: number): number => { const a = this.a(t), b = this.b(t); return (u * u) / (a * a) + (v * v) / (b * b) - 1; };
    let lo = this.tMin, hi = 3, t: number;
    if (g(lo) <= 0) t = lo;
    else if (g(hi) >= 0) t = hi;
    else {
      for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (g(mid) > 0) lo = mid; else hi = mid; }
      t = (lo + hi) / 2;
    }
    let phi = Math.atan2(v / this.b(t), u / this.a(t));
    if (phi < 0) phi += TAU;
    return { t, phi };
  }

  static segmentOf(phi: number): number { return ((Math.round(phi / DPHI) % SEGMENTS) + SEGMENTS) % SEGMENTS; }

  /** True when (x, z) lies inside the outer facade. */
  contains(x: number, z: number): boolean {
    // most of the zone is nowhere near the bowl: settle those points without param()'s search
    const [u, v] = this.toLocal(x, z);
    if (Math.abs(u) > this.a(1.001) || Math.abs(v) > this.b(1.001)) return false;
    return this.param(x, z).t < 1;
  }

  /**
   * Walkable floor height at (x, z). `y` = current feet height of whoever asks: it selects the
   * layer where a tunnel passes under the stands (below TUNNEL_LAYER_Y → tunnel floor).
   */
  groundAt(x: number, z: number, y = 0): number {
    const { t, phi } = this.param(x, z);
    if (t >= 1 || t < STAIR_T) return 0;
    const kind = segmentKind(StadiumModel.segmentOf(phi));
    if (t < 0) {
      if (kind !== 'stairs') return 0;
      const q = (t - STAIR_T) / -STAIR_T;
      return (ROW0_H * Math.min(STAIR_STEPS, Math.floor(q * STAIR_STEPS) + 1)) / STAIR_STEPS;
    }
    if (kind === 'tunnel' && (t < MOUTH_T || y < TUNNEL_LAYER_Y)) return 0;
    if (t >= SEAT_END) return RIM_H;
    return rowHeight(Math.min(ROWS - 1, Math.floor((t / SEAT_END) * ROWS)));
  }

  /** Human-readable location inside the stadium (HUD), or null outside it. */
  describe(x: number, z: number, y = 0): string | null {
    const { t, phi } = this.param(x, z);
    if (t >= 1) return null;
    const seg = StadiumModel.segmentOf(phi);
    if (t < 0) return 'On the field';
    if (segmentKind(seg) === 'tunnel' && y < TUNNEL_LAYER_Y) return `${TUNNEL_NAMES[TUNNEL_CENTRES.findIndex((c) => Math.min((seg - c + SEGMENTS) % SEGMENTS, (c - seg + SEGMENTS) % SEGMENTS) <= 1)]} tunnel`;
    if (t >= SEAT_END) return 'Rim concourse';
    return `Section ${Math.floor(seg / 8) + 1} · Row ${Math.min(ROWS, Math.floor((t / SEAT_END) * ROWS) + 1)}`;
  }

  private quad(t0: number, t1: number, p0: number, p1: number): XZ[] {
    return [this.point(t0, p0), this.point(t1, p0), this.point(t1, p1), this.point(t0, p1)];
  }

  /**
   * Thin wall polygons in the form CollisionGrid.add(ring, undefined, bottom, top, ref) consumes:
   * field wall (with gaps at stairs and tunnels), outer facade (open below TUNNEL_CEIL at the
   * tunnels), tunnel side walls and the head wall above every tunnel mouth.
   */
  walls(): WallSolid[] {
    const out: WallSolid[] = [];
    const w = this.wallT;
    for (let i = 0; i < SEGMENTS; i++) {
      const kind = segmentKind(i), p0 = StadiumModel.edgePhi(i), p1 = StadiumModel.edgePhi(i + 1);
      if (kind === 'seats' || kind === 'aisle') out.push({ ring: this.quad(-w, 0, p0, p1), bottom: 0, top: ROW0_H + RAIL });
      out.push({ ring: this.quad(1 - w, 1, p0, p1), bottom: kind === 'tunnel' ? TUNNEL_CEIL : 0, top: RIM_H + RAIL + 0.1 });
    }
    for (const c of TUNNEL_CENTRES) {
      const lo = StadiumModel.edgePhi(c - 1), hi = StadiumModel.edgePhi(c + 2);
      // side walls: 0.5 m thick slabs just outside the tunnel wedge (thickness measured at mid depth)
      const thick = 0.5 / ((this.a(0.5) + this.b(0.5)) / 2);
      out.push({ ring: this.quad(0, 1, lo - thick, lo), bottom: 0, top: TUNNEL_TOP });
      out.push({ ring: this.quad(0, 1, hi, hi + thick), bottom: 0, top: TUNNEL_TOP });
      // head wall: keeps people on the stands from stepping into the open cut
      out.push({ ring: this.quad(MOUTH_T - w, MOUTH_T, lo, hi), bottom: TUNNEL_CEIL - 0.2, top: rowHeight(MOUTH_ROW) + RAIL });
    }
    return out;
  }
}

// ------------------------------------------------------------------ zone preparation
export interface PreparedZone {
  /** Zone to build the exterior scene from: stadium building and its pitch removed. */
  zone: Zone;
  stadium: Building;
  frame: StadiumFrame;
}

/**
 * Remove the OSM stadium extrusion (and the flat pitch polygon) from a zone so that the
 * modelled bowl can replace it. Returns null when the zone has no suitable stadium (fixtures).
 * The input zone is not modified — keep it for the minimap.
 */
export function prepareStadiumZone(zone: Zone): PreparedZone | null {
  const stadium = findStadium(zone);
  if (!stadium) return null;
  const pitch = findPitch(zone, stadium);
  const frame = fitStadium(stadium, pitch);
  const model = new StadiumModel(frame);
  const stripped: Zone = {
    ...zone,
    buildings: zone.buildings.filter((b) => b !== stadium && !(b.kind === 'part' && model.contains(b.centroid[0], b.centroid[1]))),
    areas: zone.areas.filter((a) => a !== pitch),
    trees: zone.trees.filter((t) => !model.contains(t[0], t[1])),
  };
  return { zone: stripped, stadium, frame };
}
