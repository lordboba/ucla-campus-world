// ROSE BOWL (zone 'rosebowl', OSM relation/1640891 + stadium POI way/5208863 + pitch way/119369552).
//
// The bowl is modelled as a family of concentric superellipses fitted to the real outline: the inner one is
// the field-level floor (the footprint's hole is a rounded rectangle, exponent ~3.4), the outer one the rim
// (the footprint is a true ellipse once the press-box / gate bumps are ignored). Its axes come from the real pitch polygon, so yard lines and goal
// posts sit exactly on the mapped field. Seating is a continuous rake from field level to a rim walkway;
// 28 numbered vomitories ("section tunnels") are open stair slots that start at a gate in the outer wall and
// surface in the upper bowl, so surfaceAt() stays single valued and a player can walk gate -> seat -> field.
//
// Everything gameplay relevant (layout, sections, surfaceAt, goal posts, field-goal judging) is pure and
// identical for every quality preset; only tessellation and dressing depend on `quality`.
import type { Building, Poi, XZ } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel, LandmarkSolid } from './types.ts';
import { Frame, clamp, finiteRing, fitSuperellipse, hash01, pointInRing, principalAxis, ringCentroid, YD, FT } from './_venue_math.ts';
import { assembleVenue, boxSolid, GeomBuilder, lightTower, makeBuilders, mixHex, paintRoseEmblem, type FlagSpec, type UVRect, type V3, type VenueStats } from './_venue_geom.ts';

export const ROSE_BOWL_ID = 'rose-bowl';
export const ROSE_BOWL_BUILDING_ID = 'relation/1640891';
export const ROSE_BOWL_POI_ID = 'way/5208863';
export const ROSE_BOWL_SECTION_COUNT = 28;

// ------------------------------------------------------------------------------------------------ football

/** American-football field (NCAA): 120 yd x 53 1/3 yd including the two 10 yd end zones. */
export const FOOTBALL = {
  length: 120 * YD, width: (160 * FT), endZone: 10 * YD,
  crossbarHeight: 10 * FT, uprightGap: 18.5 * FT, uprightHeight: 30 * FT, hashFromSideline: 60 * FT,
} as const;

export interface GoalPost {
  id: 'north' | 'south';
  /** Point on the field surface directly below the middle of the crossbar (zone coordinates, y above base). */
  base: [number, number, number];
  /** Unit vector along the crossbar (zone x, z), pointing to the KICKER'S RIGHT (kicker faces along `out`). */
  axis: XZ;
  /** Unit vector pointing from the field through the goal (zone x, z). */
  out: XZ;
  /** Absolute heights (above the landmark base) of the crossbar and of the upright tops. */
  crossbarY: number;
  uprightTopY: number;
  /** Half the inside distance between the uprights (18 ft 6 in / 2). */
  halfWidth: number;
  /** Upright foot points on the crossbar (zone coordinates), left / right as the kicker sees them. */
  left: [number, number, number];
  right: [number, number, number];
}

export type FieldGoalReason = 'good' | 'wide-left' | 'wide-right' | 'under' | 'short';
export interface FieldGoalResult {
  good: boolean;
  reason: FieldGoalReason;
  /** True when the ball passed the goal plane coming from the field. */
  crossed: boolean;
  /** Signed offset along `post.axis` at the crossing (0 = dead centre, positive = kicker's right); NaN when it never crossed. */
  lateral: number;
  /** Height above the crossbar at the crossing (negative = under); NaN when it never crossed. */
  clearance: number;
  /** Zone-coordinate point where the trajectory met the goal plane, when it did. */
  point?: [number, number, number];
}

type Sample = readonly [number, number, number];

/**
 * Judge a kick from sampled ball positions (zone coordinates, y above the landmark base, in flight order).
 * The kick is good when the trajectory crosses the vertical plane of the goal from the field side, between
 * the uprights (which by rule extend upwards indefinitely) and above the crossbar. Only the first crossing
 * counts; a ball that never reaches the plane is 'short'.
 */
export function judgeFieldGoal(samples: readonly Sample[], post: GoalPost): FieldGoalResult {
  const bx = post.base[0], bz = post.base[2];
  for (let i = 1; i < samples.length; i++) {
    const p = samples[i - 1], q = samples[i];
    const d0 = (p[0] - bx) * post.out[0] + (p[2] - bz) * post.out[1];
    const d1 = (q[0] - bx) * post.out[0] + (q[2] - bz) * post.out[1];
    if (d0 < 0 && d1 >= 0) {
      const t = d0 / (d0 - d1);
      const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t, z = p[2] + (q[2] - p[2]) * t;
      const lateral = (x - bx) * post.axis[0] + (z - bz) * post.axis[1];
      const clearance = y - post.crossbarY;
      let reason: FieldGoalReason = 'good';
      if (clearance <= 0) reason = 'under';
      else if (lateral <= -post.halfWidth) reason = 'wide-left';
      else if (lateral >= post.halfWidth) reason = 'wide-right';
      return { good: reason === 'good', reason, crossed: true, lateral, clearance, point: [x, y, z] };
    }
  }
  return { good: false, reason: 'short', crossed: false, lateral: NaN, clearance: NaN };
}

export function isFieldGoalGood(ballTrajectorySamples: readonly Sample[], post: GoalPost): boolean {
  return judgeFieldGoal(ballTrajectorySamples, post).good;
}

/** Drag-free ballistic samples (handy for previews and tests): stops after the ball lands below `floorY`. */
export function sampleKick(origin: Sample, velocity: Sample, dt = 1 / 30, maxSteps = 600, gravity = 9.81, floorY = -Infinity): [number, number, number][] {
  const out: [number, number, number][] = [];
  maxSteps = Number.isFinite(maxSteps) ? Math.min(maxSteps, 20000) : 20000;   // never an unbounded loop
  for (let i = 0; i <= maxSteps; i++) {
    const t = i * dt;
    const y = origin[1] + velocity[1] * t - 0.5 * gravity * t * t;
    out.push([origin[0] + velocity[0] * t, y, origin[2] + velocity[2] * t]);
    if (i > 0 && y < floorY) break;
  }
  return out;
}

// -------------------------------------------------------------------------------------------------- layout

export interface RoseBowlOptions {
  /**
   * How far the field lies below the landmark base (metres, default 0 = field at exterior grade so the model
   * works on un-carved terrain). With a positive depth the integrator must lower / cut the terrain inside
   * the bowl (see RoseBowlModel.terrainCeilingAt).
   */
  fieldDepth?: number;
}

