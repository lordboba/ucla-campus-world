// Geometry of the Rose Bowl MODEL (client/public/models/rose_bowl.glb), ported from its exporter
// tools/blender/buildings/rose_bowl.py — pure maths (no three.js / DOM; tests/rosebowl-glb.test.ts).
//
// The exporter writes every collision solid as an axis-aligned box (the manifest format has nothing else), so its
// walls that run diagonally (tunnel side walls, the rim parapet, the perimeter fence) come out as fat boxes — or, for
// the fence, not at all — and the Terry Donahue Pavilion has no solids. The game needs the real wall LINES, the
// pavilion's blocks and the extent of the paved apron; they are recomputed here from the same formulas and constants.
// Everything is in GAME zone coordinates (x east, z south = -Blender y), heights relative to the model's ground (y 0).
// tests/rosebowl-glb.test.ts pins the port to the manifest: every box the exporter wrote for a wall segment is found
// again, to the centimetre, from the segments computed here.

/** [x, z] in zone coordinates. */
export type P2 = [number, number];

// --- local frame: u across the field (~east), v along it (~north, 7.3 deg west of north) -------------------------
const CX = -3.1, CZ = -2.65;
const EU: P2 = [0.9919, -0.1268], EV: P2 = [-0.1268, -0.9919];
/** Local (u, v) -> zone (x, z). */
export function toWorld(u: number, v: number): P2 { return [CX + u * EU[0] + v * EV[0], CZ + u * EU[1] + v * EV[1]]; }
/** Zone (x, z) -> local (u, v). */
export function toLocal(x: number, z: number): P2 { const dx = x - CX, dz = z - CZ; return [dx * EU[0] + dz * EU[1], dx * EV[0] + dz * EV[1]]; }

// --- contours: s = 0 the field wall (rounded rectangle), s = 1 the rim (ellipse) --------------------------------
const AI = 49.0, BI = 69.6, NI = 3.4, AO = 109.5, BO = 134.8, NO = 2.05;
/** Metres per unit of s, roughly (rim minus field wall semi-axes: 60.5 across, 65.2 along). */
export const S_METRES = 62;

function params(s: number): [number, number, number, number, number] {
  const sc = Math.min(Math.max(s, 0), 1);
  return [AI + (AO - AI) * s, BI + (BO - BI) * s, NI + (NO - NI) * sc ** 0.6, 1.2 - 3.8 * s, 0.3 - 1.2 * s];
}
const spow = (c: number, e: number): number => Math.sign(c) * Math.abs(c) ** e;
function cuvRaw(s: number, th: number): P2 {
  const [a, b, n, uc, vc] = params(s);
  return [uc + a * spow(Math.cos(th), 2 / n), vc + b * spow(Math.sin(th), 2 / n)];
}

// Points on a contour are addressed by an arc-length angle psi = -pi/2 + 2 pi (fraction of the perimeter, counter-
// clockwise seen in Blender from the south axis); the table maps that fraction to the superellipse angle.
const NT = 2048, TAU = Math.PI * 2;
const TH = Float64Array.from({ length: NT + 1 }, (_, i) => -Math.PI / 2 + (TAU * i) / NT);
const fracRows = new Map<number, Float64Array>();
function fracRow(s: number): Float64Array {
  const key = Math.round(s * 1e6);
  let F = fracRows.get(key);
  if (F) return F;
  F = new Float64Array(NT + 1);
  let p = cuvRaw(s, TH[0]);
  for (let i = 1; i <= NT; i++) { const q = cuvRaw(s, TH[i]); F[i] = F[i - 1] + Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; }
  const total = F[NT];
  for (let i = 1; i <= NT; i++) F[i] /= total;
  fracRows.set(key, F);
  return F;
}
function thOfPsi(s: number, psi: number): number {
  const F = fracRow(s), turnsF = (psi + Math.PI / 2) / TAU, turns = Math.floor(turnsF), f = turnsF - turns;
  let lo = 0, hi = NT;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m] <= f) lo = m; else hi = m; }
  const w = F[hi] > F[lo] ? (f - F[lo]) / (F[hi] - F[lo]) : 0;
  return TH[lo] + (TH[hi] - TH[lo]) * w + TAU * turns;
}
/** Local (u, v) of the point at arc-length angle psi on contour s. */
export function contourUV(s: number, psi: number): P2 { return cuvRaw(s, thOfPsi(s, psi)); }
/** Zone (x, z) of the point at arc-length angle psi on contour s. */
export function contourPoint(s: number, psi: number): P2 { const p = contourUV(s, psi); return toWorld(p[0], p[1]); }

