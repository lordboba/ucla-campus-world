// Tennis court pads (pure: no three.js). The courts are OpenStreetMap `pitch` / `sport=tennis` outlines
// (world/<zone>.sites.json), painted by world/sites.ts. Painted straight onto the lidar ground they tilted with every
// hillside (Sunset Canyon, the single courts west of Sunset Village) and had nothing round them. Here they become
// level pads with a fence, nets and steps:
//
//   * PLAN (planCourtPads, on the bare lidar ground): every outline is split into its courts (a bank of n courts side
//     by side, sites.ts courtLayout); courts that share an orientation, stand within ROW_GAP of each other and at
//     levels within LEVEL_TOL share one pad (a row); a row at another level is its own pad (a terrace). A pad is the
//     rectangle round its courts with run-off (RUNOFF_END behind the baselines, RUNOFF_SIDE beside the sidelines, at
//     least the outline; just the outline where the run-off would reach into a building), at the median ground height
//     of its courts. The fence stands on that rectangle; the gate is the opening whose way out is free of buildings and
//     ends nearest a path or road (gateOf).
//   * LEVEL (levelCourtPads, in world/terrain.ts loadTerrain, after the landmark aprons and BEFORE the outdoor stairs
//     are graded): every heightfield node within APRON of the rectangle goes to the pad level (a flat walk round the
//     fence), and beyond that the ground eases back to the lidar over a cut / fill slope about as steep as a stair
//     (BANK_RATIO x the height difference, smoothstep). The terrain mesh, groundAt, collision seats, paint and
//     everything else read that one heightfield, so the drawing and walking agree by construction.
//   * STEPS (courtStairs): where the levelled walk round a pad meets ground more than a step above or below it, a
//     flight in the outdoor-stairs data shape (world/stairs.ts Flight) runs from the gate straight out to the ground;
//     terrain.ts appends them to the zone's stairs file, so world/stairs.ts grades the bank beside them, builds the
//     solid steps and cheek walls and walks them as a ramp, like every other outdoor flight.
//     Terraces facing each other across a narrow gap get a flight between their walks (terraceStairs).
//   * FENCE / NETS (courtSolids here, the mesh in world/courtsMesh.ts, both registered by app/features/tennisCourts.ts).
import type { XZ } from '../../../shared/types.ts';
import type { Flight } from './stairs.ts';

/** Regulation court lines (m): doubles length x width. */
export const COURT_L = 23.77, COURT_W = 10.97;
/** Net posts stand this far out from the court centre line (0.914 m outside the doubles sideline). */
export const NET_HALF = COURT_W / 2 + 0.914;
/** Net height at the posts / at the centre strap (m). */
export const NET_POST_H = 1.07, NET_MID_H = 0.914;
/** Minimum run-off behind each baseline / beside each sideline inside the fence (m). */
const RUNOFF_END = 5.5, RUNOFF_SIDE = 3.0;
/** Courts closer than this (m, fence to fence) and at levels within LEVEL_TOL share a pad. */
const ROW_GAP = 6, LEVEL_TOL = 0.6;
/** Orientation tolerance for courts sharing a pad (cosine of 8 degrees). */
const SAME_AXIS = Math.cos((8 * Math.PI) / 180);
/**
 * Level walk outside the fence (m): every heightfield node this close to the pad rectangle is set to the pad level (on
 * the 3 m lidar grid the surface is then flat at least APRON - 3 * sqrt(2) = 1.3 m out from the fence, usually 3-5 m).
 */
export const APRON = 5.5;
/** Width of the cut / fill slope beyond the walk, per metre of height difference (~42 degrees), clamped. */
const BANK_RATIO = 1.1, BANK_MIN = 1.5, BANK_MAX = 12;
/** Chain-link fence height (m), gate opening (m), stair width (m). */
export const FENCE_H = 3, GATE_W = 2.4, STAIR_W = 2;
/** Riser / going of the court stairs (m). */
const RISER = 0.155, GOING = 0.3;
/**
 * The court steps' materials (textures/floors/manifest.json ids, read by world/stairs.ts for their mean colour): plain
 * grey cast concrete treads and cheek walls, like the courts' own paving, not the stairs' warm default.
 */
