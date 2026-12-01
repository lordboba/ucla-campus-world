// Pure walkable-surface logic for generic outdoor stairs and footbridges: the height profile along a line
// ("corridor") and a spatial index answering surfaceAt(x, z). No three.js here; geometry is in static.ts.
import type { Poi, XZ } from '../../../shared/types.ts';
import { cleanLine, cumulative, pointAt, projectOnLine, type Projection } from './util.ts';

export type GroundFn = (x: number, z: number) => number;

/** Wrap a ground function so holes in the data (NaN / Infinity) read as `fallback` instead of poisoning geometry. */
export function finiteGround(g: GroundFn | undefined, fallback = 0): GroundFn {
  if (!g) return () => fallback;
  return (x, z) => { const y = g(x, z); return Number.isFinite(y) ? y : fallback; };
}

export const DEFAULT_STAIR_WIDTH = 2.5;
const MIN_TREAD = 0.27;
const IDEAL_RISER = 0.165;
const MAX_FLAT_TREAD = 1.6;
/** Risers above this trigger more (shorter) steps than tagged / ideal, down to the minimum tread. */
export const MAX_RISER = 0.2;
/** Treads sit this far above the sampled ground so the top step never z-fights with the terrain mesh. */
export const STAIR_LIFT = 0.03;

/** A walkable strip along a polyline: stairs (stepped) or a bridge deck (smooth). */
export interface Corridor {
  id: string;
  kind: 'stairs' | 'bridge';
  /** Centre line. Stairs are oriented bottom -> top. */
  pts: XZ[];
  cum: number[];
  length: number;
  width: number;
  /** stairs: tops of the N steps, non-decreasing; step i covers s in [i * tread, (i + 1) * tread). */
  heights: number[];
  tread: number;
  /** bridge: deck-top heights at `profileStep` spacing along the line (linear in between). */
  profile: number[];
  profileStep: number;
  /** Ground height at the start / end of the line. */
  y0: number;
  y1: number;
  handrail: boolean;
  /** True when the input line was reversed to make the stairs run bottom -> top. */
  reversed: boolean;
}

function parseWidth(p: Poi, fallback: number): number {
  const w = Number(p.tags?.width);
  return Number.isFinite(w) && w >= 0.6 && w <= 40 ? w : fallback;
}

const tmpPt = { x: 0, z: 0, tx: 0, tz: 0 };

/**
 * Stairs following the terrain between the ends of `poi.line`. The ground is sampled every 0.25 m (highest of the
 * centre line and both edges), made monotonic (running maximum from the bottom) and cut into N flat steps. A step's
 * top is never below the ground at its upper edge, the top step is flush with the upper landing, and the climb is
 * spread over the steps so risers stay even and climbable (<= 0.2 m wherever 0.27 m treads allow it).
 * N = tags.step_count when plausible, else rise / 16.5 cm, bounded so treads are 0.27 .. 1.6 m deep; more steps
 * than that are used when the terrain would otherwise force a riser above 0.2 m.
 */