/** Contour parameter of a zone point: < 0 on the field, 1 on the rim, clamped to [-0.8, 3]. */
export function contourS(x: number, z: number): number {
  const [u, v] = toLocal(x, z);
  const f = (s: number): number => { const [a, b, n, uc, vc] = params(s); return (Math.abs(u - uc) / a) ** n + (Math.abs(v - vc) / b) ** n - 1; };
  let lo = -0.8, hi = 3;
  if (f(lo) < 0) return lo;
  if (f(hi) > 0) return hi;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// --- rows and angular slots ------------------------------------------------------------------------------------
export const ROWS = 77;
/** Rise per row, tread height of row 1 and of the playing surface (below the stadium's ground). */
export const ROW_RISE = 0.30, ROW1_Y = -6.6, FIELD_Y = -8.4;
/** The cross-aisle row (at grade; the tunnels open onto it). */
export const CROSS_AISLE_ROW = 22;
const PR_UNITS = 3.4;
/** Tunnel clear height; the exporter's tunnel wall solids reach 3.4. */
export const TUNNEL_HEIGHT = 3.1, TUNNEL_WALL_TOP = 3.4;
const TOT = ROWS - 1 + PR_UNITS;
/** ROW_S[k] = s at the front of row k (0-based), ROW_S[77] = 1 (the rim). */
export const ROW_S: readonly number[] = (() => {
  const out = [0];
  for (let k = 0; k < ROWS; k++) out.push(out[k] + (k === CROSS_AISLE_ROW ? PR_UNITS : 1));
  return out.map((v) => v / TOT);
})();
export const rowY = (k: number): number => ROW1_Y + k * ROW_RISE;
export const RIM_Y = rowY(ROWS - 1);            // 16.2
export const PARAPET_TOP = 17.3;                // RIM_Y + 1.1
/** s of the cross-aisle end of a tunnel (front of the row behind the cross-aisle) and of the concourse's inner wall. */
export const TUNNEL_S0 = ROW_S[CROSS_AISLE_ROW + 1], INNER_WALL_S = ROW_S[40];

export const BAYS = 28;
export type SlotKind = 'T' | 'S' | 'A';
export interface Slot { psi0: number; psi1: number; kind: SlotKind; bay: number }
/** 28 bays of [tunnel 3.0 m, seats, aisle 1.2 m, seats] (widths on contour s = 0.45); bay 0's tunnel is on the south axis. */
export const SLOTS: readonly Slot[] = (() => {
  let per = 0, p = contourUV(0.45, -Math.PI / 2);
  for (let i = 1; i <= 2000; i++) { const q = contourUV(0.45, -Math.PI / 2 + (TAU * i) / 2000); per += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; }
  const bay = per / BAYS, sw = (bay - 3.0 - 1.2) / 2, at = (len: number): number => -Math.PI / 2 + (TAU * len) / per;
  const out: Slot[] = [];
  for (let j = 0; j < BAYS; j++) {
    let a = j * bay - 1.5;
    for (const [w, kind] of [[3.0, 'T'], [sw, 'S'], [1.2, 'A'], [sw, 'S']] as Array<[number, SlotKind]>) { out.push({ psi0: at(a), psi1: at(a + w), kind, bay: j }); a += w; }
  }
  return out;
})();
export const TUNNELS: readonly Slot[] = SLOTS.filter((s) => s.kind === 'T');

// --- wall lines ------------------------------------------------------------------------------------------------
/** A straight wall run a -> b; `pad` is the half thickness the exporter boxed it with; `side` (when set) is a point on the side people walk on. */
export interface WallSegment { a: P2; b: P2; top: number; pad: number; kind: 'tunnel' | 'parapet' | 'fence'; inside?: P2 }

function linspace(a: number, b: number, n: number): number[] { return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1)); }

