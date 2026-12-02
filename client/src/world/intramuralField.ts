// The Intramural Field (OSM way/44631311, the grass area "Intramural Field" east of Drake Stadium, on the roof of
// Parking Structure 7): a synthetic-turf complex the way it looks in photos. Everything is planned from the area's
// own ring in the zone data (ucla.json), nothing is hard-coded:
//   * the largest axis-aligned rectangle inside the ring (the ring is axis-aligned in the data; its south-west
//     corner is cut by the service-road loop), inset into the fence line;
//   * a black chain-link perimeter fence with gates, blue windscreen on the two short ends, and tall ball-stop
//     netting on poles along the two long sides behind the goals (Drake Stadium's side and the Wooden Center's);
//   * synthetic turf over the whole fenced pad with three soccer fields lined across it (goals at both ends);
//   * stadium light towers, aluminium bleachers in the end margins, team benches with canopies in the gaps
//     between fields, and a scaffold filming tower at the middle of one end.
// planIntramuralField is pure (tested in tests/intramural-field.test.ts); the mesh lives in intramuralFieldMesh.ts.
import type { XZ } from '../../../shared/types.ts';

export const IM_FIELD_NAME = 'Intramural Field';
/** Perimeter fence height (m), ball-stop netting height (m), light tower height (m). */
export const IM_FENCE_H = 2.4, IM_NET_H = 9, IM_LIGHT_H = 24;
/** Inset of the fence line from the area's edge (m) and of the turf from the fence (m). */
const FENCE_INSET = 3, TURF_INSET = 0.3;
/** Soccer field size (m, length along x x width along z), gaps between fields, minimum end margins. */
const FIELD_LEN = 100, FIELD_WID_MAX = 60, FIELD_WID_MIN = 45, FIELD_GAP = 6, END_MARGIN = 5.5;
const GATE_W = 4;

export interface ImRect { x0: number; x1: number; z0: number; z1: number }
/** One fence run from a to b. `net`: carries ball-stop netting; `screen`: carries windscreen. */
export interface ImRun { a: XZ; b: XZ; net: boolean; screen: boolean }
export interface ImSoccerField { c: XZ; len: number; wid: number }
/** A goal: mouth centre on the goal line, `dir` = +1 / -1 along x pointing INTO the field. */
export interface ImGoal { c: XZ; dir: 1 | -1 }
/** Something standing with its back to a side: centre, length along the side, facing (unit xz into the field). */
export interface ImPiece { c: XZ; len: number; facing: XZ }
export interface ImLight { c: XZ; facing: XZ }

export interface IntramuralField {
  fence: ImRect;
  turf: ImRect;
  fields: ImSoccerField[];
  goals: ImGoal[];
  runs: ImRun[];
  /** Gate openings in the fence (centre, along-axis 'x' or 'z', width). */
  gates: Array<{ c: XZ; along: 'x' | 'z'; width: number }>;
  lights: ImLight[];
  netPoles: XZ[];
  bleachers: ImPiece[];
  benches: ImPiece[];
  tower: ImPiece;
}

export function pointInRingXZ(ring: ReadonlyArray<XZ>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** The x interval of the ring on the scanline z that contains xMid (null if xMid is outside). */
function spanAt(ring: ReadonlyArray<XZ>, z: number, xMid: number): [number, number] | null {
  const xs: number[] = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z)) xs.push(xi + ((z - zi) * (xj - xi)) / (zj - zi));
  }
  xs.sort((a, b) => a - b);
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k] <= xMid && xMid <= xs[k + 1]) return [xs[k], xs[k + 1]];
  return null;
}