export function buildStairCorridor(poi: Poi, groundAt: GroundFn, defaultWidth = DEFAULT_STAIR_WIDTH): Corridor | null {
  if (!poi.line) return null;
  let pts = cleanLine(poi.line);
  if (pts.length < 2) return null;
  let cum = cumulative(pts);
  const length = cum[cum.length - 1];
  if (length < 0.3) return null;
  const gA = groundAt(pts[0][0], pts[0][1]), gB = groundAt(pts[pts.length - 1][0], pts[pts.length - 1][1]);
  // Orientation: trust the terrain; when it is (nearly) level fall back to the incline tag (default: as drawn).
  let reversed = false;
  if (Math.abs(gB - gA) > 0.05) reversed = gB < gA;
  else reversed = poi.tags?.incline === 'down';
  if (reversed) { pts = pts.slice().reverse(); cum = cumulative(pts); }

  const width = parseWidth(poi, defaultWidth), hw = width / 2;
  const samples = Math.max(2, Math.ceil(length / 0.25) + 1);
  const mono = new Array<number>(samples);
  let run = -Infinity;
  for (let i = 0; i < samples; i++) {
    pointAt(pts, cum, (i / (samples - 1)) * length, tmpPt);
    // highest ground across the flight (centre and both edges): treads are level, so on a cross slope they must
    // clear the uphill edge instead of being half buried in it
    const g = Math.max(groundAt(tmpPt.x, tmpPt.z), groundAt(tmpPt.x - tmpPt.tz * hw, tmpPt.z + tmpPt.tx * hw), groundAt(tmpPt.x + tmpPt.tz * hw, tmpPt.z - tmpPt.tx * hw));
    if (g > run) run = g;
    mono[i] = run;
  }
  const y0 = mono[0], y1 = mono[samples - 1];
  const rise = y1 - y0;

  const maxN = Math.max(1, Math.floor(length / MIN_TREAD));
  const minN = Math.max(1, Math.ceil(length / MAX_FLAT_TREAD));
  let n = Math.round(rise / IDEAL_RISER);
  const tagged = Number(poi.tags?.step_count);
  if (Number.isInteger(tagged) && tagged >= 1 && tagged <= 400) n = tagged;
  if (n < minN) n = minN;
  if (n > maxN) n = maxN;

  // Terrain rarely climbs evenly: cutting steps straight out of it gives a flat run and then one knee-high riser.
  // So: (1) each step's top is at least the ground at its upper edge, (2) the climb is spread over the steps below
  // (steps are only ever RAISED, never sunk) so no riser exceeds `cap`, the smallest bound the terrain allows for
  // this step count, and (3) while that bound is unclimbable and shorter treads are possible, use more steps.
  let tread = length, heights: number[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    tread = length / n;
    heights = new Array<number>(n);
    let cap = 0;
    for (let i = 0; i < n; i++) {
      const f = (((i + 1) * tread) / length) * (samples - 1);
      const k = Math.min(samples - 1, Math.floor(f));
      const k1 = Math.min(samples - 1, k + 1);
      heights[i] = i === n - 1 ? y1 : mono[k] + (mono[k1] - mono[k]) * (f - k);
      const need = (heights[i] - y0) / (i + 1);
      if (need > cap) cap = need;
    }
    for (let i = n - 2; i >= 0; i--) if (heights[i] < heights[i + 1] - cap) heights[i] = heights[i + 1] - cap;
    for (let i = 1; i < n; i++) if (heights[i] < heights[i - 1]) heights[i] = heights[i - 1];
    if (cap <= MAX_RISER + 1e-6 || n >= maxN) break;
    n = Math.min(maxN, Math.max(n + 1, Math.ceil((n * cap) / IDEAL_RISER)));
  }
  for (let i = 0; i < n; i++) heights[i] += STAIR_LIFT;

  return {
    id: poi.id, kind: 'stairs', pts, cum, length, width, heights, tread,
    profile: [], profileStep: 0, y0, y1, handrail: poi.tags?.handrail === 'yes', reversed,
  };
}

export function bridgeWidth(poi: Poi): number {
  switch (poi.sub) {
    case 'motorway': case 'trunk': case 'primary': return parseWidth(poi, 14);
    case 'secondary': case 'tertiary': return parseWidth(poi, 11);
    case 'residential': case 'unclassified': return parseWidth(poi, 8);
    case 'service': return parseWidth(poi, 5);
    default: return parseWidth(poi, 3);
  }
}

export const BRIDGE_DECK_LIFT = 0.12;
/** Default reach of SurfaceIndex.surfaceAt(x, z, fromY): surfaces more than this above the walker are overhead. */
export const MAX_STEP_UP = 0.6;

/**
 * Bridge deck between the two ends of `poi.line`: a straight span from the ground at one end to the ground at the
 * other (so it bridges whatever dip lies between), never lower than the terrain underneath, lifted 12 cm.
 */