/** Tunnel side walls: both edges of every tunnel slot, cross-aisle to rim, in 6 pieces (as the exporter's solids). */
export function tunnelWallSegments(): WallSegment[] {
  const out: WallSegment[] = [], ss = linspace(TUNNEL_S0, 1, 7);
  for (const t of TUNNELS) {
    const mid = (t.psi0 + t.psi1) / 2;
    for (const psi of [t.psi0, t.psi1]) {
      for (let i = 0; i + 1 < ss.length; i++) {
        out.push({ a: contourPoint(ss[i], psi), b: contourPoint(ss[i + 1], psi), top: TUNNEL_WALL_TOP, pad: 0.15, kind: 'tunnel', inside: contourPoint((ss[i] + ss[i + 1]) / 2, mid) });
      }
    }
  }
  return out;
}

/** The parapet along the rim (not across the tunnel slots: their corridors end there at grade, far below it). */
export function parapetSegments(): WallSegment[] {
  const out: WallSegment[] = [];
  for (const sl of SLOTS) {
    if (sl.kind === 'T') continue;
    const ths = linspace(sl.psi0, sl.psi1, Math.max(2, Math.floor((sl.psi1 - sl.psi0) / 0.03) + 1));
    for (let i = 0; i + 1 < ths.length; i++) out.push({ a: contourPoint(1, ths[i]), b: contourPoint(1, ths[i + 1]), top: PARAPET_TOP, pad: 0.2, kind: 'parapet' });
  }
  return out;
}

/** s of the perimeter fence (22 m outside the rim) and of the outer edge of the asphalt apron ring (14 m). */
export const FENCE_S = 1 + 22 / 62, APRON_S = 1 + 14 / 62;
export const FENCE_TOP = 2.4;
/** Is a fence run with this local midpoint left out (the gates on the four axes: south 36 m wide, north, east, west)? */
export function isFenceGate(u: number, v: number): boolean { return (Math.abs(u) < 18 && Math.abs(v) > 100) || (Math.abs(v) < 8 && Math.abs(u) > 80); }
/** The perimeter fence: 112 straight runs round contour FENCE_S, minus the gates. `boxed` = the exporter wrote a solid for it. */
export function fenceSegments(): Array<WallSegment & { boxed: boolean }> {
  const n = 112, pts = Array.from({ length: n }, (_, i) => contourPoint(FENCE_S, -Math.PI + (TAU * i) / n));
  const out: Array<WallSegment & { boxed: boolean }> = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const [u, v] = toLocal((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
    if (isFenceGate(u, v)) continue;
    out.push({ a: p, b: q, top: FENCE_TOP, pad: 0.1, kind: 'fence', boxed: Math.abs(p[0] - q[0]) < 3 || Math.abs(p[1] - q[1]) < 3 });
  }
  return out;
}

/** The axis-aligned box [minX, maxX, minZ, maxZ] the exporter writes for a wall segment. */
export function segmentBox(w: Pick<WallSegment, 'a' | 'b' | 'pad'>): [number, number, number, number] {
  return [Math.min(w.a[0], w.b[0]) - w.pad, Math.max(w.a[0], w.b[0]) + w.pad, Math.min(w.a[1], w.b[1]) - w.pad, Math.max(w.a[1], w.b[1]) + w.pad];
}

/**
 * The wall as a rectangle along its line (CollisionGrid.add takes any polygon): `near` metres thick on the side of
 * `inside` (or on both sides without one) and `far` metres on the other, `over` metres longer at both ends so
 * consecutive runs overlap at their bends.
 */
export function wallRing(w: WallSegment, near: number, far: number, over = 0.1): P2[] {
  const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], len = Math.hypot(dx, dz) || 1, tx = dx / len, tz = dz / len;
  let nx = -tz, nz = tx; // unit normal; turned to point at `inside`
  if (w.inside && (w.inside[0] - w.a[0]) * nx + (w.inside[1] - w.a[1]) * nz < 0) { nx = -nx; nz = -nz; }
  const ax = w.a[0] - tx * over, az = w.a[1] - tz * over, bx = w.b[0] + tx * over, bz = w.b[1] + tz * over;
  return [[ax + nx * near, az + nz * near], [bx + nx * near, bz + nz * near], [bx - nx * far, bz - nz * far], [ax - nx * far, az - nz * far]];
}