export const COURT_STEP_MATERIALS: Readonly<Record<string, string>> = { tread: 'concrete_sidewalk', cheek: 'concrete_plaza' };
/** A pad more than this above or below the ground where its walk ends gets steps (m). */
const STEP_MIN = 0.3;
/** Gate choice: metres of walk a metre of climb is worth. */
const CLIMB_COST = 4;
/** A pad side counts as closed by a building when most of it is built on this far out (m): see CourtPad.stadium. */
const STADIUM_REACH = 4;
/** Paths further than this from a pad are not considered for its gate (m). */
const PATH_REACH = 150;

export interface SiteFeature { kind: string; ring?: XZ[]; sport?: string; surface?: string }
/** A path or road centreline (zone.paths / zone.roads). */
export interface Way { points: XZ[] }

/** One court: centre and unit axis along its length (baseline to baseline). */
export interface Court { c: XZ; ax: XZ }
export interface CourtPad {
  id: string;
  /** Centre of the fenced rectangle, its u axis (along the courts' length) and half extents along u / v (v = (-ax.z, ax.x)). */
  c: XZ; ax: XZ; hu: number; hv: number;
  /** Game y of the playing surface and the walk round it. */
  level: number;
  courts: Court[];
  /** Gate in the fence: centre on the fence line, outward unit normal, opening width. */
  gate: { at: XZ; out: XZ; width: number };
  /** More openings (GATE_W wide, centres on the fence line): where a mapped path or stairway crosses the fence. */
  openings: XZ[];
  /**
   * A stadium court: buildings (its stands) close in on three or more sides within STADIUM_REACH. No chain-link fence
   * (the stands' front wall is the edge; landmarks/straus.ts), and no gate steps: the way in is the open side.
   */
  stadium?: boolean;
  /** The flight from the gate's walk to the ground, when the pad is more than a step off it (filled by courtStairs). */
  flight?: Flight;
}

/** Minimum-area enclosing rectangle over the hull's edge directions: centre, unit axis (long side), length, width. */
export function rectFrame(ring: ReadonlyArray<XZ>): { c: XZ; ax: XZ; L: number; W: number } {
  let best = { area: Infinity, c: [0, 0] as XZ, ax: [1, 0] as XZ, L: 0, W: 0 };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of ring) {
      const u = p[0] * ux + p[1] * uz, v = -p[0] * uz + p[1] * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      const c: XZ = [cu * ux - cv * uz, cu * uz + cv * ux];
      best = u1 - u0 >= v1 - v0
        ? { area, c, ax: [ux, uz], L: u1 - u0, W: v1 - v0 }
        : { area, c, ax: [-uz, ux], L: v1 - v0, W: u1 - u0 };
    }
  }
  return best;
}

/** Courts in a bank: which local axis is a court's length (0 = u, 1 = v) and how many courts across. */
export function courtLayout(L: number, W: number, cl: number, cw: number): [number, number] {
  const nA = Math.max(1, Math.round(W / cw)), eA = Math.abs(L - cl) / cl + Math.abs(W / nA - cw) / cw;
  const nB = Math.max(1, Math.round(L / cw)), eB = Math.abs(W - cl) / cl + Math.abs(L / nB - cw) / cw;
  return eA <= eB ? [0, nA] : [1, nB];
}

const toLocal = (c: XZ, ax: XZ, x: number, z: number): [number, number] => {
  const dx = x - c[0], dz = z - c[1];
  return [dx * ax[0] + dz * ax[1], -dx * ax[1] + dz * ax[0]];
};
const toWorld = (c: XZ, ax: XZ, u: number, v: number): XZ => [c[0] + u * ax[0] - v * ax[1], c[1] + u * ax[1] + v * ax[0]];
const median = (a: number[]): number => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };

/** Distance (m) from (x, z) to the pad's rectangle, 0 inside. */
export function padDistance(p: Pick<CourtPad, 'c' | 'ax' | 'hu' | 'hv'>, x: number, z: number): number {
  const [u, v] = toLocal(p.c, p.ax, x, z);
  return Math.hypot(Math.max(0, Math.abs(u) - p.hu), Math.max(0, Math.abs(v) - p.hv));
}

/** World corners of the pad rectangle (counter-clockwise in local u, v). */
export function padCorners(p: Pick<CourtPad, 'c' | 'ax' | 'hu' | 'hv'>, grow = 0): XZ[] {
  const u = p.hu + grow, v = p.hv + grow;
  return [toWorld(p.c, p.ax, -u, -v), toWorld(p.c, p.ax, u, -v), toWorld(p.c, p.ax, u, v), toWorld(p.c, p.ax, -u, v)];
}