export function buildBridgeCorridor(poi: Poi, groundAt: GroundFn): Corridor | null {
  if (!poi.line) return null;
  const pts = cleanLine(poi.line);
  if (pts.length < 2) return null;
  const cum = cumulative(pts);
  const length = cum[cum.length - 1];
  if (length < 0.5) return null;
  const y0 = groundAt(pts[0][0], pts[0][1]), y1 = groundAt(pts[pts.length - 1][0], pts[pts.length - 1][1]);
  const n = Math.max(1, Math.ceil(length / 1.5));
  const profile = new Array<number>(n + 1);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pointAt(pts, cum, t * length, tmpPt);
    profile[i] = Math.max(y0 + (y1 - y0) * t, groundAt(tmpPt.x, tmpPt.z)) + BRIDGE_DECK_LIFT;
  }
  return {
    id: poi.id, kind: 'bridge', pts, cum, length, width: bridgeWidth(poi), heights: [], tread: 0,
    profile, profileStep: length / n, y0, y1, handrail: true, reversed: false,
  };
}

/** Height of the corridor surface at arc length s (clamped). */
export function corridorHeightAtS(c: Corridor, s: number): number {
  if (c.kind === 'stairs') {
    let i = Math.floor(s / c.tread);
    if (i < 0) i = 0; else if (i >= c.heights.length) i = c.heights.length - 1;
    return c.heights[i];
  }
  let f = s / c.profileStep;
  if (f < 0) f = 0;
  const last = c.profile.length - 1;
  if (f >= last) return c.profile[last];
  const k = Math.floor(f);
  return c.profile[k] + (c.profile[k + 1] - c.profile[k]) * (f - k);
}

const tmpProj: Projection = { s: 0, lateral: 0, dist: 0 };

/** Surface height at (x, z) when the point lies on the corridor (within half its width, between its ends). */
export function corridorSurfaceAt(c: Corridor, x: number, z: number): number | undefined {
  projectOnLine(c.pts, c.cum, x, z, tmpProj);
  if (tmpProj.dist > c.width / 2 + 0.05) return undefined;
  // Beyond the end caps the closest point is an end vertex and the offset is mostly longitudinal: reject it.
  if ((tmpProj.s <= 0 || tmpProj.s >= c.length) && Math.abs(Math.abs(tmpProj.lateral) - tmpProj.dist) > 0.02) return undefined;
  return corridorHeightAtS(c, tmpProj.s);
}

/** Grid index over corridors. surfaceAt returns the highest surface under (x, z), or undefined. */
export class SurfaceIndex {
  readonly corridors: Corridor[] = [];
  private cells = new Map<number, Corridor[]>();
  private readonly cell = 16;
  private key(cx: number, cz: number): number { return (cx + 4096) * 8192 + (cz + 4096); }

  add(c: Corridor): void {
    this.corridors.push(c);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of c.pts) {
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1];
    }
    const m = c.width / 2 + 0.1;
    const x0 = Math.floor((minX - m) / this.cell), x1 = Math.floor((maxX + m) / this.cell);
    const z0 = Math.floor((minZ - m) / this.cell), z1 = Math.floor((maxZ + m) / this.cell);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const k = this.key(cx, cz);
      const list = this.cells.get(k);
      if (list) list.push(c); else this.cells.set(k, [c]);
    }
  }

  /**
   * Walkable surface under (x, z). Without `fromY`: the highest one. With `fromY` (the walker's current feet height):
   * the highest surface that can be reached from there, i.e. not more than `stepUp` above it, so a span overhead is
   * not treated as floor while walking underneath it.
   */
  surfaceAt(x: number, z: number, fromY?: number, stepUp = MAX_STEP_UP): number | undefined {
    const list = this.cells.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!list) return undefined;
    const limit = fromY === undefined ? Infinity : fromY + stepUp;
    let best: number | undefined;
    for (let i = 0; i < list.length; i++) {
      const y = corridorSurfaceAt(list[i], x, z);
      if (y !== undefined && y <= limit && (best === undefined || y > best)) best = y;
    }
    return best;
  }
}
