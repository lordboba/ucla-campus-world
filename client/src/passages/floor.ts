// Raised passage floors (PassageStrip.floor): where a passage runs above the lidar ground inside its building (the
// ground under an outline sags towards the building's base), the floor is a straight slope between the ground just
// outside its two mouths, extended `apron` metres beyond each mouth (only above lower ground: groundAt takes the max).
// Pure: the walkable height function and the floor slab geometry.
import type { Passage, PassageStrip, XZ } from '../../../shared/types.ts';
import type { GeomBuilder } from '../pois/geom.ts';

export interface Floor { strip: PassageStrip; pts: XZ[]; cum: number[]; length: number; a0: number; a1: number; y0: number; y1: number; hw: number }

export function raisedFloors(passages: readonly Passage[], skipModelled = true): Floor[] {
  const out: Floor[] = [];
  for (const p of passages) {
    if (p.kind === 'underpass' || (skipModelled && p.modelled?.length)) continue;
    for (const s of p.strips ?? []) {
      if (!s.floor) continue;
      const pts = s.centre, cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      out.push({ strip: s, pts, cum, length: cum[cum.length - 1], a0: s.apron?.[0] ?? 0, a1: s.apron?.[1] ?? 0, y0: s.floor[0], y1: s.floor[1], hw: p.width / 2 });
    }
  }
  return out;
}

/** Floor height at arc length s (clamped to the strip; level over the aprons). */
export const floorAtS = (f: Floor, s: number): number => f.y0 + ((f.y1 - f.y0) * Math.max(0, Math.min(f.length, s))) / (f.length || 1);

/** [minX, minZ, maxX, maxZ] of everything floorAt can accept: the centre line, its apron ends, padded by hw + 0.05. */
type Box = readonly [number, number, number, number];
const boxes = new WeakMap<Floor, Box | null>();

/** Bounds of the floor (null: fewer than 2 points, where floorAt's loop never runs and no box applies). */
function boxOf(f: Floor): Box | null {
  let box = boxes.get(f);
  if (box !== undefined) return box;
  const p = f.pts, n = p.length;
  if (n < 2) { boxes.set(f, null); return null; }
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const add = (x: number, z: number): void => { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); };
  for (const q of p) add(q[0], q[1]);
  // the first / last segment extended over the aprons, exactly as floorAt extends them (same unit vector, same || 1e-9)
  const beyond = (from: XZ, to: XZ, by: number): void => {
    const dx = to[0] - from[0], dz = to[1] - from[1], l = Math.sqrt(dx * dx + dz * dz || 1e-9);
    add(to[0] + (dx / l) * by, to[1] + (dz / l) * by);
  };
  beyond(p[1], p[0], f.a0);
  beyond(p[n - 2], p[n - 1], f.a1);
  // a slack far above float error: points just outside it are far beyond hw + 0.05 of every segment
  const pad = f.hw + 0.05 + 1e-3;
  box = [x0 - pad, z0 - pad, x1 + pad, z1 + pad];
  boxes.set(f, box);
  return box;
}

/** Walkable floor under (x, z), or undefined when not over the strip (+ its aprons). */
export function floorAt(f: Floor, x: number, z: number): number | undefined {
  // most probes are nowhere near this floor: reject them before the segment loop (the per-segment search below was
  // about 1 s of main thread during load). A NaN / infinite probe still goes through the loop (unchanged answers).
  const box = boxOf(f);
  if (box && (x < box[0] || z < box[1] || x > box[2] || z > box[3]) && Number.isFinite(x + z)) return undefined;
  let best = Infinity, sAt = 0, lat = 0;
  const n = f.pts.length;
  for (let i = 1; i < n; i++) {
    const a = f.pts[i - 1], b = f.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9, l = Math.sqrt(l2);
    // the first / last segment extends over the aprons
    const tMin = i === 1 ? -f.a0 / l : 0, tMax = i === n - 1 ? 1 + f.a1 / l : 1;
    const t = Math.max(tMin, Math.min(tMax, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
    const d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
    if (d < best) { best = d; sAt = f.cum[i - 1] + t * l; lat = d; }
  }
  return lat <= f.hw + 0.05 ? floorAtS(f, sAt) : undefined;
}

/** Highest raised floor under (x, z) reachable from fromY (+ stepUp), or undefined. */
export function floorsSurfaceAt(floors: readonly Floor[], x: number, z: number, fromY?: number, stepUp = 0.6): number | undefined {
  let best: number | undefined;
  for (const f of floors) {
    const y = floorAt(f, x, z);
    if (y !== undefined && (fromY === undefined || y <= fromY + stepUp) && (best === undefined || y > best)) best = y;
  }
  return best;
}

/** The floor slab (top + side skirts down below the ground), aprons included. */
export function addFloorSlab(b: GeomBuilder, f: Floor, ground: (x: number, z: number) => number, rgb: [number, number, number]): void {
  b.rgb(rgb[0], rgb[1], rgb[2]);
  const ext: XZ[] = [...f.pts];
  const dir = (a: XZ, c: XZ): XZ => { const l = Math.hypot(a[0] - c[0], a[1] - c[1]) || 1; return [(a[0] - c[0]) / l, (a[1] - c[1]) / l]; };
  const d0 = dir(f.pts[0], f.pts[1]), d1 = dir(f.pts[f.pts.length - 1], f.pts[f.pts.length - 2]);
  const sOf: number[] = [-f.a0, ...f.cum, f.length + f.a1];
  const pts: XZ[] = [[ext[0][0] + d0[0] * f.a0, ext[0][1] + d0[1] * f.a0], ...ext, [ext[ext.length - 1][0] + d1[0] * f.a1, ext[ext.length - 1][1] + d1[1] * f.a1]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i], l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l < 0.05) continue;
    const rx = (-(c[1] - a[1]) / l) * f.hw, rz = ((c[0] - a[0]) / l) * f.hw;
    const ya = floorAtS(f, sOf[i - 1]) + 0.02, yc = floorAtS(f, sOf[i]) + 0.02;
    b.quadN([a[0] - rx, ya, a[1] - rz], [a[0] + rx, ya, a[1] + rz], [c[0] + rx, yc, c[1] + rz], [c[0] - rx, yc, c[1] - rz], 0, 1, 0);
    for (const sgn of [-1, 1]) {
      const ax = a[0] + rx * sgn, az = a[1] + rz * sgn, cx = c[0] + rx * sgn, cz = c[1] + rz * sgn;
      const ga = Math.min(ya, ground(ax, az)) - 0.3, gc = Math.min(yc, ground(cx, cz)) - 0.3;
      b.quadN([ax, ga, az], [cx, gc, cz], [cx, yc, cz], [ax, ya, az], rx * sgn, 0, rz * sgn);
    }
  }
}