export interface RoseBowlSection {
  /** '1'..'28', clockwise seen from above starting just west of the south end. */
  id: string;
  /** Compass bearing of the section's tunnel from the stadium centre, radians (0 = north, PI/2 = east). */
  angle: number;
  /** Portal where the tunnel stairs surface in the seating (zone x, y above base, zone z). */
  entrance: [number, number, number];
  /** A seat in this section for "find your seat" objectives. */
  seatPos: [number, number, number];
  /** The numbered gate in the outer wall at exterior grade (start of the tunnel). */
  gate: [number, number, number];
}

interface SectionGeo { phi: number; half: number; rise: number; tEmerge: number; }

export interface RoseBowlLayout {
  /** Local frame: origin at midfield, +v along the field towards the south end zone, +u towards the east stand. */
  frame: Frame;
  /** Semi-axes (u, v) of the field-level outline and of the outer wall. */
  ai: number; bi: number; ao: number; bo: number;
  /** Superellipse exponents of those two outlines (2 = ellipse, larger = boxier); interpolated in between. */
  ni: number; no: number;
  fieldY: number;
  rimY: number;
  /** Top of the perimeter parapet. */
  wallTop: number;
  /** Radial parameter (0 = inner ellipse, 1 = outer wall) where the seating meets the rim walkway. */
  tRim: number;
  gateY: number;
  fieldDepth: number;
  sections: RoseBowlSection[];
  goalPosts: [GoalPost, GoalPost];
  /** Internal tunnel geometry, index-aligned with `sections`. */
  slots: SectionGeo[];
}

const TOTAL_RISE = 20;      // field level -> rim walkway, metres
const RIM_WIDTH = 4.6;      // rim walkway incl. parapet
const PARAPET = 1.1;
const STAIR_SLOPE = Math.tan((30 * Math.PI) / 180);
const SLOT_WIDTH = 3.2;     // tunnel width at the outer wall
const DOOR_H = 3.4;

function findPitch(pois: Poi[], centre: XZ | null): Poi | undefined {
  let best: Poi | undefined, bd = Infinity;
  for (const p of pois) {
    if (p.kind !== 'pitch' || !p.ring || p.ring.length !== 4 || !finiteRing(p.ring)) continue;
    if (Math.max(Math.hypot(p.ring[1][0] - p.ring[0][0], p.ring[1][1] - p.ring[0][1]), Math.hypot(p.ring[2][0] - p.ring[1][0], p.ring[2][1] - p.ring[1][1])) < 20) continue; // degenerate rectangle
    const sport = p.tags?.sport ?? '';
    const d = centre ? Math.hypot(p.pos[0] - centre[0], p.pos[1] - centre[1]) : 0;
    if (centre && d > 60) continue;
    const score = d - (sport.includes('american_football') ? 1000 : 0);
    if (score < bd) { bd = score; best = p; }
  }
  return best;
}

function stadiumRing(input: Pick<LandmarkInput, 'buildings' | 'pois'>): { ring: XZ[] | null; hole: XZ[] | null } {
  const b: Building | undefined = input.buildings.find(x => x.id === ROSE_BOWL_BUILDING_ID) ?? input.buildings.find(x => x.kind === 'stadium') ?? input.buildings[0];
  const poi = input.pois.find(p => p.id === ROSE_BOWL_POI_ID) ?? input.pois.find(p => p.kind === 'stadium' && p.ring);
  const ring = finiteRing(b?.footprint) ?? finiteRing(poi?.ring) ?? null;
  let hole: XZ[] | null = null;
  for (const h of b?.holes ?? []) if (finiteRing(h) && (!hole || h.length > hole.length)) hole = h;
  return { ring, hole };
}

