// Pure fountain geometry derived from the OSM rings (no three.js): circle fits, the Inverted
// Fountain's bowl profile and the Shapiro Fountain's basin-against-a-wall decomposition.
import type { XZ } from '../../../shared/types.ts';
import { clamp, fitCircle, type Circle } from './_outdoor_util.ts';

/** True when a POI ring is a sane fountain outline (finite, fitted radius between minR and maxR metres). */
export function usableFountainRing(ring: ReadonlyArray<XZ> | undefined, minR = 1.5, maxR = 40): ring is ReadonlyArray<XZ> {
  if (!ring || ring.length < 3) return false;
  for (const p of ring) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return false;
  const c = fitCircle(ring);
  return Number.isFinite(c.cx) && Number.isFinite(c.cz) && Number.isFinite(c.r) && c.r >= minR && c.r <= maxR;
}

// ---------------------------------------------------------------- Inverted Fountain

export const INVERTED_POI_ID = 'way/521857915';
/** Real ring (zone 'ucla') used when the POI is not supplied. */
export const INVERTED_FALLBACK_RING: XZ[] = [[290.1, 105.5], [289.4, 103], [289.5, 100.5], [290.5, 98.1], [292.2, 96.2], [294.4, 95], [296.9, 94.6], [299.3, 94.9], [301.5, 96.1], [303.3, 97.8], [304.3, 100.1], [304.6, 102.5], [304.1, 104.9], [302.8, 107.1], [301, 108.7], [298.7, 109.6], [296.1, 109.7], [293.6, 109], [291.6, 107.5]];

export interface InvertedGeom {
  cx: number; cz: number;
  /** Outer radius of the rim wall (= fitted OSM ring). */
  rOuter: number;
  /** Inner edge of the rim wall / outer edge of the stone bowl. */
  rBowl: number;
  /** Radius of the central well the water drops into. */
  rWell: number;
  rimHeight: number;
  /** Bowl height at its outer edge and at the well lip (above the base). */
  bowlEdge: number; bowlLip: number;
  wellDepth: number;
  /** Height of the stone bowl at radius r (clamped to the bowl). */
  bowlAt(r: number): number;
}

export function invertedFountainGeom(ring: ReadonlyArray<XZ>): InvertedGeom {
  const c = fitCircle(ring);
  const rOuter = c.r;
  const rimWidth = clamp(rOuter * 0.075, 0.4, 0.65);
  const rBowl = rOuter - rimWidth;
  const rWell = clamp(rOuter * 0.17, 0.7, 1.4);
  const rimHeight = 0.5, bowlEdge = 0.4, bowlLip = 0.08, wellDepth = 2.4;
  const bowlAt = (r: number): number => {
    const k = clamp((r - rWell) / (rBowl - rWell), 0, 1);
    return bowlLip + (bowlEdge - bowlLip) * Math.pow(k, 1.35);
  };
  return { cx: c.cx, cz: c.cz, rOuter, rBowl, rWell, rimHeight, bowlEdge, bowlLip, wellDepth, bowlAt };
}

// ---------------------------------------------------------------- Shapiro Fountain

export const SHAPIRO_POI_ID = 'way/44653986';
export const SHAPIRO_FALLBACK_RING: XZ[] = [[133.9, -136.9], [135.7, -136.1], [137.2, -134.4], [137.7, -132.4], [137.3, -130.3], [135.9, -128.6], [134.1, -127.8], [131.2, -127.8], [131.2, -121.2], [130.4, -121.2], [130.2, -130.8], [128.8, -130.8], [127.9, -132.4], [128.3, -133.3], [130.2, -134], [130.1, -143.7], [131, -143.7], [131.1, -136.8]];

export interface ShapiroWall {
  /** Centre of the wall, unit vector along it, unit normal pointing toward the basin. */
  cx: number; cz: number; ux: number; uz: number; nx: number; nz: number;
  halfLength: number; halfThickness: number;
}

export interface ShapiroGeom {
  /** Circle fitted to the arc of the main basin. */
  basin: Circle;
  /** Ring vertices that lie on the basin arc. */
  arcPoints: XZ[];
  /** The long wall the basin is built against (absent when the ring is a plain circle). */
  wall?: ShapiroWall;
  /** Outline of the small bay on the far side of the wall (absent when there is none). */
  bay?: XZ[];
  /** Basin outline: the circle clipped at the wall face, as a polygon with `segments` arc steps. */
  basinRing(segments: number, inset?: number): XZ[];
}

function circleFrom3(a: XZ, b: XZ, c: XZ): Circle | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = a[0] * a[0] + a[1] * a[1], b2 = b[0] * b[0] + b[1] * b[1], c2 = c[0] * c[0] + c[1] * c[1];
  const cx = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const cz = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { cx, cz, r: Math.hypot(a[0] - cx, a[1] - cz) };
}

/**
 * Decompose a fountain outline into a round basin + (optionally) a straight wall and a small bay.
 * The basin circle is the one through three ring vertices that has the most other vertices within
 * `tol` of it (deterministic consensus fit), refined by least squares on those vertices.
 */
