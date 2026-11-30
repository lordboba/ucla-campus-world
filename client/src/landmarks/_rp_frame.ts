// Footprint analysis for the Royce Hall / Powell Library landmark models (pure, no three.js).
// Finds the footprint's principal axes, decides which side is the main facade from the geometry
// alone (mirror symmetry x straight frontage), and returns a local frame:
//   local X = along the facade, local Z = out of the facade (front wall at Z = 0, body at Z < 0), y up.
// local -> zone is a pure rotation about y plus a translation, so triangle winding is preserved.
import type { XZ } from '../../../shared/types.ts';

export type Compass = 'north' | 'east' | 'south' | 'west';

export interface FootprintFrame {
  /** Zone position of the front-centre point (local 0,0). */
  origin: XZ;
  /** Unit outward normal of the main facade (zone x,z). */
  out: XZ;
  /** Unit vector along the facade (zone x,z) = local +X. */
  along: XZ;
  /** Principal-axis angle of the footprint in radians, in (-45deg, 45deg]. */
  angle: number;
  /** Local X extent of the footprint (relative to the facade centre). */
  xMin: number; xMax: number;
  /** Depth of the footprint behind the facade (>0); the footprint spans local Z in [-depth, 0]. */
  depth: number;
  /** Straight frontage length (m) and mirror-symmetry IoU that selected this side. */
  frontage: number; symmetry: number;
  /** Compass direction the facade faces. */
  facing: Compass;
  /** Yaw (three.js rotation.y, 0 = facing north/-z) of something looking out of the facade. */
  yaw: number;
}

export function ringArea(ring: XZ[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(a) / 2;
}

export function pointInRing(x: number, z: number, ring: XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to the boundary of a ring. */
export function distToRing(x: number, z: number, ring: XZ[]): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0], az = ring[j][1], bx = ring[i][0], bz = ring[i][1];
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) best = d;
  }
  return best;
}

/** Length-weighted dominant edge direction modulo 90 degrees, radians in (-PI/4, PI/4]. */
export function principalAngle(ring: XZ[]): number {
  let c = 0, s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const dx = ring[i][0] - ring[j][0], dz = ring[i][1] - ring[j][1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const a = Math.atan2(dz, dx) * 4;
    c += Math.cos(a) * len; s += Math.sin(a) * len;
  }
  return Math.atan2(s, c) / 4;
}

export function toZone(f: FootprintFrame, X: number, Z: number): XZ {
  return [f.origin[0] + X * f.along[0] + Z * f.out[0], f.origin[1] + X * f.along[1] + Z * f.out[1]];
}

export function toLocal(f: FootprintFrame, x: number, z: number): XZ {
  const dx = x - f.origin[0], dz = z - f.origin[1];
  return [dx * f.along[0] + dz * f.along[1], dx * f.out[0] + dz * f.out[1]];
}

function compassOf(out: XZ): Compass {
  if (Math.abs(out[0]) > Math.abs(out[1])) return out[0] > 0 ? 'east' : 'west';
  return out[1] > 0 ? 'south' : 'north';
}

interface Candidate { out: XZ; along: XZ; centre: number; zMax: number; xMin: number; xMax: number; zMin: number; frontage: number; symmetry: number; score: number; }

function evaluate(ring: XZ[], out: XZ): Candidate {
  const along: XZ = [out[1], -out[0]];
  const local: XZ[] = ring.map(p => [p[0] * along[0] + p[1] * along[1], p[0] * out[0] + p[1] * out[1]]);
  let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  for (const p of local) {
    if (p[0] < xMin) xMin = p[0]; if (p[0] > xMax) xMax = p[0];
    if (p[1] < zMin) zMin = p[1]; if (p[1] > zMax) zMax = p[1];
  }
  // Straight frontage: how much of the footprint lies within 2.5 m of the extreme on this side.
  const ROWS = 5, STEP = 0.25;
  let hits = 0, fMin = Infinity, fMax = -Infinity;
  for (let r = 0; r < ROWS; r++) {
    const z = zMax - 0.25 - r * 0.5;
    for (let x = xMin + STEP / 2; x < xMax; x += STEP) {
      if (pointInRing(x, z, local)) { hits++; if (x < fMin) fMin = x; if (x > fMax) fMax = x; }
    }
  }
  const frontage = (hits * STEP) / ROWS;
  const centre = hits > 0 ? (fMin + fMax) / 2 : (xMin + xMax) / 2;
  // Mirror symmetry about the axis through the frontage centre (1 m samples).
  let inter = 0, union = 0;
  const half = Math.max(centre - xMin, xMax - centre);
  for (let z = zMin + 0.5; z < zMax; z += 1) {
    for (let dx = 0.5; dx < half; dx += 1) {
      const a = pointInRing(centre + dx, z, local), b = pointInRing(centre - dx, z, local);
      if (a && b) inter++;
      if (a || b) union++;
    }
  }
  const symmetry = union > 0 ? inter / union : 0;
  return { out, along, centre, zMax, xMin, xMax, zMin, frontage, symmetry, score: symmetry * symmetry * frontage };
}

/**
 * Local frame of a (roughly bilaterally symmetric) building footprint whose main facade is the
 * long straight side perpendicular to its symmetry axis. Purely geometric: no compass assumption.
 */
export function analyzeFootprint(ring: XZ[]): FootprintFrame {
  const angle = principalAngle(ring);
  const c = Math.cos(angle), s = Math.sin(angle);
  const dirs: XZ[] = [[c, s], [-s, c], [-c, -s], [s, -c]];
  let best: Candidate | null = null;
  for (const d of dirs) {
    const cand = evaluate(ring, d);
    if (!best || cand.score > best.score) best = cand;
  }
  const b = best as Candidate;
  const origin: XZ = [b.centre * b.along[0] + b.zMax * b.out[0], b.centre * b.along[1] + b.zMax * b.out[1]];
  return {
    origin, out: b.out, along: b.along, angle,
    xMin: b.xMin - b.centre, xMax: b.xMax - b.centre, depth: b.zMax - b.zMin,
    frontage: b.frontage, symmetry: b.symmetry,
    facing: compassOf(b.out),
    yaw: Math.atan2(-b.out[0], -b.out[1]),
  };
}