interface Piece { court: Court; hl: number; hw: number; level: number }

/**
 * The zone's court pads, planned on the bare ground `heightAt` (see the header). `ways`: the zone's paths and roads
 * (the gate faces the nearest one). Deterministic: same input, same pads, in the order of the outlines.
 */
export function planCourtPads(features: ReadonlyArray<SiteFeature>, heightAt: (x: number, z: number) => number, ways: ReadonlyArray<Way> = [], blocked: (x: number, z: number) => boolean = () => false): CourtPad[] {
  const pieces: Piece[] = [];
  for (const f of features) {
    if (f.kind !== 'pitch' || f.sport !== 'tennis' || !f.ring || f.ring.length < 3) continue;
    const fr = rectFrame(f.ring);
    // (a court mapped inside a building outline is on its roof or indoors: left as painted)
    if (!(fr.L > 1 && fr.W > 1) || blocked(fr.c[0], fr.c[1])) continue;
    const [axis, n] = courtLayout(fr.L, fr.W, 36.6, 18.3);
    const perp: XZ = [-fr.ax[1], fr.ax[0]];
    const lenAx = axis === 0 ? fr.ax : perp, acrossAx = axis === 0 ? perp : fr.ax;
    const len = axis === 0 ? fr.L : fr.W, span = axis === 0 ? fr.W : fr.L, cw = span / n;
    for (let k = 0; k < n; k++) {
      const off = -span / 2 + cw * (k + 0.5);
      const c: XZ = [fr.c[0] + acrossAx[0] * off, fr.c[1] + acrossAx[1] * off];
      const hs: number[] = [];
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 4; j++) {
        const p = toWorld(c, lenAx, (i / 8 - 0.5) * COURT_L, (j / 4 - 0.5) * COURT_W);
        hs.push(heightAt(p[0], p[1]));
      }
      // run-off round the lines, unless that reaches into a building: then the outline as mapped
      let hl = Math.max(len / 2, COURT_L / 2 + RUNOFF_END), hw = Math.max(cw / 2, COURT_W / 2 + RUNOFF_SIDE);
      const hit = (L: number, W: number): boolean => {
        for (let u = -L; u <= L + 1e-6; u += L / 12) for (let v = -W; v <= W + 1e-6; v += W / 6) { const p = toWorld(c, lenAx, u, v); if (blocked(p[0], p[1])) return true; }
        return false;
      };
      if (hit(hl, hw)) { hl = len / 2; hw = cw / 2; }
      pieces.push({ court: { c, ax: lenAx }, hl, hw, level: median(hs) });
    }
  }
  // rows: union-find over courts that may share a pad
  const parent = pieces.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const gap = (a: Piece, b: Piece): number => {
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = toWorld(b.court.c, b.court.ax, su * b.hl, sv * b.hw), [u, v] = toLocal(a.court.c, a.court.ax, p[0], p[1]);
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const gu = Math.max(0, u0 - a.hl, -a.hl - u1), gv = Math.max(0, v0 - a.hw, -a.hw - v1);
    return Math.hypot(gu, gv);
  };
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
    const a = pieces[i], b = pieces[j];
    if (Math.abs(a.court.ax[0] * b.court.ax[0] + a.court.ax[1] * b.court.ax[1]) < SAME_AXIS) continue;
    if (Math.abs(a.level - b.level) > LEVEL_TOL || gap(a, b) > ROW_GAP) continue;
    parent[find(j)] = find(i);
  }
  const groups = new Map<number, Piece[]>();
  pieces.forEach((p, i) => { const r = find(i), g = groups.get(r); if (g) g.push(p); else groups.set(r, [p]); });

  const pads: CourtPad[] = [];
  for (const g of groups.values()) {
    const ax = g[0].court.ax, o = g[0].court.c;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of g) {
      // align every court's axis with the row's (a court drawn the other way round is the same court)
      if (p.court.ax[0] * ax[0] + p.court.ax[1] * ax[1] < 0) p.court.ax = [-p.court.ax[0], -p.court.ax[1]];
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const w = toWorld(p.court.c, p.court.ax, su * p.hl, sv * p.hw), [u, v] = toLocal(o, ax, w[0], w[1]);
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      }
    }
    const c = toWorld(o, ax, (u0 + u1) / 2, (v0 + v1) / 2);
    const pad: CourtPad = {
      id: `court-pad-${pads.length + 1}`, c, ax: [ax[0], ax[1]], hu: (u1 - u0) / 2, hv: (v1 - v0) / 2,
      level: Math.round(median(g.map((p) => p.level)) * 100) / 100, courts: g.map((p) => p.court), gate: { at: c, out: [0, 1], width: GATE_W }, openings: [],
    };
    pad.stadium = closedSides(pad, blocked) >= 3;
    pad.gate = gateOf(pad, ways, blocked, heightAt);
    pad.openings = wayCrossings(pad, ways).filter((o) => Math.hypot(o[0] - pad.gate.at[0], o[1] - pad.gate.at[1]) > GATE_W * 1.5);
    pads.push(pad);
  }
  return pads;
}