/** Pure: recover the bowl's shape from the OSM geometry (or sensible defaults around the origin). */
export function roseBowlLayout(input: Pick<LandmarkInput, 'buildings' | 'pois'>, opts: RoseBowlOptions = {}): RoseBowlLayout {
  const { ring, hole } = stadiumRing(input);
  const pitch = findPitch(input.pois, ring ? ringCentroid(ring) : null);

  let frame: Frame;
  if (pitch?.ring) {
    const r = pitch.ring;
    const cx = (r[0][0] + r[1][0] + r[2][0] + r[3][0]) / 4, cz = (r[0][1] + r[1][1] + r[2][1] + r[3][1]) / 4;
    const e0: XZ = [r[1][0] - r[0][0], r[1][1] - r[0][1]], e1: XZ = [r[2][0] - r[1][0], r[2][1] - r[1][1]];
    let ax = Math.hypot(e0[0], e0[1]) >= Math.hypot(e1[0], e1[1]) ? e0 : e1;
    if (ax[1] < 0) ax = [-ax[0], -ax[1]];
    frame = new Frame(cx, cz, ax[1], -ax[0]);
  } else if (ring) {
    const c = ringCentroid(ring), ax = principalAxis(ring);
    frame = new Frame(c[0], c[1], ax[1], -ax[0]);
  } else frame = new Frame(0, 0, 1, 0);

  let ao = 107, bo = 127, ai = 50, bi = 69, ni = 3.4, no = 2;
  const norm = (u: number, v: number, a: number, b: number, n: number): number => Math.pow(Math.pow(Math.abs(u) / a, n) + Math.pow(Math.abs(v) / b, n), 1 / n);
  if (ring) {
    const local = ring.map(p => frame.toLocal(p[0], p[1]));
    const fit = fitSuperellipse(local, 2, 3);
    if (fit && fit.a > 40 && fit.b > 40) {
      // Shrink to a low percentile of the outline's normalised radius so the wall sits inside the footprint.
      const rho = local.map(([u, v]) => norm(u, v, fit.a, fit.b, fit.n)).sort((p, q) => p - q);
      const s = clamp(rho[Math.floor(rho.length * 0.12)], 0.93, 1);
      ao = fit.a * s; bo = fit.b * s; no = fit.n;
      ai = ao * 0.46; bi = bo * 0.54;
    }
  }
  if (hole) {
    const fit = fitSuperellipse(hole.map(p => frame.toLocal(p[0], p[1])), 2, 5);
    if (fit && fit.a > 25 && fit.b > 35 && fit.a < ao * 0.7 && fit.b < bo * 0.7) { ai = fit.a; bi = fit.b; ni = fit.n; }
  }
  // The field-level outline must hold the gridiron plus a sideline margin.
  const need = norm(FOOTBALL.width / 2 + 2.5, FOOTBALL.length / 2 + 3, ai, bi, ni) / 0.97;
  if (need > 1) { ai *= need; bi *= need; }

  const fieldDepth = Number.isFinite(opts.fieldDepth) ? clamp(opts.fieldDepth as number, 0, 30) : 0;
  const fieldY = 0.12 - fieldDepth;
  const rimY = fieldY + TOTAL_RISE;
  const meanWidth = (ao - ai + bo - bi) / 2;
  const tRim = 1 - RIM_WIDTH / meanWidth;
  const gateY = 0.12;

  const slots: SectionGeo[] = [];
  const sections: RoseBowlSection[] = [];
  const step = (Math.PI * 2) / ROSE_BOWL_SECTION_COUNT;
  const base: Omit<RoseBowlLayout, 'sections' | 'goalPosts'> = { frame, ai, bi, ao, bo, ni, no, fieldY, rimY, wallTop: rimY + PARAPET, tRim, gateY, fieldDepth, slots };
  const q0: XZ = [0, 0], q1: XZ = [0, 0];
  for (let k = 0; k < ROSE_BOWL_SECTION_COUNT; k++) {
    const phi = (k + 0.5) * step;
    bowlUV(base, phi, 0, q0); bowlUV(base, phi, 1, q1);
    const width = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);           // radial depth of the stand at phi
    bowlUV(base, phi - 0.005, 1, q0); bowlUV(base, phi + 0.005, 1, q1);
    const arc = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) / 0.01;      // |dP/dphi| on the outer wall
    const rise = width * STAIR_SLOPE;
    const tEmerge = (gateY + rise - fieldY) / (rise + TOTAL_RISE / tRim);
    slots.push({ phi, half: SLOT_WIDTH / 2 / arc, rise, tEmerge });
  }
  for (let k = 0; k < ROSE_BOWL_SECTION_COUNT; k++) {
    const g = slots[k];
    const P = (phi: number, t: number): [number, number, number] => {
      bowlUV(base, phi, t, q0);
      const x = frame.x(q0[0], q0[1]), z = frame.z(q0[0], q0[1]);
      return [x, bowlSurface(base, x, z) ?? gateY, z];
    };
    const gate = P(g.phi, 1 - 0.5 / (g.rise / STAIR_SLOPE));
    const entrance = P(g.phi, g.tEmerge - 0.03);
    const seatT = 0.14 + 0.36 * hash01(k * 7 + 3);
    const seatPos = P(g.phi + step * (0.2 + 0.18 * hash01(k * 13 + 1)), seatT);
    sections.push({ id: String(k + 1), angle: Math.atan2(gate[0] - frame.ox, -(gate[2] - frame.oz)), entrance, seatPos, gate });
  }

  const mkPost = (id: 'north' | 'south', sign: number): GoalPost => {
    const v = (sign * FOOTBALL.length) / 2, hw = FOOTBALL.uprightGap / 2;
    const out: XZ = [-frame.uz * sign, frame.ux * sign];
    const axis: XZ = [-out[1], out[0]];            // the kicker's right: east at the north goal, west at the south goal
    const cy = fieldY + FOOTBALL.crossbarHeight, bx = frame.x(0, v), bz = frame.z(0, v);
    return {
      id, base: [bx, fieldY, bz], axis, out, crossbarY: cy, uprightTopY: cy + FOOTBALL.uprightHeight, halfWidth: hw,
      left: [bx - axis[0] * hw, cy, bz - axis[1] * hw], right: [bx + axis[0] * hw, cy, bz + axis[1] * hw],
    };
  };
  return { ...base, sections, goalPosts: [mkPost('north', -1), mkPost('south', 1)] };
}

type BowlCore = Omit<RoseBowlLayout, 'sections' | 'goalPosts'>;

/** Local (u, v) of the bowl point at angle phi (0 = south end, clockwise seen from above) and radial parameter t. */
function bowlUV(L: BowlCore, phi: number, t: number, out: XZ): XZ {
  const s = Math.sin(phi), c = Math.cos(phi), e = 2 / (L.ni + (L.no - L.ni) * t);
  out[0] = -(L.ai + (L.ao - L.ai) * t) * Math.sign(s) * Math.pow(Math.abs(s), e);
  out[1] = (L.bi + (L.bo - L.bi) * t) * Math.sign(c) * Math.pow(Math.abs(c), e);
  return out;
}

/** Superellipse level of local (u, v) at radial parameter t: < 1 inside that outline, > 1 outside. */
function bowlLevel(L: BowlCore, u: number, v: number, t: number): number {
  const n = L.ni + (L.no - L.ni) * t;
  return Math.pow(Math.abs(u) / (L.ai + (L.ao - L.ai) * t), n) + Math.pow(Math.abs(v) / (L.bi + (L.bo - L.bi) * t), n);
}

/** Radial parameter of local point (u, v): 0 on the field outline, 1 on the outer wall (monotonic, bisection). */
function radialT(L: BowlCore, u: number, v: number): number {
  let lo = 0, hi = 1;
  for (let i = 0; i < 22; i++) {
    const t = (lo + hi) / 2;
    if (bowlLevel(L, u, v, t) > 1) lo = t; else hi = t;
  }
  return (lo + hi) / 2;
}

function bowlPhi(L: BowlCore, u: number, v: number, t: number): number {
  const h = (L.ni + (L.no - L.ni) * t) / 2;
  const su = Math.pow(Math.abs(u) / (L.ai + (L.ao - L.ai) * t), h), cv = Math.pow(Math.abs(v) / (L.bi + (L.bo - L.bi) * t), h);
  const phi = Math.atan2(u > 0 ? -su : su, v < 0 ? -cv : cv);
  return phi < 0 ? phi + Math.PI * 2 : phi;
}

function bowlSurface(L: BowlCore, x: number, z: number): number | undefined {
  const u = L.frame.u(x, z), v = L.frame.v(x, z);
  if (!(bowlLevel(L, u, v, 1) <= 1)) return undefined;      // outside the wall, or NaN input
  if (bowlLevel(L, u, v, 0) <= 1) return L.fieldY;
  const t = radialT(L, u, v);
  const stand = t >= L.tRim ? L.rimY : L.fieldY + (t / L.tRim) * (L.rimY - L.fieldY);
  const phi = bowlPhi(L, u, v, t);
  const step = (Math.PI * 2) / L.slots.length;
  const k = Math.min(L.slots.length - 1, Math.floor(phi / step));
  const g = L.slots[k];
  if (Math.abs(phi - g.phi) <= g.half) {
    const stair = L.gateY + (1 - t) * g.rise;
    if (stair < stand) return stair;
  }
  return stand;
}