// --- Terry Donahue Pavilion (west side) and the south plaza ------------------------------------------------------
/** A block of the model in local coordinates: u0..u1 x v0..v1, solid from `bottom` (default: the ground down) to `top`. */
export interface LocalBlock { name: string; u0: number; u1: number; v0: number; v1: number; top: number; bottom?: number }
const PV0 = -62, PV1 = 52, PU_BACK = -116, PAV_ROOF = 31.8;
/**
 * The pavilion's mass (rose_bowl.py "Terry Donahue Pavilion"): the service block behind the rim with the suite levels
 * on it, the levels' overhang over the top rows (walkable underneath up to its lowest slab), the two stair / lift cores
 * and the entry tower on the west axis.
 */
export const PAVILION_BLOCKS: readonly LocalBlock[] = [
  { name: 'service block + levels', u0: PU_BACK, u1: -110.5, v0: PV0 - 0.4, v1: PV1 + 0.4, top: PAV_ROOF + 0.4 },
  { name: 'levels over the stand', u0: -110.5, u1: -99.9, v0: PV0 - 0.4, v1: PV1 + 0.4, bottom: 15.0 - 0.45, top: PAV_ROOF + 0.4 },
  { name: 'south core', u0: PU_BACK - 1, u1: -103, v0: PV0 - 7, v1: PV0, top: PAV_ROOF + 4.2 },
  { name: 'north core', u0: PU_BACK - 1, u1: -103, v0: PV1, v1: PV1 + 7, top: PAV_ROOF + 4.2 },
  { name: 'entry tower', u0: -133.6, u1: PU_BACK, v0: -11.8, v1: 10.8, top: 22.0 },
];
export function blockRing(b: Pick<LocalBlock, 'u0' | 'u1' | 'v0' | 'v1'>): P2[] { return [toWorld(b.u0, b.v0), toWorld(b.u1, b.v0), toWorld(b.u1, b.v1), toWorld(b.u0, b.v1)]; }

/** Local v of the south face of the "Rose Bowl" sign, the reference line of the south plaza. */
const VS = 0.3 - 1.2 - BO * (1 + 0.45 / 62) - 0.12;
/** The south plaza's paving (model y 0.03): 68 m wide, from 14 m to 48 m south of the sign. */
export const PLAZA: Readonly<Pick<LocalBlock, 'u0' | 'u1' | 'v0' | 'v1'>> = { u0: -34, u1: 34, v0: VS - 48, v1: VS - 14 };

/**
 * How far (m) a zone point lies OUTSIDE the ground the model draws or stands things on — the apron ring out to the
 * perimeter fence, and the south plaza — each grown by `margin`; <= 0 on it. (Distance to the ring is approximate:
 * the contour parameter times S_METRES.)
 */
export function apronDistance(x: number, z: number, margin = 3): number {
  const [u, v] = toLocal(x, z);
  const du = Math.max(PLAZA.u0 - margin - u, u - PLAZA.u1 - margin, 0), dv = Math.max(PLAZA.v0 - margin - v, v - PLAZA.v1 - margin, 0);
  const dRect = Math.hypot(du, dv);
  if (dRect <= 0) return 0;
  const dRing = (contourS(x, z) - FENCE_S) * S_METRES - margin;
  return Math.min(dRect, dRing);
}
/** Bounding radius (m, from the bowl centre) of everything apronDistance() calls "on the apron". */
export const APRON_RADIUS = Math.hypot(PLAZA.u1 + 3, PLAZA.v0 - 3) + 2;
export const CENTRE: P2 = [CX, CZ];