/** How many sides of the pad have buildings along most of them, STADIUM_REACH m out. */
function closedSides(pad: CourtPad, blocked: (x: number, z: number) => boolean): number {
  let closed = 0;
  for (const [onU, sgn] of [[true, 1], [true, -1], [false, 1], [false, -1]] as const) {
    const half = onU ? pad.hv : pad.hu;
    let hit = 0, n = 0;
    for (let t = -half + 1; t <= half - 1 + 1e-6; t += 2, n++) {
      const p = onU ? toWorld(pad.c, pad.ax, sgn * (pad.hu + STADIUM_REACH), t) : toWorld(pad.c, pad.ax, t, sgn * (pad.hv + STADIUM_REACH));
      if (blocked(p[0], p[1])) hit++;
    }
    if (n && hit / n >= 0.6) closed++;
  }
  return closed;
}

/** Path / road points (every 2 m) near the pad and outside its rectangle. */
function pathPoints(pad: CourtPad, ways: ReadonlyArray<Way>): XZ[] {
  const out: XZ[] = [], reach = Math.max(pad.hu, pad.hv) + PATH_REACH;
  for (const w of ways) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i], b = w.points[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (Math.hypot(a[0] - pad.c[0], a[1] - pad.c[1]) > reach + len) continue;
      const n = Math.max(1, Math.ceil(len / 2));
      for (let k = 0; k <= n; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n;
        if (padDistance(pad, x, z) > 0.5) out.push([x, z]);      // (a path across the courts is no way in)
      }
    }
  }
  return out;
}

/**
 * The gate: every opening along the four sides (every 2 m, off the corners) whose way out — the walk and the steps
 * beyond it, GATE_W wide, to APRON + 6 m from the fence — is free of buildings (`blocked`), scored by how far the
 * nearest path or road point is from that way out, plus CLIMB_COST per metre between the pad and the ground at its
 * end (fewer steps); the lowest score wins (no paths near: the gentlest free opening).
 */
function gateOf(pad: CourtPad, ways: ReadonlyArray<Way>, blocked: (x: number, z: number) => boolean, heightAt: (x: number, z: number) => number): CourtPad['gate'] {
  const pts = pathPoints(pad, ways);
  let best: CourtPad['gate'] | null = null, bestScore = Infinity;
  const sides: Array<{ s: number; onU: boolean }> = [{ s: 1, onU: true }, { s: -1, onU: true }, { s: 1, onU: false }, { s: -1, onU: false }];
  for (const { s, onU } of sides) {
    const half = onU ? pad.hv : pad.hu, n: XZ = onU ? [pad.ax[0] * s, pad.ax[1] * s] : [-pad.ax[1] * s, pad.ax[0] * s];
    const t: XZ = [-n[1], n[0]];
    for (let along = -half + GATE_W; along <= half - GATE_W + 1e-6; along += 2) {
      const at = onU ? toWorld(pad.c, pad.ax, s * pad.hu, along) : toWorld(pad.c, pad.ax, along, s * pad.hv);
      let free = true;
      for (let d = 0.5; d <= APRON + 6 && free; d += 1) for (const l of [-GATE_W / 2, 0, GATE_W / 2]) if (blocked(at[0] + n[0] * d + t[0] * l, at[1] + n[1] * d + t[1] * l)) { free = false; break; }
      if (!free) continue;
      const reach = APRON + 6, ex = at[0] + n[0] * reach, ez = at[1] + n[1] * reach;
      let near = pts.length ? Infinity : 0;
      for (const p of pts) {
        const s = Math.max(0, Math.min(reach, (p[0] - at[0]) * n[0] + (p[1] - at[1]) * n[1]));
        near = Math.min(near, Math.hypot(p[0] - at[0] - n[0] * s, p[1] - at[1] - n[1] * s));
      }
      const score = near + CLIMB_COST * Math.abs(heightAt(ex, ez) - pad.level);
      if (score < bestScore - 1e-6) { bestScore = score; best = { at, out: n, width: GATE_W }; }
    }
  }
  return best ?? { at: toWorld(pad.c, pad.ax, 0, -pad.hv), out: [pad.ax[1], -pad.ax[0]], width: GATE_W };
}