/**
 * Walkable height above the landmark base at zone (x, z): the field, the seating rake, a tunnel stair or the
 * rim walkway; undefined outside the outer wall. Pure and allocation free.
 */
export function roseBowlSurfaceAt(layout: RoseBowlLayout, x: number, z: number): number | undefined {
  return bowlSurface(layout, x, z);
}

/**
 * Zone point [x, y, z] at bowl coordinates (phi, t): phi runs clockwise (seen from above) from the south end
 * (section k is centred on phi = (k - 0.5) * 2PI / 28), t is 0 at the field edge, `layout.tRim` at the top
 * row and 1 at the outer wall; y is the walkable height there. Handy for seating crowds or NPCs.
 */
export function roseBowlPoint(layout: RoseBowlLayout, phi: number, t: number): [number, number, number] {
  const q = bowlUV(layout, phi, t, [0, 0]);
  const x = layout.frame.x(q[0], q[1]), z = layout.frame.z(q[0], q[1]);
  return [x, bowlSurface(layout, x, z) ?? layout.gateY, z];
}

/** Inverse of roseBowlPoint for points between the field edge and the wall (t is clamped to 0..1). */
export function roseBowlCoords(layout: RoseBowlLayout, x: number, z: number): { phi: number; t: number } {
  const u = layout.frame.u(x, z), v = layout.frame.v(x, z);
  const t = bowlLevel(layout, u, v, 1) >= 1 ? 1 : bowlLevel(layout, u, v, 0) <= 1 ? 0 : radialT(layout, u, v);
  return { phi: bowlPhi(layout, u, v, t), t };
}

/** Section whose wedge contains zone point (x, z) (by angle around the bowl), e.g. to check "in your section". */
export function roseBowlSectionAt(layout: RoseBowlLayout, x: number, z: number): RoseBowlSection {
  const u = layout.frame.u(x, z), v = layout.frame.v(x, z);
  const t = bowlLevel(layout, u, v, 1) >= 1 ? 1 : bowlLevel(layout, u, v, 0) <= 1 ? 0 : radialT(layout, u, v);
  const phi = bowlPhi(layout, u, v, t);
  const n = layout.sections.length, i = Math.floor((phi / (Math.PI * 2)) * n);
  return layout.sections[i >= 0 && i < n ? i : 0];           // NaN input falls back to section 1
}

// --------------------------------------------------------------------------------------------------- model

export interface RoseBowlModel extends LandmarkModel {
  layout: RoseBowlLayout;
  sections: RoseBowlSection[];
  goalPosts: [GoalPost, GoalPost];
  stats: VenueStats;
  /**
   * Highest terrain the model tolerates at (x, z) (just under its walkable surface), undefined outside the
   * bowl. Integrators with a heightfield should clamp ground vertices to it; required when fieldDepth > 0.
   */
  terrainCeilingAt(x: number, z: number): number | undefined;
}

interface Detail { arcade: boolean; tiers: number; nb: number; fieldSeg: number; hash: 0 | 1 | 2; flags: number; poleSeg: number; pilasters: boolean; atlas: number; }
const DETAIL: Record<QualityPreset, Detail> = {
  phone: { arcade: false, tiers: 12, nb: 1, fieldSeg: 32, hash: 0, flags: 14, poleSeg: 5, pilasters: false, atlas: 1024 },
  laptop: { arcade: true, tiers: 24, nb: 1, fieldSeg: 48, hash: 1, flags: 28, poleSeg: 6, pilasters: true, atlas: 1024 },
  desktop: { arcade: true, tiers: 44, nb: 2, fieldSeg: 72, hash: 2, flags: 28, poleSeg: 8, pilasters: true, atlas: 2048 },
};
export const ROSE_BOWL_TRIANGLE_BUDGET: Record<QualityPreset, number> = { phone: 9000, laptop: 20000, desktop: 40000 };

const C = {
  wallBase: 0xb3a995, wallUpper: 0xe6dfd0, recess: 0xc9bfa9, clay: 0xb5774f, bench: 0xe9e9e4, pilaster: 0xf1ece0, concrete: 0xa7a299, stair: 0x8c877d, rim: 0xbdb8ac,
  seatA: 0xb4bcc4, seatB: 0xa2abb5, seatUpperA: 0xc2c7cb, seatUpperB: 0xb0b6bb, premiumA: 0x9a2a3a, premiumB: 0x86222f, riser: 0x666b70,
  grassA: 0x3f8f3c, grassB: 0x378236, surround: 0x2f6e33, endZone: 0x2a6cab, white: 0xf4f4ef, gold: 0xf2c81e,
  press: 0xd9d4c8, pressDark: 0x55606b, glass: 0x23364a, board: 0x1a1d22, facade: 0xe9e2d2, arch: 0x2b2622, signPanel: 0x16382a,
};