export function shapiroFountainGeom(ring: ReadonlyArray<XZ>, tol = 0.4): ShapiroGeom {
  const n = ring.length;
  let best: Circle | null = null, bestCount = -1;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    const c = circleFrom3(ring[i]!, ring[j]!, ring[k]!);
    if (!c || c.r > 60) continue;
    let count = 0;
    for (const p of ring) if (Math.abs(Math.hypot(p[0] - c.cx, p[1] - c.cz) - c.r) <= tol) count++;
    if (count > bestCount || (count === bestCount && best && c.r < best.r)) { best = c; bestCount = count; }
  }
  if (!best) best = fitCircle(ring);
  const onArc = (p: XZ, c: Circle): boolean => Math.abs(Math.hypot(p[0] - c.cx, p[1] - c.cz) - c.r) <= tol;
  let arcPoints = ring.filter((p) => onArc(p, best!));
  if (arcPoints.length >= 3) {
    const refined = fitCircle(arcPoints);
    const again = ring.filter((p) => onArc(p, refined));
    if (again.length >= arcPoints.length) { best = refined; arcPoints = again; }
  }
  let basin = best;
  let rest = ring.filter((p) => !arcPoints.includes(p));

  let wall: ShapiroWall | undefined;
  let bay: XZ[] | undefined;
  // the wall arms are the vertices beyond the basin along the long axis of the left-over vertices
  if (rest.length >= 4) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of rest) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const alongZ = maxZ - minZ >= maxX - minX;
    const along = (p: XZ): number => (alongZ ? p[1] : p[0]);
    const across = (p: XZ): number => (alongZ ? p[0] : p[1]);
    const cAlong = alongZ ? basin.cz : basin.cx, cAcross = alongZ ? basin.cx : basin.cz;
    const arms = rest.filter((p) => Math.abs(along(p) - cAlong) > basin.r * 1.05);
    if (arms.length >= 2) {
      let a0 = Infinity, a1 = -Infinity, w0 = Infinity, w1 = -Infinity;
      for (const p of arms) { a0 = Math.min(a0, along(p)); a1 = Math.max(a1, along(p)); w0 = Math.min(w0, across(p)); w1 = Math.max(w1, across(p)); }
      const mid = (w0 + w1) / 2, half = Math.max(0.3, (w1 - w0) / 2);
      const sign = cAcross >= mid ? 1 : -1;
      const w: ShapiroWall = alongZ
        ? { cx: mid, cz: (a0 + a1) / 2, ux: 0, uz: 1, nx: sign, nz: 0, halfLength: (a1 - a0) / 2, halfThickness: half }
        : { cx: (a0 + a1) / 2, cz: mid, ux: 1, uz: 0, nx: 0, nz: sign, halfLength: (a1 - a0) / 2, halfThickness: half };
      wall = w;
      // only vertices on the basin side of the wall belong to the basin arc; refit on those
      const sd = (p: XZ): number => (p[0] - w.cx) * w.nx + (p[1] - w.cz) * w.nz;
      const front = arcPoints.filter((p) => sd(p) > w.halfThickness * 0.5);
      if (front.length >= 3 && front.length < arcPoints.length) {
        arcPoints = front;
        basin = fitCircle(front);
        rest = ring.filter((p) => !arcPoints.includes(p));
      }
      // bay: left-over vertices on the far side of the wall (not part of the arms), in ring order
      const far = rest.filter((p) => !arms.includes(p) && sd(p) < w.halfThickness * 0.9);
      if (far.length >= 3) bay = far.map((p) => [p[0], p[1]] as XZ);
    }
  }

  const basinRing = (segments: number, inset = 0): XZ[] => {
    const r = Math.max(0.1, basin.r - inset);
    const out: XZ[] = [];
    if (!wall) {
      for (let i = 0; i < segments; i++) { const a = (i / segments) * Math.PI * 2; out.push([basin.cx + Math.cos(a) * r, basin.cz + Math.sin(a) * r]); }
      return out;
    }
    // signed distance of the basin centre from the wall face; clip the circle there
    const d = (basin.cx - wall.cx) * wall.nx + (basin.cz - wall.cz) * wall.nz - wall.halfThickness - inset;
    if (d >= r) {
      for (let i = 0; i < segments; i++) { const a = (i / segments) * Math.PI * 2; out.push([basin.cx + Math.cos(a) * r, basin.cz + Math.sin(a) * r]); }
      return out;
    }
    const cut = Math.acos(clamp(-d / r, -1, 1)); // half-angle of the kept arc measured from the wall normal
    const base = Math.atan2(wall.nz, wall.nx);
    for (let i = 0; i <= segments; i++) {
      const a = base - cut + (2 * cut * i) / segments;
      out.push([basin.cx + Math.cos(a) * r, basin.cz + Math.sin(a) * r]);
    }
    return out;
  };

  return { basin, arcPoints: arcPoints.map((p) => [p[0], p[1]] as XZ), wall, bay, basinRing };
}