/**
 * Open the fences where a mapped outdoor flight runs into them (the real way in: Sunset Canyon's stairway up onto the
 * upper row ends at its fence): each flight's line, carried on 2 m past both ends, that crosses a fence adds an
 * opening there (world/terrain.ts, once the zone's stairs file is read). Mutates pad.openings.
 */
export function openFencesForFlights(pads: ReadonlyArray<CourtPad>, flights: ReadonlyArray<{ line: XZ[]; skip?: boolean }>): number {
  let n = 0;
  const ways: Way[] = flights.filter((f) => !f.skip && f.line.length >= 2).map((f) => {
    const a = f.line[0], b = f.line[f.line.length - 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / l * 2, uz = (b[1] - a[1]) / l * 2;
    return { points: [[a[0] - ux, a[1] - uz], ...f.line.slice(1, -1), [b[0] + ux, b[1] + uz]] };
  });
  for (const pad of pads) {
    for (const o of wayCrossings(pad, ways)) {
      if ([pad.gate.at, ...pad.openings].some((q) => Math.hypot(q[0] - o[0], q[1] - o[1]) < GATE_W * 1.5)) continue;
      pad.openings.push(o); n++;
    }
  }
  return n;
}

/** Where ways cross the pad's fence line, off the corners, at least 3 m apart. */
function wayCrossings(pad: CourtPad, ways: ReadonlyArray<Way>): XZ[] {
  const out: XZ[] = [], reach = Math.hypot(pad.hu, pad.hv) + 2;
  for (const w of ways) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i], b = w.points[i + 1];
      if (Math.hypot(a[0] - pad.c[0], a[1] - pad.c[1]) > reach + Math.hypot(b[0] - a[0], b[1] - a[1])) continue;
      const [ua, va] = toLocal(pad.c, pad.ax, a[0], a[1]), [ub, vb] = toLocal(pad.c, pad.ax, b[0], b[1]);
      for (const [onU, side] of [[true, pad.hu], [true, -pad.hu], [false, pad.hv], [false, -pad.hv]] as const) {
        const pa = onU ? ua : va, pb = onU ? ub : vb;
        if ((pa - side) * (pb - side) > 0 || pa === pb) continue;
        const t = (side - pa) / (pb - pa), along = onU ? va + (vb - va) * t : ua + (ub - ua) * t, half = onU ? pad.hv : pad.hu;
        if (Math.abs(along) > half - GATE_W) continue;
        const p = onU ? toWorld(pad.c, pad.ax, side, along) : toWorld(pad.c, pad.ax, along, side);
        if (!out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3)) out.push(p);
      }
    }
  }
  return out;
}

export interface HeightGrid { x0: number; z0: number; cell: number; nx: number; nz: number }

/**
 * Level the heightfield `h` (rows of constant z, x fastest) under the pads, in place: nodes within APRON of a pad
 * rectangle go to its level, nodes beyond ease back to the lidar over the cut / fill slope (see the header). Where two
 * pads compete for a node the nearer rectangle wins. Returns how many nodes moved by more than 5 cm.
 */