export function createRoseBowl(input: LandmarkInput, opts: RoseBowlOptions = {}): RoseBowlModel {
  const L = roseBowlLayout(input, opts);
  const D = DETAIL[input.quality];
  const { frame, ai, bi, ao, bo, fieldY, rimY, wallTop, tRim, gateY } = L;
  const B = makeBuilders(frame, D.atlas);
  const sb = B.solid, db = B.decal, lb = B.line, gb = B.glass, tb = B.sign, atlas = B.atlas;
  const R = rimY - fieldY, meanWidth = (ao - ai + bo - bi) / 2;
  const pq: XZ = [0, 0];
  const P = (phi: number, t: number, y: number): V3 => { bowlUV(L, phi, t, pq); return [pq[0], y, pq[1]]; };
  const step = (Math.PI * 2) / ROSE_BOWL_SECTION_COUNT;
  const N = D.tiers;
  const solids: LandmarkSolid[] = [];
  const grapple: [number, number, number][] = [];
  const G = (p: V3): void => { grapple.push([frame.x(p[0], p[2]), p[1], frame.z(p[0], p[2])]); };

  // ---- seating bowl, tunnels, rim walkway and outer wall, one section at a time -----------------------
  const numCell = (k: number): UVRect => atlas.text(String(k + 1), 96, 60, { bg: '#1f4f8a', color: '#ffffff', pad: 6 });
  for (let k = 0; k < ROSE_BOWL_SECTION_COUNT; k++) {
    const g = L.slots[k];
    const phis: number[] = [];
    for (let i = 0; i <= D.nb; i++) phis.push(k * step + ((g.phi - g.half - k * step) * i) / D.nb);
    for (let i = 0; i <= D.nb; i++) phis.push(g.phi + g.half + (((k + 1) * step - g.phi - g.half) * i) / D.nb);
    const je = Math.min(N, Math.ceil((g.tEmerge / tRim) * N));
    const stair = (t: number): number => gateY + (1 - t) * g.rise;
    const premium = k >= 5 && k <= 8;
    for (let c = 0; c < phis.length - 1; c++) {
      const p0 = phis[c], p1 = phis[c + 1], slot = c === D.nb;
      for (let j = 0; j < N; j++) {
        const t0 = (j / N) * tRim, t1 = ((j + 1) / N) * tRim;
        const h = fieldY + ((j + 0.5) / N) * R, hPrev = j === 0 ? fieldY : fieldY + ((j - 0.5) / N) * R;
        if (slot && j >= je) {
          for (const p of [p0, p1]) sb.quad(P(p, t0, stair(t0)), P(p, t1, stair(t1)), P(p, t1, h), P(p, t0, h), C.concrete);
          continue;
        }
        const frac = j / N;
        const tread = premium && frac < 0.45 ? (j & 1 ? C.premiumA : C.premiumB) : frac < 0.5 ? (j & 1 ? C.seatA : C.seatB) : (j & 1 ? C.seatUpperA : C.seatUpperB);
        sb.quad(P(p0, t0, hPrev), P(p1, t0, hPrev), P(p1, t0, h), P(p0, t0, h), mixHex(tread, C.riser, 0.45));
        sb.quad(P(p0, t0, h), P(p1, t0, h), P(p1, t1, h), P(p0, t1, h), tread);
      }
      const hLast = fieldY + ((N - 0.5) / N) * R;
      if (slot) {
        for (const p of [p0, p1]) sb.quad(P(p, tRim, stair(tRim)), P(p, 1, stair(1)), P(p, 1, rimY), P(p, tRim, rimY), C.concrete);
        const ts = (je / N) * tRim;
        sb.quad(P(p0, ts, stair(ts)), P(p1, ts, stair(ts)), P(p1, 1, gateY), P(p0, 1, gateY), C.stair);
        // portal frame + number facing the field, and the numbered gate outside
        const hs = stair(ts);
        sb.beam(P(p0, ts, hs), P(p0, ts, hs + 3.1), 0.22, C.pressDark);
        sb.beam(P(p1, ts, hs), P(p1, ts, hs + 3.1), 0.22, C.pressDark);
        sb.quad(P(p0, ts + 0.002, hs + 2.2), P(p1, ts + 0.002, hs + 2.2), P(p1, ts + 0.002, hs + 3.3), P(p0, ts + 0.002, hs + 3.3), 0x1f4f8a);
        const cell = numCell(k);
        tb.quad(P(p0, ts, hs + 2.25), P(p1, ts, hs + 2.25), P(p1, ts, hs + 3.25), P(p0, ts, hs + 3.25), 0xffffff, cell);
        tb.quad(P(p1, 1.004, DOOR_H + 0.35), P(p0, 1.004, DOOR_H + 0.35), P(p0, 1.004, DOOR_H + 2.1), P(p1, 1.004, DOOR_H + 2.1), 0xffffff, cell);
        sb.quad(P(p0, 1, DOOR_H), P(p1, 1, DOOR_H), P(p1, 1, wallTop), P(p0, 1, wallTop), C.wallUpper);
      } else {
        sb.quad(P(p0, tRim, hLast), P(p1, tRim, hLast), P(p1, tRim, rimY), P(p0, tRim, rimY), C.riser);
        sb.quad(P(p0, tRim, rimY), P(p1, tRim, rimY), P(p1, 1, rimY), P(p0, 1, rimY), C.rim);
        sb.quad(P(p0, 1, 0), P(p1, 1, 0), P(p1, 1, DOOR_H), P(p0, 1, DOOR_H), C.wallBase);
        sb.quad(P(p0, 1, DOOR_H), P(p1, 1, DOOR_H), P(p1, 1, wallTop), P(p0, 1, wallTop), C.wallUpper);
        if (D.arcade) {
          // recessed arched bay: the arcade rhythm of the exterior
          const pc = (p0 + p1) / 2, hp = (p1 - p0) * 0.33, ay0 = DOOR_H + 1.2, ay1 = wallTop - 5.2, to = 1.003;
          const ry = Math.min(3.2, hp * (g.rise / STAIR_SLOPE) * 0.9);
          db.quad(P(pc + hp, to, ay0), P(pc - hp, to, ay0), P(pc - hp, to, ay1), P(pc + hp, to, ay1), C.recess);
          for (let a = 0; a < 5; a++) {
            const a0 = (a / 5) * Math.PI, a1 = ((a + 1) / 5) * Math.PI;
            db.tri(P(pc, to, ay1), P(pc + hp * Math.cos(a0), to, ay1 + ry * Math.sin(a0)), P(pc + hp * Math.cos(a1), to, ay1 + ry * Math.sin(a1)), C.recess);
          }
        }
      }
    }
    // collision: the wall arc from this tunnel to the next, and the lintel over the gate
    const next = L.slots[(k + 1) % ROSE_BOWL_SECTION_COUNT];
    const a0 = g.phi + g.half, a1 = (k + 1.5) * step - next.half;
    const tin = 1 - 1.1 / meanWidth;
    const arcPts = 4;                                  // collision is the same for every quality preset
    const outer: XZ[] = [], inner: XZ[] = [];
    for (let i = 0; i <= arcPts; i++) {
      const p = a0 + ((a1 - a0) * i) / arcPts;
      const o = P(p, 1, 0), q = P(p, tin, 0);
      outer.push(frame.toZone(o[0], o[2])); inner.push(frame.toZone(q[0], q[2]));
    }
    solids.push({ ring: [...outer, ...inner.reverse()], bottom: Math.min(0, fieldY), top: wallTop });
    const l0 = P(g.phi - g.half, 1, 0), l1 = P(g.phi + g.half, 1, 0), l2 = P(g.phi + g.half, tin, 0), l3 = P(g.phi - g.half, tin, 0);
    solids.push({ ring: [frame.toZone(l0[0], l0[2]), frame.toZone(l1[0], l1[2]), frame.toZone(l2[0], l2[2]), frame.toZone(l3[0], l3[2])], bottom: DOOR_H, top: wallTop });

    if (D.pilasters) {
      const pb = k * step, o = P(pb, 1.004, 0);
      const ta = P(pb - 0.01, 1, 0), tc = P(pb + 0.01, 1, 0);
      const rot = Math.atan2(tc[2] - ta[2], tc[0] - ta[0]);              // tangent direction of the wall
      sb.box(o[0], 0, o[2], 1.3, wallTop + 0.4, 1.0, C.pilaster, rot);
    }
    if (k % 2 === 0) G(P(k * step, 1, wallTop));
  }

  // ---- field ----------------------------------------------------------------------------------------
  const hw = FOOTBALL.width / 2, hl = FOOTBALL.length / 2, gl = hl - FOOTBALL.endZone;
  {
    const ell: XZ[] = [];
    for (let i = 0; i < D.fieldSeg; i++) { const q = P((i / D.fieldSeg) * Math.PI * 2, 0, 0); ell.push([q[0], q[2]]); }
    const innerEll = ell.map(([u, v]) => [u * 0.93, v * 0.95] as XZ);
    db.poly(ell, fieldY, C.clay, [innerEll]);
    db.poly(innerEll, fieldY, C.surround, [[[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]]]);
    for (const s of [-1, 1]) {
      sb.box(s * (hw + 5.2), fieldY, 0, 0.6, 0.5, 44, C.bench);
      lb.strip([[s * (hw + 2), -25 * YD], [s * (hw + 3.8), -25 * YD], [s * (hw + 3.8), 25 * YD], [s * (hw + 2), 25 * YD]], fieldY + 0.03, 0.2, C.white);
    }
    for (let i = 0; i < 20; i++) {
      const v0 = -gl + i * 5 * YD;
      db.rect(0, v0 + 2.5 * YD, fieldY, hw * 2, 5 * YD, i & 1 ? C.grassA : C.grassB);
    }
    db.rect(0, -(gl + hl) / 2, fieldY, hw * 2, FOOTBALL.endZone, C.endZone);
    db.rect(0, (gl + hl) / 2, fieldY, hw * 2, FOOTBALL.endZone, C.endZone);
    const ly = fieldY + 0.03;
    lb.strip([[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]], ly, 0.3, C.white, true);
    for (let i = 0; i <= 20; i++) lb.rect(0, -gl + i * 5 * YD, ly, hw * 2, i === 0 || i === 20 ? 0.32 : 0.2, C.white);
    if (D.hash > 0) {
      const rows = D.hash === 2 ? [-hw + 0.5, -hw + FOOTBALL.hashFromSideline, hw - FOOTBALL.hashFromSideline, hw - 0.5] : [-hw + FOOTBALL.hashFromSideline, hw - FOOTBALL.hashFromSideline];
      for (let y = 1; y < 100; y++) {
        if (y % 5 === 0) continue;
        for (const u of rows) lb.rect(u, -gl + y * YD, ly, 0.62, 0.12, C.white);
      }
    }
    // painted numbers, end-zone lettering and the midfield emblem (atlas)
    const numStyle = { color: '#f4f4ef', font: '700 %px Georgia, "Times New Roman", serif' };
    const cells = new Map<number, UVRect>();
    for (const n of [10, 20, 30, 40, 50]) cells.set(n, atlas.text(String(n).split('').join(' '), 128, 64, numStyle));
    for (let i = 2; i <= 18; i += 2) {
      const n = 10 * Math.min(i / 2, 10 - i / 2), v = -gl + i * 5 * YD, cell = cells.get(n)!;
      tb.rect(-hw + 9 * YD, v, ly, 6.4, 3, 0xffffff, Math.PI / 2, cell);
      tb.rect(hw - 9 * YD, v, ly, 6.4, 3, 0xffffff, -Math.PI / 2, cell);
    }
    const ezStyle = { color: '#f2c81e', stroke: '#16345c', font: '900 %px Georgia, "Times New Roman", serif' };
    tb.rect(0, -(gl + hl) / 2, ly, 36, 6.4, 0xffffff, Math.PI, atlas.text('U C L A', 640, 112, ezStyle));
    tb.rect(0, (gl + hl) / 2, ly, 36, 6.4, 0xffffff, 0, atlas.text('B R U I N S', 640, 112, ezStyle));
    tb.rect(0, 0, ly, 10, 10, 0xffffff, Math.PI / 2, atlas.paint(160, 160, paintRoseEmblem));
  }
  for (const gp of L.goalPosts) {
    const s = gp.id === 'south' ? 1 : -1, v = s * hl, cy = gp.crossbarY, hwp = gp.halfWidth;
    sb.beam([0, fieldY, v + s * 1.9], [0, cy - 0.9, v + s * 1.9], 0.24, C.gold);
    sb.beam([0, cy - 0.9, v + s * 1.9], [0, cy, v], 0.2, C.gold);
    sb.beam([-hwp, cy, v], [hwp, cy, v], 0.18, C.gold);
    sb.beam([-hwp, cy, v], [-hwp, gp.uprightTopY, v], 0.14, C.gold);
    sb.beam([hwp, cy, v], [hwp, gp.uprightTopY, v], 0.14, C.gold);
    G([-hwp, gp.uprightTopY, v]); G([hwp, gp.uprightTopY, v]);
    solids.push(boxSolid(frame, 0, v + s * 1.9, 0.5, 0.5, fieldY, cy));
  }

  // ---- south facade + double-faced board (scoreboard inside, ROSE BOWL sign outside) --------------------
  const boardCell = atlas.paint(640, 180, (ctx, x, y, w, h) => {
    ctx.fillStyle = '#0c1016'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#16345c'; ctx.fillRect(x, y, w, h * 0.2);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f2c81e'; ctx.font = `700 ${h * 0.14}px Arial, sans-serif`;
    ctx.fillText('ROSE BOWL STADIUM  ·  PASADENA', x + w / 2, y + h * 0.11);
    ctx.fillStyle = '#ffffff'; ctx.font = `700 ${h * 0.17}px Arial, sans-serif`;
    ctx.fillText('BRUINS', x + w * 0.17, y + h * 0.36); ctx.fillText('GUEST', x + w * 0.83, y + h * 0.36);
    ctx.fillStyle = '#ffb52e'; ctx.font = `700 ${h * 0.34}px "Courier New", monospace`;
    ctx.fillText('00', x + w * 0.17, y + h * 0.7); ctx.fillText('00', x + w * 0.83, y + h * 0.7);
    ctx.fillStyle = '#ff5a4a'; ctx.fillText('15:00', x + w * 0.5, y + h * 0.52);
    ctx.fillStyle = '#c9d2dc'; ctx.font = `700 ${h * 0.13}px Arial, sans-serif`;
    ctx.fillText('QTR 1   ·   1ST & 10', x + w * 0.5, y + h * 0.86);
  });
  const signCell = atlas.paint(1020, 180, (ctx, x, y, w, h) => {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.font = `italic 900 ${h * 0.74}px Georgia, "Times New Roman", serif`;
    for (const [word, fx] of [['ROSE', 0.22], ['BOWL', 0.78]] as const) {
      ctx.lineWidth = h * 0.1; ctx.strokeStyle = '#7d1020'; ctx.strokeText(word, x + w * fx, y + h * 0.53);
      ctx.fillStyle = '#fff7ea'; ctx.fillText(word, x + w * fx, y + h * 0.53);
    }
    paintRoseEmblem(ctx, x + w * 0.5 - h * 0.5, y, h, h);
  });
  const backCell = atlas.text('PASADENA  ·  CALIFORNIA', 640, 90, { color: '#f4efe2', font: '700 %px Georgia, serif' });
  const bw = 34, bh = 9.5, by0 = rimY + 3.6;
  for (const s of [1, -1]) {
    const v = s * (bo - 1.1);
    sb.box(0, by0, v, bw, bh, 1.6, C.board, 0, true);
    for (const u of [-13, 13]) sb.box(u, rimY, v, 1.3, 3.6, 1.3, C.pressDark);
    const fin = v - s * 0.86, fout = v + s * 0.86;
    // inward face: scoreboard (viewer inside looks along +s*v, so east is on the left for s = 1)
    tb.quad([s * 16.4, by0 + 0.5, fin], [-s * 16.4, by0 + 0.5, fin], [-s * 16.4, by0 + bh - 0.5, fin], [s * 16.4, by0 + bh - 0.5, fin], 0xffffff, boardCell);
    if (s === 1) {
      sb.quad([-16.5, by0 + 0.4, fout + 0.02], [16.5, by0 + 0.4, fout + 0.02], [16.5, by0 + bh - 0.4, fout + 0.02], [-16.5, by0 + bh - 0.4, fout + 0.02], C.signPanel);
      tb.quad([-16, by0 + 1.9, fout + 0.04], [16, by0 + 1.9, fout + 0.04], [16, by0 + 7.55, fout + 0.04], [-16, by0 + 7.55, fout + 0.04], 0xffffff, signCell);
    } else {
      tb.quad([13, by0 + 3, fout], [-13, by0 + 3, fout], [-13, by0 + 6.6, fout], [13, by0 + 6.6, fout], 0xffffff, backCell);
    }
    G([-bw / 2, by0 + bh, v]); G([bw / 2, by0 + bh, v]);
  }
  {
    // The two southernmost tunnels (sections 1 and 28) pass THROUGH the facade: its outer bays are real gateways.
    const fv = bo + 0.6, fd = 7, front = fv + fd / 2, pass = 2.1;
    const gu = Math.abs(P(L.slots[0].phi, 1, 0)[0]), wing = 5.2, lint = DOOR_H + 0.9;
    sb.box(0, 0, fv, 2 * (gu - pass), rimY, fd, C.facade);
    solids.push(boxSolid(frame, 0, fv, 2 * (gu - pass), fd, 0, rimY + 1.3));
    for (const s of [-1, 1]) {
      const wu = s * (gu + pass + wing / 2);
      sb.box(wu, 0, fv, wing, rimY, fd, C.facade);
      sb.box(s * gu, lint, fv, 2 * pass, rimY - lint, fd, C.facade, 0, true);
      sb.box(s * (gu + pass + wing - 0.3), 0, front + 0.3, 2.2, rimY + 1.3, 1.4, C.pilaster);
      solids.push(boxSolid(frame, wu, fv, wing, fd, 0, rimY + 1.3));
      solids.push(boxSolid(frame, s * gu, fv, 2 * pass, fd, lint, rimY + 1.3));
    }
    sb.box(0, rimY, front - 0.4, 2 * (gu + pass + wing) + 1, 1.3, 0.8, C.pilaster);
    const sp = gu / 2, fz = front + 0.03;
    for (let i = -2; i <= 2; i++) {
      const cu0 = i * sp, gateway = Math.abs(i) === 2;
      if (!gateway) db.quad([cu0 - 1.9, 0.05, fz], [cu0 + 1.9, 0.05, fz], [cu0 + 1.9, 8.6, fz], [cu0 - 1.9, 8.6, fz], C.arch);
      else db.quad([cu0 - 1.9, lint, fz], [cu0 + 1.9, lint, fz], [cu0 + 1.9, 8.6, fz], [cu0 - 1.9, 8.6, fz], C.recess);
      for (let k = 0; k < 6; k++) {
        const a0 = (k / 6) * Math.PI, a1 = ((k + 1) / 6) * Math.PI;
        db.tri([cu0, 8.6, fz], [cu0 + 1.9 * Math.cos(a0), 8.6 + 1.9 * Math.sin(a0), fz], [cu0 + 1.9 * Math.cos(a1), 8.6 + 1.9 * Math.sin(a1), fz], gateway ? C.recess : C.arch);
      }
      db.quad([cu0 - 2.6, 12.4, fz], [cu0 + 2.6, 12.4, fz], [cu0 + 2.6, 13, fz], [cu0 - 2.6, 13, fz], C.wallBase);
    }
  }

  // ---- press box on the west rim ------------------------------------------------------------------------
  {
    const cu = -ao + 2, y0 = rimY + 3.2, hgt = 8.2, len = 74, dep = 10;
    sb.box(cu, y0, 0, dep, hgt, len, C.press, 0, true);
    sb.box(cu + 0.6, y0 + hgt, 0, dep + 2.6, 0.5, len + 2, C.pressDark, 0, true);
    for (let i = -4; i <= 4; i++) sb.box(cu + 3.6, rimY, i * 8.6, 0.7, 3.2, 0.7, C.pressDark);
    const fu = cu + dep / 2 + 0.05;
    for (const [ya, yb] of [[y0 + 0.9, y0 + 3.6], [y0 + 4.5, y0 + 7.4]] as const) {
      gb.quad([fu, ya, len / 2 - 1], [fu, ya, -len / 2 + 1], [fu, yb, -len / 2 + 1], [fu, yb, len / 2 - 1], C.glass);
    }
    // lift / stair tower behind the press box: centred between gates 7 and 8 (v = -14.3 / +14.3) so neither opens onto it
    // ... and butted against the wall (0.5 m overlap) so no dead-end alley is left between the two
    sb.box(-ao - 6.5, 0, 0, 14, y0 + hgt, 20, C.press);
    sb.box(-ao - 6.5, y0 + hgt, 0, 15, 0.5, 21, C.pressDark);
    solids.push(boxSolid(frame, -ao - 6.5, 0, 14, 20, 0, y0 + hgt + 0.5));
    solids.push(boxSolid(frame, cu, 0, dep, len, y0, y0 + hgt + 0.5));
    G([cu + dep / 2, y0 + hgt + 0.5, -len / 2]); G([cu + dep / 2, y0 + hgt + 0.5, len / 2]);
  }

  // ---- light masts (real OSM mast nodes when supplied) --------------------------------------------------
  const masts: XZ[] = [];
  for (const p of input.pois) {
    if (p.kind !== 'mast') continue;
    const u = frame.u(p.pos[0], p.pos[1]), v = frame.v(p.pos[0], p.pos[1]);
    const lvl = bowlLevel(L, u, v, 1);
    if (lvl > 0.72 && lvl < 1.45) masts.push([u, v]);
  }
  if (masts.length < 4) {
    masts.length = 0;
    for (let i = 0; i < 8; i++) { const q = P(((i + 0.5) / 8) * Math.PI * 2, 1.04, 0); masts.push([q[0], q[2]]); }
  }
  for (const [u, v] of masts) {
    G(lightTower(sb, u, v, 0, 42, -u, -v, D.poleSeg));
    if (bowlLevel(L, u, v, 1) > 1.01) solids.push(boxSolid(frame, u, v, 1.2, 1.2, 0, 42));
  }

  // ---- rim flags ----------------------------------------------------------------------------------------
  const flagColors = [0x2a6cab, 0xf2c81e, 0xf4f4ef, 0xb3182f];
  const flags: FlagSpec[] = [];
  for (let i = 0; i < D.flags; i++) {
    const phi = ((i + 0.25) / D.flags) * Math.PI * 2;
    if (Math.abs(Math.sin(phi)) < 0.15 || (Math.sin(phi) > 0.94)) continue; // keep clear of the boards and the press box
    const p = P(phi, 0.995, wallTop);
    sb.beam(p, [p[0], wallTop + 6, p[2]], 0.12, 0xd8dade);
    flags.push({ x: frame.x(p[0], p[2]), y: wallTop + 6, z: frame.z(p[0], p[2]), w: 2.6, h: 1.6, color: flagColors[i % flagColors.length] });
  }

  // ---- low LOD --------------------------------------------------------------------------------------------
  const low = new GeomBuilder(); low.frame = frame;
  const LS = 24;
  for (let i = 0; i < LS; i++) {
    const p0 = (i / LS) * Math.PI * 2, p1 = ((i + 1) / LS) * Math.PI * 2;
    low.quad(P(p0, 1, 0), P(p1, 1, 0), P(p1, 1, wallTop), P(p0, 1, wallTop), C.wallUpper);
    low.quad(P(p0, 0, fieldY), P(p1, 0, fieldY), P(p1, tRim, rimY), P(p0, tRim, rimY), C.seatA);
    low.quad(P(p0, tRim, rimY), P(p1, tRim, rimY), P(p1, 1, rimY), P(p0, 1, rimY), C.rim);
    low.tri([0, fieldY, 0], P(p0, 0, fieldY), P(p1, 0, fieldY), C.surround);
  }
  low.rect(0, 0, fieldY + 0.3, hw * 2, gl * 2, C.grassA);
  low.rect(0, -(gl + hl) / 2, fieldY + 0.3, hw * 2, FOOTBALL.endZone, C.endZone);
  low.rect(0, (gl + hl) / 2, fieldY + 0.3, hw * 2, FOOTBALL.endZone, C.endZone);
  low.box(-ao + 2, rimY + 3.2, 0, 10, 8.2, 74, C.press);
  low.box(0, by0, bo - 1.1, bw, bh, 1.6, C.board); low.box(0, by0, -bo + 1.1, bw, bh, 1.6, C.board);

  const plaqueU = 12, plaqueV = bo + 9;
  const facing = Math.atan2(frame.uz, -frame.ux); // yaw whose forward (-sin, -cos) is the +v (south) direction
  const model = assembleVenue({
    id: ROSE_BOWL_ID, name: 'Rose Bowl Stadium', builders: B, low, lodDistance: 650, solids,
    surfaceAt: (x, z) => bowlSurface(L, x, z),
    grapplePoints: grapple,
    plaque: { pos: [frame.x(plaqueU, plaqueV), 0, frame.z(plaqueU, plaqueV)], facing },
    replaces: input.buildings.map(b => b.id),
    flags,
  });
  return Object.assign(model, {
    layout: L, sections: L.sections, goalPosts: L.goalPosts,
    terrainCeilingAt: (x: number, z: number): number | undefined => {
      const s = bowlSurface(L, x, z);
      return s === undefined ? undefined : s - 0.25;
    },
  });
}