/** The largest axis-aligned rectangle inside the ring (scanlines every metre; z ends tried in 1 m steps). */
export function inscribedRect(ring: ReadonlyArray<XZ>): ImRect | null {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const xMid = (minX + maxX) / 2, n = Math.floor(maxZ - minZ);
  if (n < 4) return null;
  const spans: Array<[number, number] | null> = [];
  for (let k = 0; k <= n; k++) spans.push(spanAt(ring, minZ + 0.25 + k * ((maxZ - minZ - 0.5) / n), xMid));
  let best: ImRect | null = null, bestA = 0;
  for (let i = 0; i <= n; i++) {
    let lo = -Infinity, hi = Infinity;
    for (let j = i; j <= n; j++) {
      const s = spans[j];
      if (!s) break;
      lo = Math.max(lo, s[0]); hi = Math.min(hi, s[1]);
      if (hi <= lo) break;
      const z0 = minZ + 0.25 + i * ((maxZ - minZ - 0.5) / n), z1 = minZ + 0.25 + j * ((maxZ - minZ - 0.5) / n);
      const a = (hi - lo) * (z1 - z0);
      if (a > bestA) { bestA = a; best = { x0: lo, x1: hi, z0, z1 }; }
    }
  }
  return best;
}

const inset = (r: ImRect, d: number): ImRect => ({ x0: r.x0 + d, x1: r.x1 - d, z0: r.z0 + d, z1: r.z1 - d });

/** Split the side a -> b (axis-aligned) round gate centres (positions along the side), returning the runs. */
function sideRuns(a: XZ, b: XZ, gateAt: number[], net: boolean, screen: boolean): ImRun[] {
  const alongX = a[1] === b[1], s0 = alongX ? a[0] : a[1], s1 = alongX ? b[0] : b[1], fixed = alongX ? a[1] : a[0];
  const pt = (s: number): XZ => (alongX ? [s, fixed] : [fixed, s]);
  const cuts = gateAt.slice().sort((p, q) => p - q);
  const runs: ImRun[] = [];
  let from = s0;
  for (const g of cuts) {
    const ga = g - GATE_W / 2, gb = g + GATE_W / 2;
    if (ga > from + 0.5) runs.push({ a: pt(from), b: pt(ga), net, screen });
    from = gb;
  }
  if (s1 > from + 0.5) runs.push({ a: pt(from), b: pt(s1), net, screen });
  return runs;
}

