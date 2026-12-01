// The stair abstraction: ONE typed description of an exterior flight of steps (StairSpec), resolved from an OSM
// highway=steps way (world/stairs.json, tags verbatim) and the zone's terrain. Pure: no three.js, unit tested.
// build.ts turns a StairSpec into geometry, surface.ts into the walkable height function + rail solids.
//
// What comes from where (every default is listed in StairSpec.defaulted so the audit can show it):
//   run          the OSM line, oriented bottom -> top: by the terrain at both ends when they differ by more than
//                INCLINE_FROM_TERRAIN, else by incline=up/down, else as drawn
//   rise         terrain at the top end minus terrain at the bottom end (both sampled just beyond the ends)
//   steps        step_count when plausible for that rise and run, else round(rise / IDEAL_RISER)   [defaulted]
//   width        width / est_width, else DEFAULT_WIDTH                                             [defaulted]
//   landings     a flight never has more than MAX_RISERS_PER_FLIGHT risers: longer runs are split into equal
//                flights with LANDING_DEPTH landings in between when the run is long enough        [always derived]
//   railings     handrail:left / handrail:right / handrail:center|centre (sides relative to the way AS DRAWN, swapped
//                when the run is reversed) > handrail=yes (both sides; + centre when wider than CENTRE_RAIL_WIDTH,
//                that part defaulted) > handrail=no (none) > untagged: both sides when the flight has more than
//                DEFAULT_RAIL_MIN_RISERS - 1 risers (+ centre when wider than CENTRE_RAIL_WIDTH), else none [defaulted]
//   rail style   'timber' on wood / unpaved surfaces, else 'pipe' (galvanised steel posts + top + mid rail) [defaulted]
//   side ramp    ramp:bicycle|stroller|wheelchair|luggage=yes or ramp=yes: a ramp strip on the right side going up
//                (OSM has no side for it: the side is defaulted); ramp*=separate / no => none
//   surface      surface=* mapped to a material, else concrete                                     [defaulted]
//   tactile      tactile_paving=yes|incorrect|partial => strips at the top and bottom
import type { StairWay, XZ } from '../../../shared/types.ts';

export const IDEAL_RISER = 0.16;
export const MIN_TREAD = 0.26;
export const MAX_RISERS_PER_FLIGHT = 16;
export const LANDING_DEPTH = 1.5;
export const DEFAULT_WIDTH = 2.4;
export const CENTRE_RAIL_WIDTH = 4;
export const DEFAULT_RAIL_MIN_RISERS = 4;
export const INCLINE_FROM_TERRAIN = 0.3;
/** Rise / run above which a mapped line is not a real flight (a terrain step at a wall / building edge). */
export const MAX_SLOPE = 1.0;
/** Treads sit this far above the sampled ground at their ends (no z-fighting with the terrain mesh). */
export const STAIR_LIFT = 0.04;
/** Risers are re-spread when fitting to the terrain so none exceeds max(nominal riser, MAX_RISER). */
export const MAX_RISER = 0.2;

export type StairSurface = 'concrete' | 'stone' | 'brick' | 'wood' | 'earth' | 'asphalt';
export type RailStyle = 'pipe' | 'timber';
export type RampKind = 'bicycle' | 'stroller' | 'wheelchair' | 'luggage' | 'generic';

export interface RailingSpec {
  left: boolean;
  right: boolean;
  centre: boolean;
  style: RailStyle;
  /** Which OSM tags decided the sides: 'sides' (handrail:left/right/center), 'yes', 'no', or 'default' (untagged). */
  source: 'sides' | 'yes' | 'no' | 'default';
}

/** One flight of risers, then (except after the last flight) a landing. Arc lengths along `run`. */
export interface Flight { s0: number; s1: number; risers: number; yBottom: number; yTop: number }
export interface Landing { s0: number; s1: number; y: number }
export interface Tread { s0: number; s1: number; y: number; landing: boolean }

