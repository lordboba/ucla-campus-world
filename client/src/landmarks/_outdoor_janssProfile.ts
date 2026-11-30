// Pure geometry of Janss Steps (no three.js): flights, landings, step distribution and the exact
// walkable surface. Local frame: s = metres along the stair axis from the bottom, t = metres across
// (positive to the right when walking up). Heights are in the frame of `groundAt`.
import type { XZ } from '../../../shared/types.ts';
import { apportion, clamp, smoothstep } from './_outdoor_util.ts';

/**
 * Number of steps on the real stairway: 87. Source: the UCLA Newsroom quote recorded in
 * data/facts/candidates/student-life-core.json (fact "janss-steps-the-87": the stair was "initially
 * dubbed the 87"). OSM's step_count tags on the three flights (5 + 6 + 5 = 16) are wrong and ignored.
 * data/facts/verified/ did not exist when this was written; pass `stepCount` to override.
 */
export const JANSS_STEP_COUNT = 87;
/** Clear width between the side walls, metres (the real stair is roughly 80 ft wide; OSM carries no width). */
export const JANSS_DEFAULT_WIDTH = 22;

export interface JanssSection {
  kind: 'flight' | 'landing';
  s0: number; s1: number;      // along-axis extent
  y0: number; y1: number;      // surface height at the lower / upper end (landing: equal)
  steps: number;               // flights only
  tread: number;               // flights only: going of one step, metres
  firstStep: number;           // flights only: 0-based index of this flight's first step over the whole stair
}

export interface JanssProfile {
  bottom: XZ; top: XZ;
  ux: number; uz: number;      // unit vector bottom -> top
  length: number;
  width: number;               // clear width between the side walls
  wallThickness: number;
  wallHeight: number;          // side wall height above the adjacent step
  stepCount: number;
  riser: number;
  yBottom: number; yTop: number;
  sections: JanssSection[];
  /** Zone (x, z) -> local (s, t). */
  toLocal(x: number, z: number): [number, number];
  /** Local (s, t) -> zone (x, z). */
  toZone(s: number, t: number): XZ;
  /** Exact stepped surface height at distance s along the axis (clamped to the ends). */
  heightAtS(s: number): number;
  /** Smooth (un-stepped) version of heightAtS: straight ramps over the flights. */
  rampAtS(s: number): number;
  /** Walkable surface at a zone position: step / landing / wall-top height, undefined off the stair. */
  surfaceAt(x: number, z: number): number | undefined;
  /**
   * Terrain helper for the integrator: the height the ground mesh should have at (x, z) so it neither
   * pokes through the steps nor leaves a gap beside them. Returns groundY unchanged away from the stair.
   */
  carveGround(x: number, z: number, groundY: number): number;
}

export interface JanssProfileOptions {
  stepCount?: number;
  width?: number;
  wallThickness?: number;
  wallHeight?: number;
  /** Distance over which the flanking slopes blend back into the natural terrain. */
  blend?: number;
}

/**
 * @param line stair centre line bottom -> top. Consecutive segments alternate flight, landing, flight...
 *             (6 vertices for the real POI = 3 flights + 2 landings). A 2-vertex line is one flight.
 * @param groundAt terrain height (any consistent frame).
 */