/** Plan the complex from the area's ring; null when the area is too small for one field. */
export function planIntramuralField(ring: ReadonlyArray<XZ>): IntramuralField | null {
  const inner = inscribedRect(ring);
  if (!inner) return null;
  const fence = inset(inner, FENCE_INSET), turf = inset(fence, TURF_INSET);
  const W = turf.x1 - turf.x0, L = turf.z1 - turf.z0;
  const fieldLen = Math.min(FIELD_LEN, W - 16);
  const count = Math.max(0, Math.min(3, Math.floor((L - 2 * END_MARGIN + FIELD_GAP) / (FIELD_WID_MIN + FIELD_GAP))));
  if (count < 1 || fieldLen < 60) return null;
  const wid = Math.min(FIELD_WID_MAX, (L - 2 * END_MARGIN - (count - 1) * FIELD_GAP) / count);
  const margin = (L - count * wid - (count - 1) * FIELD_GAP) / 2;
  const cx = (turf.x0 + turf.x1) / 2;
  const fields: ImSoccerField[] = [];
  for (let k = 0; k < count; k++) fields.push({ c: [cx, turf.z0 + margin + wid / 2 + k * (wid + FIELD_GAP)], len: fieldLen, wid });
  const goals: ImGoal[] = fields.flatMap((f) => [
    { c: [f.c[0] - f.len / 2, f.c[1]] as XZ, dir: 1 as const },
    { c: [f.c[0] + f.len / 2, f.c[1]] as XZ, dir: -1 as const },
  ]);
  const gapZ = fields.slice(1).map((f) => f.c[1] - wid / 2 - FIELD_GAP / 2);

  // gates: two on each short end (z0 / z1), one per gap between fields on each long side
  const fw = fence.x1 - fence.x0;
  const endGates = [fence.x0 + fw * 0.2, fence.x0 + fw * 0.8];
  const sideGates = gapZ.length ? gapZ : [(fence.z0 + fence.z1) / 2];
  const runs: ImRun[] = [
    ...sideRuns([fence.x0, fence.z0], [fence.x1, fence.z0], endGates, false, true),
    ...sideRuns([fence.x0, fence.z1], [fence.x1, fence.z1], endGates, false, true),
    ...sideRuns([fence.x0, fence.z0], [fence.x0, fence.z1], sideGates, true, false),
    ...sideRuns([fence.x1, fence.z0], [fence.x1, fence.z1], sideGates, true, false),
  ];
  const gates = [
    ...endGates.flatMap((x) => [{ c: [x, fence.z0] as XZ, along: 'x' as const, width: GATE_W }, { c: [x, fence.z1] as XZ, along: 'x' as const, width: GATE_W }]),
    ...sideGates.flatMap((z) => [{ c: [fence.x0, z] as XZ, along: 'z' as const, width: GATE_W }, { c: [fence.x1, z] as XZ, along: 'z' as const, width: GATE_W }]),
  ];

  // ball-stop netting poles along the long sides, every ~6 m, skipping the gate openings (posts stand at the gate jambs)
  const netPoles: XZ[] = [];
  for (const x of [fence.x0, fence.x1]) {
    for (const r of runs.filter((q) => q.net && q.a[0] === x)) {
      const len = r.b[1] - r.a[1], n = Math.max(1, Math.round(len / 6));
      for (let k = 0; k <= n; k++) netPoles.push([x, r.a[1] + (len * k) / n]);
    }
  }

  // light towers 1.5 m outside the long sides, at both ends and at each gap, facing the field
  const lightZ = [fence.z0 + 8, ...gapZ, fence.z1 - 8];
  const lights: ImLight[] = lightZ.flatMap((z) => [
    { c: [fence.x0 - 1.5, z] as XZ, facing: [1, 0] as XZ },
    { c: [fence.x1 + 1.5, z] as XZ, facing: [-1, 0] as XZ },
  ]);

  // bleachers in the end margins, backs to the fence; the scaffold tower in the middle of the z1 end
  const bl = 14, depth = 3.5;
  const bleachers: ImPiece[] = [];
  for (const f of [0.3, 0.7]) {
    const x = fence.x0 + fw * f;
    bleachers.push({ c: [x, turf.z0 + 0.4 + depth / 2], len: bl, facing: [0, 1] });
    bleachers.push({ c: [x, turf.z1 - 0.4 - depth / 2], len: bl, facing: [0, -1] });
  }
  const tower: ImPiece = { c: [cx, turf.z1 - 0.6 - 1.5], len: 3, facing: [0, -1] };

  // team benches with canopies on the touchline of each gap, either side of the halfway line, facing the field before the gap
  const benches: ImPiece[] = gapZ.flatMap((z) => [-11, 11].map((dx) => ({ c: [cx + dx, z] as XZ, len: 8, facing: [0, -1] as XZ })));

  return { fence, turf, fields, goals, runs, gates, lights, netPoles, bleachers, benches, tower };
}

/** Collision prisms (heights relative to the ground under each piece: the caller adds the terrain). */
export interface ImSolidPlan { ring: XZ[]; height: number }

function slab(a: XZ, b: XZ, t: number): XZ[] {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = (-dz / l) * t / 2, nz = (dx / l) * t / 2;
  return [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]];
}
const square = (c: XZ, hx: number, hz: number): XZ[] => [[c[0] - hx, c[1] - hz], [c[0] + hx, c[1] - hz], [c[0] + hx, c[1] + hz], [c[0] - hx, c[1] + hz]];

/** What blocks a walker: the fence (netting sides as tall as the netting), light poles, bleachers, the tower, goal posts. */
export function intramuralSolids(f: IntramuralField): ImSolidPlan[] {
  const out: ImSolidPlan[] = [];
  for (const r of f.runs) out.push({ ring: slab(r.a, r.b, 0.12), height: r.net ? IM_NET_H : IM_FENCE_H });
  for (const l of f.lights) out.push({ ring: square(l.c, 0.3, 0.3), height: IM_LIGHT_H });
  for (const b of f.bleachers) out.push({ ring: square(b.c, b.len / 2, 1.75), height: 2.6 });
  out.push({ ring: square(f.tower.c, 1.5, 1.5), height: 8.5 });
  for (const g of f.goals) for (const s of [-1, 1]) out.push({ ring: square([g.c[0], g.c[1] + s * 3.72], 0.08, 0.08), height: 2.5 });
  return out;
}