export function levelCourtPads(pads: ReadonlyArray<CourtPad>, h: Float32Array, g: HeightGrid): number {
  const best = new Map<number, { d: number; pad: CourtPad }>();
  for (const pad of pads) {
    const r = Math.hypot(pad.hu, pad.hv) + APRON + BANK_MAX;
    const i0 = Math.max(0, Math.floor((pad.c[0] - r - g.x0) / g.cell)), i1 = Math.min(g.nx - 1, Math.ceil((pad.c[0] + r - g.x0) / g.cell));
    const j0 = Math.max(0, Math.floor((pad.c[1] - r - g.z0) / g.cell)), j1 = Math.min(g.nz - 1, Math.ceil((pad.c[1] + r - g.z0) / g.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = padDistance(pad, g.x0 + i * g.cell, g.z0 + j * g.cell);
      if (d >= APRON + BANK_MAX) continue;
      const k = j * g.nx + i, cur = best.get(k);
      if (!cur || d < cur.d) best.set(k, { d, pad });
    }
  }
  let moved = 0;
  const out: Array<[number, number]> = [];
  for (const [k, { d, pad }] of best) {
    const was = h[k], diff = pad.level - was;
    let y = pad.level;
    if (d > APRON) {
      const bank = Math.min(BANK_MAX, Math.max(BANK_MIN, Math.abs(diff) * BANK_RATIO));
      const t = (d - APRON) / bank;
      if (t >= 1) continue;
      const w = 1 - t * t * (3 - 2 * t);
      y = was + w * diff;
    }
    out.push([k, y]);
    if (Math.abs(y - was) > 0.05) moved++;
  }
  for (const [k, y] of out) h[k] = y;
  return moved;
}

/**
 * Steps from each pad's walk to the ground (on the LEVELLED heightfield `heightAt`): straight out of the gate, from
 * where the walk ends to where a 15.5 / 30 cm stair line meets the ground. Sets pad.flight (undefined when the walk
 * meets the ground within a step) and returns the flights as one stairs-file entry per pad (world/stairs.ts shape).
 */
export function courtStairs(pads: ReadonlyArray<CourtPad>, heightAt: (x: number, z: number) => number): Array<{ id: string; name: string; flights: Flight[]; materials: Readonly<Record<string, string>> }> {
  const out: Array<{ id: string; name: string; flights: Flight[]; materials: Readonly<Record<string, string>> }> = [];
  for (const pad of pads) {
    pad.flight = undefined;
    if (pad.stadium) continue;
    const { at, out: n } = pad.gate;
    const pt = (d: number): XZ => [at[0] + n[0] * d, at[1] + n[1] * d];
    const g = (d: number): number => { const p = pt(d); return heightAt(p[0], p[1]); };
    // where the level walk ends
    let s0 = 0.5;
    for (let d = 0.5; d <= APRON + 3; d += 0.25) { if (Math.abs(g(d) - pad.level) < 0.04) s0 = d; else break; }
    // the bank: levelCourtPads eased the ground back to the lidar between APRON and APRON + bank (bank from the height
    // difference beyond it), smeared over one more grid cell. The flight spans it from the walk's edge: at least a
    // GOING per riser (where the bank is steeper than a stair the flight runs on past its foot / crest), otherwise as
    // long as the bank (garden steps with a longer going, on the graded bank)
    const beyond = g(APRON + BANK_MAX + 2) - pad.level;
    const bank = Math.min(BANK_MAX, Math.max(BANK_MIN, Math.abs(beyond) * BANK_RATIO));
    let L = Math.max(GOING * 2, APRON + bank + 2 - s0), gEnd = g(s0 + L);
    if (Math.abs(gEnd - pad.level) < STEP_MIN) continue;
    for (let k = 0; k < 8; k++) {
      const need = (Math.abs(gEnd - pad.level) / RISER) * GOING;
      if (need <= L + 0.05) break;
      L = need; gEnd = g(s0 + L);
    }
    const down = gEnd < pad.level, rise = Math.abs(gEnd - pad.level);
    const steps = Math.max(2, Math.round(rise / RISER));
    const near = pt(s0), far = pt(s0 + L);
    const flight: Flight = down
      ? { line: [far, near], bottomY: Math.round(gEnd * 100) / 100, topY: pad.level, steps, width: STAIR_W }
      : { line: [near, far], bottomY: pad.level, topY: Math.round(gEnd * 100) / 100, steps, width: STAIR_W };
    pad.flight = flight;
    out.push({ id: `${pad.id}-steps`, name: 'Tennis court steps', flights: [flight], materials: COURT_STEP_MATERIALS });
  }
  return out;
}

/**
 * Steps between terraces: two pads with parallel sides facing each other across a gap of at most 2 x APRON, at
 * levels more than a step apart, get a flight across the gap from the lower walk to the upper one, in the middle of
 * the stretch where the two sides overlap (both walks are outside the fences, so either gate is then a walk away).
 * Stairs-file entries like courtStairs'; none where the gap is too short for 28 cm goings. Both fences get an opening
 * in line with the flight (pad.openings).
 */
export function terraceStairs(pads: ReadonlyArray<CourtPad>): Array<{ id: string; name: string; flights: Flight[]; materials: Readonly<Record<string, string>> }> {
  const out: Array<{ id: string; name: string; flights: Flight[]; materials: Readonly<Record<string, string>> }> = [];
  for (let i = 0; i < pads.length; i++) for (let j = i + 1; j < pads.length; j++) {
    const a = pads[i], b = pads[j];
    if (Math.abs(a.ax[0] * b.ax[0] + a.ax[1] * b.ax[1]) < SAME_AXIS || Math.abs(a.level - b.level) <= STEP_MIN) continue;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const q of padCorners(b)) { const [u, v] = toLocal(a.c, a.ax, q[0], q[1]); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const gu = Math.max(u0 - a.hu, -a.hu - u1), gv = Math.max(v0 - a.hv, -a.hv - v1);
    const alongV = gv > gu, gap = alongV ? gv : gu;
    if (gap < 1 || gap > 2 * APRON) continue;
    const lo = Math.max(alongV ? -a.hu : -a.hv, alongV ? u0 : v0), hi = Math.min(alongV ? a.hu : a.hv, alongV ? u1 : v1);
    if (hi - lo < GATE_W + 2) continue;                       // the sides barely face each other
    const rise = Math.abs(a.level - b.level), room = gap - 1;
    let steps = Math.max(2, Math.round(rise / RISER));
    if (steps * GOING > room) { steps = Math.floor(room / GOING); if (steps < 2 || rise / steps > 0.2) continue; }
    const run = Math.min(room, Math.max(steps * GOING, (rise / RISER) * GOING));
    const s = alongV ? Math.sign(v0 > a.hv - 1e-6 ? 1 : -1) : Math.sign(u0 > a.hu - 1e-6 ? 1 : -1);
    const mid = (lo + hi) / 2, edge = (alongV ? a.hv : a.hu) + gap / 2;
    const p0 = alongV ? toWorld(a.c, a.ax, mid, s * (edge - run / 2)) : toWorld(a.c, a.ax, s * (edge - run / 2), mid);
    const p1 = alongV ? toWorld(a.c, a.ax, mid, s * (edge + run / 2)) : toWorld(a.c, a.ax, s * (edge + run / 2), mid);
    // p0 is on a's side of the gap, p1 on b's
    const flight: Flight = a.level < b.level
      ? { line: [p0, p1], bottomY: a.level, topY: b.level, steps, width: STAIR_W }
      : { line: [p1, p0], bottomY: b.level, topY: a.level, steps, width: STAIR_W };
    out.push({ id: `${a.id}-${b.id}-steps`, name: 'Tennis court terrace steps', flights: [flight], materials: COURT_STEP_MATERIALS });
    // both fences open where the flight leads (a straight way from one row to the other)
    const fa = alongV ? toWorld(a.c, a.ax, mid, s * a.hv) : toWorld(a.c, a.ax, s * a.hu, mid);
    const fb = alongV ? toWorld(a.c, a.ax, mid, s * (a.hv + gap)) : toWorld(a.c, a.ax, s * (a.hu + gap), mid);
    for (const [pad, o] of [[a, fa], [b, fb]] as const) {
      const [u, v] = toLocal(pad.c, pad.ax, o[0], o[1]);     // onto b's own fence line (the rows may be a degree or two apart)
      const snapped = Math.abs(Math.abs(u) - pad.hu) < Math.abs(Math.abs(v) - pad.hv) ? toWorld(pad.c, pad.ax, Math.sign(u) * pad.hu, v) : toWorld(pad.c, pad.ax, u, Math.sign(v) * pad.hv);
      if (![pad.gate.at, ...pad.openings].some((q) => Math.hypot(q[0] - snapped[0], q[1] - snapped[1]) < GATE_W * 1.5)) pad.openings.push(snapped);
    }
  }
  return out;
}

/** Court step entries in the zone's stairs file (courtStairs / terraceStairs ids). */
export const isCourtStairId = (id: string): boolean => /^court-pad-\d+-(court-pad-\d+-)?steps$/.test(id);
/** Clear margin (m) kept free of street furniture round a fence opening and along a court flight. */
export const OPENING_CLEAR = 0.8;

/**
 * Keep-out for street furniture (pois: lamps, masts, bins, benches...): the fence openings of the pads (the gate and
 * the other openings, GATE_W wide, OPENING_CLEAR beyond on every side) and the court flights (their width plus
 * OPENING_CLEAR, from end to end plus OPENING_CLEAR). A mapped prop standing there would block the way in.
 */
export function courtKeepOut(pads: ReadonlyArray<CourtPad>, flights: ReadonlyArray<Pick<Flight, 'line' | 'width'>>): (x: number, z: number) => boolean {
  const discs = pads.flatMap((p) => (p.stadium ? [] : [p.gate.at, ...p.openings]));
  const r = GATE_W / 2 + OPENING_CLEAR;
  const rects = flights.filter((f) => f.line.length >= 2).map((f) => {
    const a = f.line[0], b = f.line[f.line.length - 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { a, ux: (b[0] - a[0]) / l, uz: (b[1] - a[1]) / l, l, hw: f.width / 2 + OPENING_CLEAR };
  });
  return (x, z) => discs.some((d) => Math.hypot(x - d[0], z - d[1]) <= r)
    || rects.some((q) => { const dx = x - q.a[0], dz = z - q.a[1], s = dx * q.ux + dz * q.uz; return s >= -OPENING_CLEAR && s <= q.l + OPENING_CLEAR && Math.abs(-dx * q.uz + dz * q.ux) <= q.hw; });
}

/** A thin wall along a -> b (both ends included), `t` m thick, as a ring. */
function slab(a: XZ, b: XZ, t: number): [number, number][] {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = (-dz / l) * t / 2, nz = (dx / l) * t / 2;
  return [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]];
}

/** The fence runs of a pad (corner to corner, cut round the gate and the other openings), as [from, to] pairs. */
export function fenceRuns(pad: CourtPad): Array<[XZ, XZ]> {
  if (pad.stadium) return [];
  const k = padCorners(pad), runs: Array<[XZ, XZ]> = [], w = pad.gate.width;
  const holes = [pad.gate.at, ...(pad.openings ?? [])];
  for (let i = 0; i < 4; i++) {
    const a = k[i], b = k[(i + 1) % 4];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), ux = dx / l, uz = dz / l;
    // the openings on this side (their centres lie on the segment), along it
    const on = holes.map((p) => ({ s: (p[0] - a[0]) * ux + (p[1] - a[1]) * uz, off: Math.abs((p[0] - a[0]) * uz - (p[1] - a[1]) * ux) }))
      .filter((h) => h.off < 0.05 && h.s > 0 && h.s < l).map((h) => h.s).sort((p, q) => p - q);
    let s0 = 0;
    for (const s of on) {
      const s1 = Math.max(s0, s - w / 2);
      if (s1 - s0 > 0.05) runs.push([[a[0] + ux * s0, a[1] + uz * s0], [a[0] + ux * s1, a[1] + uz * s1]]);
      s0 = Math.max(s0, s + w / 2);
    }
    if (l - s0 > 0.05) runs.push([[a[0] + ux * s0, a[1] + uz * s0], b]);
  }
  return runs;
}

/** Collision prisms of a pad: its fence (minus the gate) and the nets, with absolute heights. */
export function courtSolids(pad: CourtPad): Array<{ ring: [number, number][]; bottom: number; top: number }> {
  const out: Array<{ ring: [number, number][]; bottom: number; top: number }> = [];
  for (const [a, b] of fenceRuns(pad)) out.push({ ring: slab(a, b, 0.12), bottom: pad.level - 0.5, top: pad.level + FENCE_H });
  for (const c of pad.courts) {
    const v: XZ = [-c.ax[1], c.ax[0]];
    out.push({ ring: slab([c.c[0] - v[0] * NET_HALF, c.c[1] - v[1] * NET_HALF], [c.c[0] + v[0] * NET_HALF, c.c[1] + v[1] * NET_HALF], 0.12), bottom: pad.level - 0.2, top: pad.level + NET_POST_H });
  }
  return out;
}