export interface StairSpec {
  id: string;
  name?: string;
  /** Centre line oriented bottom -> top, with cumulative arc length. */
  run: XZ[];
  cum: number[];
  length: number;
  width: number;
  /** Ground at the bottom / top end and the total rise (>= 0). */
  y0: number;
  y1: number;
  rise: number;
  /** Total risers over all flights, the riser height and the tread depth (same in every flight). */
  steps: number;
  riser: number;
  tread: number;
  flights: Flight[];
  landings: Landing[];
  /**
   * THE walk surface: every tread and landing in order along the run, [s0, s1) at height y (the last one ends at the
   * top). Nominally y0 + k * riser; raised where the terrain across the flight's width is higher (the lidar ground
   * bulges over real flights), with the climb re-spread so no riser exceeds max(riser, MAX_RISER).
   */
  treads: Tread[];
  /** Highest riser after fitting to the terrain. */
  maxRiser: number;
  railing: RailingSpec;
  ramp: { kind: RampKind; side: 'left' | 'right'; width: number } | null;
  surface: StairSurface;
  tactile: boolean;
  /** The run was reversed relative to the OSM way (left / right tags were swapped accordingly). */
  reversed: boolean;
  orientedBy: 'terrain' | 'incline' | 'drawn';
  /** Rails (+ tactile strips) only: the flight itself is drawn and walked by the exterior layer (stairs/adapter.ts). */
  railsOnly?: boolean;
  /** Fields NOT taken from OSM (documented defaults): 'width', 'steps', 'railing', 'railing.centre', 'rail-style', 'ramp-side', 'surface'. */
  defaulted: string[];
}

export type GroundFn = (x: number, z: number) => number;

const num = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const m = /^\s*([0-9]*\.?[0-9]+)\s*(m)?\s*$/.exec(v);
  return m ? Number(m[1]) : undefined;
};
const yes = (v: string | undefined): boolean | undefined => (v === undefined ? undefined : v === 'no' ? false : v === 'yes' || v === 'both' || v === 'designated' ? true : undefined);

export function surfaceOf(v: string | undefined): StairSurface | undefined {
  switch (v) {
    case undefined: return undefined;
    case 'concrete': case 'concrete:plates': case 'paved': return 'concrete';
    case 'paving_stones': case 'sett': case 'stone': case 'unhewn_cobblestone': case 'granite': return 'stone';
    case 'brick': case 'bricks': return 'brick';
    case 'wood': case 'metal': return 'wood';
    case 'asphalt': return 'asphalt';
    case 'dirt': case 'unpaved': case 'compacted': case 'gravel': case 'fine_gravel': case 'ground': case 'earth': case 'grass': return 'earth';
    default: return 'concrete';
  }
}

