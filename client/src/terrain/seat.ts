// Seating buildings on sloped ground. Pure functions, no three.js / DOM.
//
// A flat-bottomed building on a slope either floats on its downhill side or is buried on its uphill side. The
// terrain file precomputes, per building, the lowest (y) and highest (yMax) ground under the footprint.
// seatBuilding() turns that into the floor height and the height of the plinth (a foundation wall under the
// footprint outline) needed to close the gap down to the lowest ground; buildPlinth() makes that wall.
import type { BuildingGround } from '../../../shared/types.ts';
import type { Heightfield } from '../../../shared/terrain.ts';
import type { MeshData, XZPoint } from './drape.ts';

export interface SeatOptions {
  /**
   * Where the ground floor goes between the lowest (0) and highest (1) ground under the footprint.
   * Default 1: the floor is level with the uphill side, nothing is buried, and the plinth covers the downhill
   * side. 0 digs the building into the hill instead (no plinth, uphill walls partly underground).
   */
  bias?: number;
  /** Cap on the exposed plinth (floor above the lowest ground), metres; beyond it the building digs in. Default: no cap. */
  maxPlinth?: number;
  /** How far the plinth continues below the lowest ground, metres (default 1) so no gap can show
   *  (the table samples the outline every <= cellSize; ground between samples can be a few decimetres lower). */
  embed?: number;
  /** Used when `id` has no entry in `buildingGround` (default { y: 0, yMax: 0 } => flat ground at y 0). */
  fallback?: BuildingGround;
}

export interface BuildingSeat {
  /** Game y of the ground floor (bottom of the building mesh). */
  baseY: number;
  /** Height of the plinth wall hanging below baseY: baseY - lowest ground + embed. Always >= the ground range it covers. */
  plinthHeight: number;
  /** baseY - lowest ground under the footprint: how much plinth is visible at the lowest point. */
  exposed: number;
  /** highest ground under the footprint - baseY (> 0 only with bias < 1 or maxPlinth): how deep the uphill side is dug in. */
  buried: number;
  /** Lowest / highest ground under the footprint. */
  groundMin: number;
  groundMax: number;
  /** False when the id was not in the table and the fallback was used. */
  found: boolean;
}

export function seatBuilding(
  buildingGround: Readonly<Record<string, BuildingGround>> | null | undefined, id: string, opts: SeatOptions = {},
): BuildingSeat {
  // own properties only: an id such as 'constructor' must not resolve to Object.prototype
  const entry = buildingGround && Object.prototype.hasOwnProperty.call(buildingGround, id) ? buildingGround[id] : undefined;
  const g = entry ?? opts.fallback ?? { y: 0, yMax: 0 };
  // a half-broken entry (one non-finite value) seats on the value that is usable; a fully broken one at y 0
  const gy = Number.isFinite(g.y) ? g.y : Number.isFinite(g.yMax) ? g.yMax : 0;
  const gMax = Number.isFinite(g.yMax) ? g.yMax : gy;
  const lo = Math.min(gy, gMax), hi = Math.max(gy, gMax);
  const fin = (v: number | undefined, d: number): number => (v !== undefined && Number.isFinite(v) ? v : d);
  const bias = Math.min(1, Math.max(0, fin(opts.bias, 1)));
  let baseY = lo + (hi - lo) * bias;
  const maxPlinth = fin(opts.maxPlinth, Infinity);
  if (baseY - lo > maxPlinth) baseY = lo + Math.max(0, maxPlinth);
  const embed = Math.max(0, fin(opts.embed, 1));
  return { baseY, plinthHeight: baseY - lo + embed, exposed: baseY - lo, buried: hi - baseY, groundMin: lo, groundMax: hi, found: entry !== undefined };
}

/**
 * BuildingGround for a footprint, measured the same way tools/src/terrain.ts does: outer ring vertices, points
 * every <= cellSize along its edges, and the centroid. For buildings missing from the published table (other
 * zones, fixtures, runtime-generated structures).
 */
export function computeBuildingGround(footprint: ReadonlyArray<XZPoint>, hf: Heightfield, centroid?: XZPoint): BuildingGround {
  let min = Infinity, max = -Infinity;
  const visit = (x: number, z: number): void => {
    const y = hf.heightAt(x, z);
    if (y < min) min = y;
    if (y > max) max = y;
  };
  let sx = 0, sz = 0;
  footprint = finiteRing(footprint);
  const n = footprint.length;
  for (let i = 0; i < n; i++) {
    const a = footprint[i], b = footprint[(i + 1) % n];
    sx += a[0]; sz += a[1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / hf.cellSize));
    for (let k = 0; k < steps; k++) { const t = k / steps; visit(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); }
  }
  if (n === 0) return { y: 0, yMax: 0 };
  if (centroid && Number.isFinite(centroid[0]) && Number.isFinite(centroid[1])) visit(centroid[0], centroid[1]); else visit(sx / n, sz / n);
  return { y: min, yMax: max };
}