/** LandmarkFactory for the generic landmark registry (field at grade; see createRoseBowl for options). */
export const roseBowl: LandmarkFactory = input => createRoseBowl(input);

/** True when zone point (x, z) is inside the stadium's outer wall. */
export function insideRoseBowl(layout: RoseBowlLayout, x: number, z: number): boolean {
  return bowlLevel(layout, layout.frame.u(x, z), layout.frame.v(x, z), 1) <= 1;
}

/** Pick the inputs the factory needs out of the full zone data (convenience for the integrator / harness). */
export function roseBowlInputFrom(buildings: Building[], pois: Poi[], quality: QualityPreset): LandmarkInput {
  const b = buildings.filter(x => x.id === ROSE_BOWL_BUILDING_ID);
  const ring = b[0]?.footprint ?? pois.find(p => p.id === ROSE_BOWL_POI_ID)?.ring;
  const c = ring ? ringCentroid(ring) : ([0, 0] as XZ);
  const near = pois.filter(p => p.zone === 'rosebowl' && (p.id === ROSE_BOWL_POI_ID
    || (p.kind === 'pitch' && Math.hypot(p.pos[0] - c[0], p.pos[1] - c[1]) < 60 && (!ring || pointInRing(p.pos[0], p.pos[1], ring)))
    || (p.kind === 'mast' && Math.hypot(p.pos[0] - c[0], p.pos[1] - c[1]) < 190)));
  return { quality, buildings: b, pois: near };
}