export function cumulative(line: readonly XZ[]): number[] {
  const c = [0];
  for (let i = 1; i < line.length; i++) c.push(c[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  return c;
}

/** Point and unit tangent at arc length s (clamped). */
export function pointAt(line: readonly XZ[], cum: readonly number[], s: number, out = { x: 0, z: 0, tx: 1, tz: 0 }): { x: number; z: number; tx: number; tz: number } {
  const L = cum[cum.length - 1];
  const t = Math.max(0, Math.min(L, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < t) i++;
  const a = line[i - 1], b = line[i], seg = cum[i] - cum[i - 1] || 1;
  const f = (t - cum[i - 1]) / seg;
  out.x = a[0] + (b[0] - a[0]) * f; out.z = a[1] + (b[1] - a[1]) * f;
  out.tx = (b[0] - a[0]) / seg; out.tz = (b[1] - a[1]) / seg;
  return out;
}

/** Ground just beyond an end of the line (0.3 m out along the line), where the flight meets the path. */
function endGround(line: readonly XZ[], end: 0 | 1, ground: GroundFn): number {
  const a = end ? line[line.length - 1] : line[0], b = end ? line[line.length - 2] : line[1];
  const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
  const ox = ((a[0] - b[0]) / l) * 0.3, oz = ((a[1] - b[1]) / l) * 0.3;
  return Math.max(ground(a[0], a[1]), ground(a[0] + ox, a[1] + oz));
}

/** Split `risers` into flights of at most MAX_RISERS_PER_FLIGHT while the run leaves MIN_TREAD per tread. */
export function layoutFlights(length: number, risers: number, y0: number, riser: number): { flights: Flight[]; landings: Landing[]; tread: number } {
  let count = Math.max(1, Math.ceil(risers / MAX_RISERS_PER_FLIGHT));
  // the run must hold (risers - (count - 1)) treads of MIN_TREAD plus the landings: fewer flights otherwise
  while (count > 1 && length - (count - 1) * LANDING_DEPTH < (risers - (count - 1)) * MIN_TREAD) count--;
  const per: number[] = [];
  for (let f = 0; f < count; f++) per.push(Math.floor(risers / count) + (f < risers % count ? 1 : 0));
  // the last riser of a flight steps up onto its landing; the treads between risers share the rest of the run
  const treads = risers - (count - 1);   // the top of the last flight is the upper ground, not a tread
  const tread = (length - (count - 1) * LANDING_DEPTH) / Math.max(1, treads);
  const flights: Flight[] = [], landings: Landing[] = [];
  let s = 0, k = 0;
  for (let f = 0; f < count; f++) {
    const n = per[f];
    const last = f === count - 1;
    const run = (last ? n : n - 1) * tread;
    flights.push({ s0: s, s1: s + run, risers: n, yBottom: y0 + k * riser, yTop: y0 + (k + n) * riser });
    s += run; k += n;
    if (!last) { landings.push({ s0: s, s1: s + LANDING_DEPTH, y: y0 + k * riser }); s += LANDING_DEPTH; }
  }
  return { flights, landings, tread };
}

export interface ResolveResult { spec: StairSpec | null; reason?: string }

/** Turn one OSM steps way + the terrain into a StairSpec (or the reason it is not built as a flight). */
export function resolveStair(way: Pick<StairWay, 'id' | 'name' | 'line' | 'tags'>, ground: GroundFn): ResolveResult {
  const t = way.tags ?? {};
  const defaulted: string[] = [];
  let run = way.line.filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 0.05);
  if (run.length < 2) return { spec: null, reason: 'degenerate line' };
  let cum = cumulative(run);
  const length = cum[cum.length - 1];
  if (length < 0.4) return { spec: null, reason: 'shorter than 0.4 m' };

  const gA = endGround(run, 0, ground), gB = endGround(run, 1, ground);
  let reversed: boolean, orientedBy: StairSpec['orientedBy'];
  if (Math.abs(gB - gA) > INCLINE_FROM_TERRAIN) { reversed = gB < gA; orientedBy = 'terrain'; }
  else if (t.incline === 'up' || t.incline === 'down') { reversed = t.incline === 'down'; orientedBy = 'incline'; }
  else { reversed = false; orientedBy = 'drawn'; }
  if (reversed) { run = run.slice().reverse(); cum = cumulative(run); }
  const y0 = (reversed ? gB : gA) + STAIR_LIFT, y1t = (reversed ? gA : gB) + STAIR_LIFT;
  const rise = Math.max(0, y1t - y0);
  if (rise > MAX_SLOPE * length) return { spec: null, reason: `rise ${rise.toFixed(2)} m over ${length.toFixed(2)} m: steeper than a real flight (terrain step)` };

  // ---- steps
  const maxSteps = Math.max(1, Math.floor(length / MIN_TREAD)); // the last flight has as many treads as risers
  let steps: number;
  const tagged = num(t.step_count);
  const plausible = tagged !== undefined && Number.isInteger(tagged) && tagged >= 1 && tagged <= maxSteps
    && (rise < 0.3 || (rise / tagged >= 0.06 && rise / tagged <= 0.26));
  if (plausible) steps = tagged!;
  else { steps = Math.min(maxSteps, Math.max(1, Math.round(rise / IDEAL_RISER))); defaulted.push('steps'); }
  const riser = rise / steps;
  const { flights, landings, tread } = layoutFlights(length, steps, y0, riser);

  // ---- width
  let width = num(t.width) ?? num(t.est_width);
  if (width === undefined || width < 0.6 || width > 40) { width = DEFAULT_WIDTH; defaulted.push('width'); }

  const treads = fitTreads(run, cum, flights, landings, tread, riser, width, y1t, ground);
  let maxRiser = treads[0].y - y0;
  for (let i = 1; i < treads.length; i++) maxRiser = Math.max(maxRiser, treads[i].y - treads[i - 1].y);
  flights.forEach((f, i) => {
    const first = treads.find((q) => q.s0 >= f.s0 - 1e-6 && !q.landing)!;
    f.yBottom = (treads[treads.indexOf(first) - 1]?.y ?? y0);
    const l = landings[i];
    f.yTop = l ? treads.find((q) => q.landing && Math.abs(q.s0 - l.s0) < 1e-6)!.y : treads[treads.length - 1].y;
    if (l) l.y = f.yTop;
  });

  // ---- surface
  let surface = surfaceOf(t.surface);
  if (!surface) { surface = 'concrete'; defaulted.push('surface'); }

  // ---- railings (sides relative to the way as DRAWN; swapped when reversed)
  let left = false, right = false, centre = false, source: RailingSpec['source'];
  const hl = yes(t['handrail:left']), hr = yes(t['handrail:right']), hc = yes(t['handrail:center'] ?? t['handrail:centre']);
  const hy = yes(t.handrail);
  if (hl !== undefined || hr !== undefined || hc !== undefined) {
    source = 'sides';
    left = !!hl; right = !!hr; centre = !!hc;
    // handrail=yes with only some sides tagged: the untagged sides follow handrail=yes
    if (hy === true) { if (hl === undefined) left = true; if (hr === undefined) right = true; }
  } else if (hy === true) {
    source = 'yes'; left = right = true;
    if (width > CENTRE_RAIL_WIDTH) { centre = true; defaulted.push('railing.centre'); }
  } else if (hy === false) {
    source = 'no';
  } else {
    source = 'default'; defaulted.push('railing');
    if (steps >= DEFAULT_RAIL_MIN_RISERS) { left = right = true; if (width > CENTRE_RAIL_WIDTH) centre = true; }
  }
  if (reversed) [left, right] = [right, left];
  const style: RailStyle = surface === 'wood' || surface === 'earth' ? 'timber' : 'pipe';
  defaulted.push('rail-style');

  // ---- side ramp
  let ramp: StairSpec['ramp'] = null;
  const rampKinds: [string, RampKind, number][] = [['ramp:wheelchair', 'wheelchair', 1.0], ['ramp:stroller', 'stroller', 0.6], ['ramp:luggage', 'luggage', 0.4], ['ramp:bicycle', 'bicycle', 0.3], ['ramp', 'generic', 0.9]];
  for (const [k, kind, w] of rampKinds) {
    if (t[k] === 'yes') { ramp = { kind, side: 'right', width: Math.min(w, width / 3) }; defaulted.push('ramp-side'); break; }
  }
  const tactile = t.tactile_paving === 'yes' || t.tactile_paving === 'incorrect' || t.tactile_paving === 'partial';

  return {
    spec: {
      id: way.id, name: way.name, run, cum, length, width, y0, y1: treads[treads.length - 1].y, rise, steps, riser, tread, flights, landings, treads, maxRiser,
      railing: { left, right, centre, style, source }, ramp, surface, tactile, reversed, orientedBy, defaulted,
    },
  };
}

/**
 * Treads + landings of a laid-out flight fitted to the terrain: each piece at max(nominal height, highest ground
 * across the full width over the piece + STAIR_LIFT), bounded so the first riser and the last are climbable
 * (<= cap) and nothing rises above the top; then lower pieces are raised so no riser exceeds the cap, then made non-decreasing.
 * Where the terrain bulges beyond those bounds the treads stay under it (the lidar ground shows through).
 */
export function fitTreads(run: readonly XZ[], cum: readonly number[], flights: readonly Flight[], landings: readonly Landing[], tread: number, riser: number,
  width: number, yTop: number, ground: GroundFn): Tread[] {
  const out: Tread[] = [];
  flights.forEach((f, fi) => {
    const last = fi === flights.length - 1;
    const n = last ? f.risers : f.risers - 1;
    for (let i = 0; i < n; i++) out.push({ s0: f.s0 + i * tread, s1: f.s0 + (i + 1) * tread, y: f.yBottom + (i + 1) * riser, landing: false });
    const l = landings[fi];
    if (l) out.push({ s0: l.s0, s1: l.s1, y: l.y, landing: true });
  });
  const hw = width / 2 * 0.95, p = { x: 0, z: 0, tx: 1, tz: 0 };
  const groundOver = (s0: number, s1: number): number => {
    let g = -Infinity;
    // the far end is left out (the next riser stands there)
    for (const s of [s0 + 0.03, (s0 + s1) / 2, Math.max(s0 + 0.03, s1 - 0.15)]) {
      pointAt(run, cum, s, p);
      for (const o of [-hw, 0, hw]) g = Math.max(g, ground(p.x - p.tz * o, p.z + p.tx * o));
    }
    return g + STAIR_LIFT;
  };
  // Bounds that keep BOTH ends walkable whatever the terrain does: tread i is never more than (i + 1) * cap above the
  // bottom ground (reachable from below), never less than yTop - (n - 1 - i) * cap (reaches the top), never above the
  // top (no hump to climb over), and the last tread IS the top ground.
  const cap = Math.max(riser, MAX_RISER), n = out.length, y0 = out[0].y - riser;
  out.forEach((q, i) => {
    const want = i === n - 1 ? yTop : Math.min(yTop, Math.max(q.y, groundOver(q.s0, q.s1)));
    q.y = Math.max(Math.min(want, y0 + (i + 1) * cap), yTop - (n - 1 - i) * cap);
  });
  for (let i = n - 2; i >= 0; i--) if (out[i].y < out[i + 1].y - cap) out[i].y = out[i + 1].y - cap;
  for (let i = 1; i < n; i++) if (out[i].y < out[i - 1].y) out[i].y = out[i - 1].y;
  return out;
}

/** Walkable height at arc length s along the run (the tread / landing over s; the first tread before it, the top after). */
export function stairHeightAtS(spec: Pick<StairSpec, 'treads'>, s: number): number {
  const t = spec.treads;
  let lo = 0, hi = t.length - 1;
  if (s <= t[0].s0) return t[0].y;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (t[m].s0 <= s) lo = m; else hi = m - 1; }
  return t[lo].y;
}

/** Height of the nosing line (rail base) at s: through the front edge of every tread, level along landings. */
export function nosingAtS(spec: Pick<StairSpec, 'treads'>, s: number): number {
  const t = spec.treads;
  if (s <= t[0].s0) return t[0].y;
  for (let i = 0; i < t.length; i++) {
    const q = t[i];
    if (s < q.s0) continue;
    if (q.landing && s <= q.s1) return q.y;
    const next = t[i + 1];
    if (!next) return q.y;
    if (s <= next.s0) {
      // from this tread's nosing (s0, y) to the next one's (next.s0, next.y); a landing is reached at its own front
      const a = q.landing ? q.s1 : q.s0;
      return s <= a ? q.y : q.y + ((s - a) / (next.s0 - a || 1)) * (next.y - q.y);
    }
  }
  return t[t.length - 1].y;
}

/** Ramp surface at s: a smooth line through the middle of the risers (follows the fitted treads), never below y0. */
export function rampHeightAtS(spec: Pick<StairSpec, 'treads' | 'riser' | 'y0' | 'length'>, s: number): number {
  const c = Math.max(0, Math.min(spec.length, s));
  return Math.max(spec.y0, nosingAtS(spec, c) - spec.riser / 2);
}