/** The ring without non-finite vertices (the same array when there are none). */
function finiteRing(ring: ReadonlyArray<XZPoint>): ReadonlyArray<XZPoint> {
  for (let i = 0; i < ring.length; i++) {
    if (!Number.isFinite(ring[i][0]) || !Number.isFinite(ring[i][1])) return ring.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }
  return ring;
}

function signedArea(ring: ReadonlyArray<XZPoint>): number {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export interface PlinthOptions {
  holes?: ReadonlyArray<ReadonlyArray<XZPoint>>;
  /** Push the wall outwards by this many metres so it does not z-fight the building wall above it (default 0). */
  outset?: number;
  /** Metres per UV unit (default 4): u runs along the wall, v down from the floor. */
  uvScale?: number;
}

/**
 * Foundation wall under a footprint: vertical quads from `baseY` down to `baseY - plinthHeight` along the outer
 * ring (and around holes/courtyards), facing outwards whatever the ring's winding. Flat-shaded (4 vertices per
 * wall segment). No caps: the building covers the top and the bottom is underground.
 */
export function buildPlinth(footprint: ReadonlyArray<XZPoint>, baseY: number, plinthHeight: number, opts: PlinthOptions = {}): MeshData {
  if (!(plinthHeight > 0) || !Number.isFinite(plinthHeight) || !Number.isFinite(baseY)) {
    return { positions: new Float32Array(0), normals: new Float32Array(0), uvs: new Float32Array(0), indices: new Uint32Array(0) };
  }
  const rings: Array<{ ring: ReadonlyArray<XZPoint>; hole: boolean }> = [{ ring: finiteRing(footprint), hole: false }];
  for (const h of opts.holes ?? []) rings.push({ ring: finiteRing(h), hole: true });
  let segs = 0;
  for (const r of rings) if (r.ring.length >= 3) segs += r.ring.length;
  const positions = new Float32Array(segs * 12), normals = new Float32Array(segs * 12), uvs = new Float32Array(segs * 8);
  const indices = new Uint32Array(segs * 6);
  const uvInv = 1 / (opts.uvScale !== undefined && opts.uvScale > 0 && Number.isFinite(opts.uvScale) ? opts.uvScale : 4);
  const outset = opts.outset !== undefined && Number.isFinite(opts.outset) ? opts.outset : 0;
  const y0 = baseY, y1 = baseY - plinthHeight;
  let v = 0, t = 0, used = 0;
  for (const { ring, hole } of rings) {
    const n = ring.length;
    if (n < 3) continue;
    // In (x east, z south) a ring with positive shoelace area runs clockwise on the map; its outward normal for
    // edge direction (dx, dz) is (dz, -dx). Holes face into the courtyard, i.e. the opposite way.
    const sign = (signedArea(ring) >= 0 ? 1 : -1) * (hole ? -1 : 1);
    let along = 0;
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const nx = (dz / len) * sign, nz = (-dx / len) * sign;
      const ox = nx * outset, oz = nz * outset;
      // p (top at a), q (top at b), r (bottom at a), s (bottom at b)
      const base = v;
      for (let k = 0; k < 4; k++, v++) {
        const pt = k % 2 === 0 ? a : b;
        positions[v * 3] = pt[0] + ox; positions[v * 3 + 1] = k < 2 ? y0 : y1; positions[v * 3 + 2] = pt[1] + oz;
        normals[v * 3] = nx; normals[v * 3 + 1] = 0; normals[v * 3 + 2] = nz;
        uvs[v * 2] = (along + (k % 2 === 0 ? 0 : len)) * uvInv; uvs[v * 2 + 1] = (k < 2 ? 0 : plinthHeight) * uvInv;
      }
      along += len;
      // counter-clockwise seen from outside: cross(edge, down) must equal the outward normal
      // edge x down = (dx,0,dz) x (0,-1,0) = (dz, 0, -dx)  => matches when sign > 0
      if (sign > 0) { indices[t++] = base; indices[t++] = base + 1; indices[t++] = base + 2; indices[t++] = base + 1; indices[t++] = base + 3; indices[t++] = base + 2; }
      else { indices[t++] = base; indices[t++] = base + 2; indices[t++] = base + 1; indices[t++] = base + 1; indices[t++] = base + 2; indices[t++] = base + 3; }
      used++;
    }
  }
  if (used === segs) return { positions, normals, uvs, indices };
  return { positions: positions.slice(0, v * 3), normals: normals.slice(0, v * 3), uvs: uvs.slice(0, v * 2), indices: indices.slice(0, t) };
}