export function buildJanssProfile(line: ReadonlyArray<XZ>, rawGroundAt: (x: number, z: number) => number, opts: JanssProfileOptions = {}): JanssProfile {
  // a hole in the terrain must not turn every height into NaN
  const groundAt = (x: number, z: number): number => { const y = rawGroundAt(x, z); return Number.isFinite(y) ? y : 0; };
  if (line.length < 2) throw new Error('Janss Steps: stair line needs at least 2 vertices');
  const num = (v: number | undefined, dflt: number, lo: number, hi: number): number => (v !== undefined && Number.isFinite(v) ? clamp(v, lo, hi) : dflt);
  const stepCount = Math.round(num(opts.stepCount, JANSS_STEP_COUNT, 1, 1000));
  const width = num(opts.width, JANSS_DEFAULT_WIDTH, 2, 80);
  const wallThickness = num(opts.wallThickness, 0.7, 0.1, 3);
  const wallHeight = num(opts.wallHeight, 0.75, 0, 3);
  const blend = num(opts.blend, 9, 0.5, 40);

  const bottom = line[0]!, top = line[line.length - 1]!;
  const length = Math.hypot(top[0] - bottom[0], top[1] - bottom[1]);
  if (length < 1e-6) throw new Error('Janss Steps: degenerate stair line');
  const ux = (top[0] - bottom[0]) / length, uz = (top[1] - bottom[1]) / length;
  const toLocal = (x: number, z: number): [number, number] => {
    const dx = x - bottom[0], dz = z - bottom[1];
    return [dx * ux + dz * uz, -dx * uz + dz * ux];
  };
  const toZone = (s: number, t: number): XZ => [bottom[0] + ux * s - uz * t, bottom[1] + uz * s + ux * t];

  // joints along the axis (monotonic, clamped)
  const joints: number[] = [];
  for (const p of line) {
    const s = clamp(toLocal(p[0], p[1])[0], 0, length);
    joints.push(joints.length ? Math.max(s, joints[joints.length - 1]!) : 0);
  }
  joints[joints.length - 1] = length;

  const yBottom = groundAt(bottom[0], bottom[1]);
  const yTop = groundAt(top[0], top[1]);
  const riser = (yTop - yBottom) / stepCount;

  // mean terrain height along the centre of each landing decides how the steps are shared out
  const segs: { kind: 'flight' | 'landing'; s0: number; s1: number }[] = [];
  for (let i = 0; i + 1 < joints.length; i++) {
    if (joints[i + 1]! - joints[i]! < 1e-6) continue;
    segs.push({ kind: i % 2 === 0 ? 'flight' : 'landing', s0: joints[i]!, s1: joints[i + 1]! });
  }
  if (segs.length && segs[segs.length - 1]!.kind === 'landing') segs[segs.length - 1]!.kind = 'flight';
  const flights = segs.filter((g) => g.kind === 'flight');
  const landingTarget = (g: { s0: number; s1: number }): number => {
    let sum = 0;
    const N = 8;
    for (let k = 0; k <= N; k++) { const p = toZone(g.s0 + ((g.s1 - g.s0) * k) / N, 0); sum += groundAt(p[0], p[1]); }
    return sum / (N + 1);
  };
  const weights: number[] = [];
  {
    let prev = yBottom;
    for (let i = 0; i < segs.length; i++) {
      const g = segs[i]!;
      if (g.kind !== 'flight') continue;
      const next = segs[i + 1];
      const target = next ? clamp(landingTarget(next), Math.min(yBottom, yTop), Math.max(yBottom, yTop)) : yTop;
      weights.push(Math.abs(target - prev) + 1e-3 * (g.s1 - g.s0));
      prev = target;
    }
  }
  const counts = apportion(stepCount, weights, flights.length <= stepCount ? 1 : 0);

  const sections: JanssSection[] = [];
  let y = yBottom, fi = 0, first = 0;
  for (const g of segs) {
    if (g.kind === 'flight') {
      const n = counts[fi++]!;
      const y1 = first + n === stepCount ? yTop : y + n * riser;
      sections.push({ kind: 'flight', s0: g.s0, s1: g.s1, y0: y, y1, steps: n, tread: n > 0 ? (g.s1 - g.s0) / n : 0, firstStep: first });
      first += n;
      y = y1;
    } else {
      sections.push({ kind: 'landing', s0: g.s0, s1: g.s1, y0: y, y1: y, steps: 0, tread: 0, firstStep: first });
    }
  }

  const sectionAt = (s: number): JanssSection => {
    for (const sec of sections) if (s < sec.s1) return sec;
    return sections[sections.length - 1]!;
  };
  const heightAtS = (s: number): number => {
    if (s <= 0) return yBottom;
    if (s >= length) return yTop;
    const sec = sectionAt(s);
    if (sec.kind === 'landing' || sec.steps === 0) return sec.y0;
    const k = Math.min(sec.steps - 1, Math.floor((s - sec.s0) / sec.tread + 1e-9));
    return k === sec.steps - 1 ? sec.y1 : sec.y0 + (k + 1) * riser;
  };
  const rampAtS = (s: number): number => {
    if (s <= 0) return yBottom;
    if (s >= length) return yTop;
    const sec = sectionAt(s);
    if (sec.kind === 'landing') return sec.y0;
    return sec.y0 + ((sec.y1 - sec.y0) * (s - sec.s0)) / (sec.s1 - sec.s0);
  };

  const half = width / 2;
  const surfaceAt = (x: number, z: number): number | undefined => {
    const [s, t] = toLocal(x, z);
    if (s < 0 || s > length) return undefined;
    const at = Math.abs(t);
    if (at <= half) return heightAtS(s);
    if (at <= half + wallThickness) return wallTopAtS(s);
    return undefined;
  };
  /** Top of the raked side walls (follows the ramp, so it is continuous). */
  const wallTopAtS = (s: number): number => rampAtS(s) + wallHeight + 0.09; // + coping

  const carveGround = (x: number, z: number, groundY: number): number => {
    const [s, t] = toLocal(x, z);
    const outside = Math.max(0, Math.abs(t) - (half + wallThickness));
    const along = s < 0 ? -s : s > length ? s - length : 0;
    const d = Math.hypot(outside, along);
    if (d >= blend) return groundY;
    // under the stair: just below the lowest nearby surface; beside it: ease back to the terrain
    const under = Math.min(rampAtS(s - 0.6), rampAtS(s)) - (along > 0 ? 0 : 0.12);
    const target = along > 0 ? rampAtS(s) : under;
    const w = smoothstep(0, blend, d);
    return target * (1 - w) + groundY * w;
  };

  return {
    bottom: [bottom[0], bottom[1]], top: [top[0], top[1]], ux, uz, length, width, wallThickness, wallHeight,
    stepCount, riser, yBottom, yTop, sections, toLocal, toZone, heightAtS, rampAtS, surfaceAt, carveGround,
  };
}
