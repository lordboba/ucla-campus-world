// buildChunkGeometry: buildings of one chunk -> transferable typed arrays, for one LOD. Pure (no DOM / WebGL):
// runs in a Web Worker (chunkWorker.ts) or on the main thread, and is unit-tested on the real zone file.
//
// Output vertex formats
//   LOD 0 / 1  the campus vertex format of materials/facade.ts (position, normal, aUv, aSurf, aTint, aWinA, aWinB)
//              for ONE mesh with CampusMaterials.building: facade walls + roofs + plinths (+ doors on LOD 0).
//   LOD 2      position, normal, color (linear RGB): flat-coloured prisms for a vertexColors Lambert material.
// All geometry is indexed, flat-shaded, counter-clockwise seen from outside, in ZONE coordinates.
//
// What each LOD contains
//   LOD 0  exact footprint + holes; walls with window attributes; baked inner-corner AO; roof per roofRule.ts:
//          flat slab, slab recessed behind a 0.6 m parapet (0.3 m thick where the footprint can be inset), true
//          gabled / hipped roofs on rectangular footprints, and an inset "hip skirt" (sloped tile band + tiled
//          deck) on every other footprint; plinth down to 1 m below the lowest ground; door frame + leaf at every
//          entrance, plus canopy and step for named buildings.
//   LOD 1  footprint simplified to 0.4 m, courtyards < 30 m2 dropped; same walls (windows optional); flat roof in
//          the roof tile, except rectangular footprints which keep their gabled / hipped roof; plinth; no doors.
//   LOD 2  footprint simplified to 2 m (4 m when still > 12 vertices), courtyards < 200 m2 dropped, buildings
//          < 10 m2 dropped; walls from below the lowest ground to the top, flat cap; flat colours.
import type { Building, BuildingGround, XZ } from '../../../shared/types.ts';
import { Earcut } from 'three/src/extras/Earcut.js';
import { bakeGroundAO } from '../materials/ao.ts';
import { facadeAttributes, facadeStyleFor, type FacadeStyle, type WallSegment } from '../materials/facade.ts';
import { WindowStyle } from '../materials/interiorMath.ts';
import { Tile } from '../materials/tiles.ts';
import { seatBuilding, type SeatOptions } from '../terrain/seat.ts';
import { cleanRing, distSqToRing, entranceFrame, insetRing, orientRing, pointInRing, signedArea, simplifyRing } from './geom2d.ts';
import { roofSpecFor, type RoofSpec } from './roofRule.ts';

export type BuildLod = 0 | 1 | 2;

export interface ChunkBuildParams {
  /** Terrain seating policy (terrain/seat.ts). MUST be the one collision / doors / interiors use. Default {}. */
  seat?: SeatOptions;
  /** Linear RGB per tile (CampusMaterials.pixels.avgColor) for the LOD 2 flat colours. Default: built-in table. */
  tileAvg?: ArrayLike<number>;
  /** LOD 1 walls keep their window grid (default true). false = bare wall tile. */
  lod1Windows?: boolean;
  /** LOD 0: door frames / canopies at Building.entrances (default true). */
  doors?: boolean;
  /** LOD 0: bake inner-corner AO into aSurf.y (default true). */
  bakeAO?: boolean;
  /**
   * LOD 0: terrain height just outside each entrance, per Building.id, in the order of Building.entrances
   * (see entranceGroundHeights). The door is put there, clamped to [lowest ground, floor level], so that on a slope
   * the downhill doors open at grade through the plinth instead of hanging at floor level. Missing: floor level.
   */
  entranceY?: Readonly<Record<string, ArrayLike<number>>>;
}

export interface ChunkGeometry {
  lod: BuildLod;
  vertexCount: number;
  triangleCount: number;
  index: Uint32Array;
  position: Float32Array;
  normal: Float32Array;
  /** LOD 0 / 1 only. */
  aUv?: Float32Array; aSurf?: Float32Array; aTint?: Float32Array; aWinA?: Float32Array; aWinB?: Float32Array;
  /** LOD 2 only: linear RGB. */
  color?: Float32Array;
  /** [minX, minY, minZ, maxX, maxY, maxZ]; all zero for an empty chunk. */
  bounds: Float32Array;
  /** Per input building: [first index, index count] into `index` (0, 0 when it produced nothing). */
  ranges: Uint32Array;
  /** Ids of buildings that produced no geometry (degenerate footprint, or too small for LOD 2). */
  skipped: string[];
}

/** Average linear colour per tile of the procedural atlas (measured from generateAtlasPixels(256)). */
export const DEFAULT_TILE_AVG: readonly number[] = [
  0.288, 0.13, 0.089, 0.415, 0.212, 0.128, 0.481, 0.351, 0.21, 0.636, 0.548, 0.397, 0.335, 0.103, 0.038, 0.318, 0.302, 0.267,
  0.716, 0.67, 0.585, 0.039, 0.054, 0.064, 0.039, 0.039, 0.042, 0.262, 0.106, 0.065, 0.096, 0.183, 0.034, 0.1, 0.062, 0.037,
  0.272, 0.302, 0.32, 0.362, 0.344, 0.307, 0.18, 0.165, 0.135, 1, 1, 1,
];

const PARAPET_H = 0.6, PARAPET_T = 0.3;
const WHITE: readonly [number, number, number] = [1, 1, 1];

// ------------------------------------------------------------------------------------------------ writer
class Writer {
  n = 0; ni = 0;
  position: Float32Array; normal: Float32Array; index: Uint32Array;
  aUv: Float32Array | null = null; aSurf: Float32Array | null = null; aTint: Float32Array | null = null;
  aWinA: Float32Array | null = null; aWinB: Float32Array | null = null; color: Float32Array | null = null;
  private cap: number;

  constructor(readonly campus: boolean, cap = 1024) {
    this.cap = cap;
    this.position = new Float32Array(cap * 3); this.normal = new Float32Array(cap * 3); this.index = new Uint32Array(cap * 3);
    if (campus) {
      this.aUv = new Float32Array(cap * 4); this.aSurf = new Float32Array(cap * 3); this.aTint = new Float32Array(cap * 3);
      this.aWinA = new Float32Array(cap * 4); this.aWinB = new Float32Array(cap * 4);
    } else this.color = new Float32Array(cap * 3);
  }

  private static grow<T extends Float32Array | Uint32Array>(a: T, len: number): T {
    const b = new (a.constructor as { new(n: number): T })(len);
    b.set(a);
    return b;
  }

  reserveVertices(extra: number): void {
    if (this.n + extra <= this.cap) return;
    let cap = this.cap;
    while (cap < this.n + extra) cap *= 2;
    this.cap = cap;
    this.position = Writer.grow(this.position, cap * 3); this.normal = Writer.grow(this.normal, cap * 3);
    if (this.aUv) this.aUv = Writer.grow(this.aUv, cap * 4);
    if (this.aSurf) this.aSurf = Writer.grow(this.aSurf, cap * 3);
    if (this.aTint) this.aTint = Writer.grow(this.aTint, cap * 3);
    if (this.aWinA) this.aWinA = Writer.grow(this.aWinA, cap * 4);
    if (this.aWinB) this.aWinB = Writer.grow(this.aWinB, cap * 4);
    if (this.color) this.color = Writer.grow(this.color, cap * 3);
  }
  reserveIndices(extra: number): void {
    if (this.ni + extra <= this.index.length) return;
    let len = this.index.length;
    while (len < this.ni + extra) len *= 2;
    this.index = Writer.grow(this.index, len);
  }

  /**
   * One vertex of non-facade geometry. Campus format: world-projected `tile` with `tint` and `ao`.
   * Flat-colour format: colour = tint (the caller passes the final linear colour), tile / ao ignored.
   */
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, tile: number, tint: readonly [number, number, number], ao: number): number {
    this.reserveVertices(1);
    const v = this.n++;
    this.position[v * 3] = x; this.position[v * 3 + 1] = y; this.position[v * 3 + 2] = z;
    this.normal[v * 3] = nx; this.normal[v * 3 + 1] = ny; this.normal[v * 3 + 2] = nz;
    if (this.color) {
      this.color[v * 3] = tint[0]; this.color[v * 3 + 1] = tint[1]; this.color[v * 3 + 2] = tint[2];
    } else {
      const s = this.aSurf as Float32Array, t = this.aTint as Float32Array, u = this.aUv as Float32Array, a = this.aWinA as Float32Array, b = this.aWinB as Float32Array;
      s[v * 3] = tile; s[v * 3 + 1] = ao; s[v * 3 + 2] = -1;
      t[v * 3] = tint[0]; t[v * 3 + 1] = tint[1]; t[v * 3 + 2] = tint[2];
      u[v * 4] = 0; u[v * 4 + 1] = 0; u[v * 4 + 2] = 0; u[v * 4 + 3] = 0;
      a[v * 4] = 1; a[v * 4 + 1] = 1; a[v * 4 + 2] = 0; a[v * 4 + 3] = 0;
      b[v * 4] = 0; b[v * 4 + 1] = 0; b[v * 4 + 2] = 0; b[v * 4 + 3] = WindowStyle.World;
    }
    return v;
  }

  tri(a: number, b: number, c: number): void {
    this.reserveIndices(3);
    this.index[this.ni++] = a; this.index[this.ni++] = b; this.index[this.ni++] = c;
  }
}

type P3 = readonly [number, number, number];

/**
 * Flat-shaded polygon (3 or 4 corners, planar). The winding is chosen so that the face normal has a positive dot
 * product with (rx, ry, rz); degenerate polygons are skipped.
 */
function face(w: Writer, pts: readonly P3[], rx: number, ry: number, rz: number, tile: number, tint: readonly [number, number, number], ao: number): void {
  const n = pts.length;
  // Newell normal: robust for quads with a short edge
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]);
  }
  const l = Math.hypot(nx, ny, nz);
  if (!(l > 1e-9)) return;
  nx /= l; ny /= l; nz /= l;
  const flip = nx * rx + ny * ry + nz * rz < 0;
  if (flip) { nx = -nx; ny = -ny; nz = -nz; }
  const base = w.n;
  for (let i = 0; i < n; i++) { const p = pts[i]; w.vertex(p[0], p[1], p[2], nx, ny, nz, tile, tint, ao); }
  for (let i = 1; i + 1 < n; i++) {
    if (flip) w.tri(base, base + i + 1, base + i); else w.tri(base, base + i, base + i + 1);
  }
}

/** Horizontal cap over a polygon with holes at height y. `up` picks the facing. Returns the triangle count. */
function addCap(w: Writer, outer: readonly XZ[], holes: readonly (readonly XZ[])[], y: number, up: boolean, tile: number, tint: readonly [number, number, number], ao: number): number {
  const flat: number[] = [], holeIdx: number[] = [];
  for (const p of outer) flat.push(p[0], p[1]);
  for (const h of holes) { holeIdx.push(flat.length / 2); for (const p of h) flat.push(p[0], p[1]); }
  const tris = Earcut.triangulate(flat, holeIdx, 2);
  if (!tris.length) return 0;
  const base = w.n, ny = up ? 1 : -1;
  for (let i = 0; i < flat.length; i += 2) w.vertex(flat[i], y, flat[i + 1], 0, ny, 0, tile, tint, ao);
  let count = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    const cross = (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]) - (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2]);
    if (Math.abs(cross) < 1e-9) continue;
    // positive shoelace in x/z = facing down (-y)
    if (cross > 0 === up) w.tri(base + a, base + c, base + b); else w.tri(base + a, base + b, base + c);
    count++;
  }
  return count;
}

/** Vertical quads along a ring between y0 and y1. `outward` = faces away from the solid enclosed by the ring. */
function addRingWall(w: Writer, ring: readonly XZ[], y0: number, y1: number, outward: boolean, tile: number, tint: readonly [number, number, number], ao: number, aoTop = ao): void {
  const sign = (signedArea(ring) > 0 ? 1 : -1) * (outward ? 1 : -1);
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.02) continue;
    const nx = (sign * dz) / len, nz = (-sign * dx) / len;
    const v = w.n;
    w.vertex(a[0], y0, a[1], nx, 0, nz, tile, tint, ao);
    w.vertex(b[0], y0, b[1], nx, 0, nz, tile, tint, ao);
    w.vertex(b[0], y1, b[1], nx, 0, nz, tile, tint, aoTop);
    w.vertex(a[0], y1, a[1], nx, 0, nz, tile, tint, aoTop);
    // (b - a) x up = (-dz, 0, dx): equals the normal when sign < 0
    if (sign < 0) { w.tri(v, v + 1, v + 2); w.tri(v, v + 2, v + 3); } else { w.tri(v, v + 2, v + 1); w.tri(v, v + 3, v + 2); }
  }
}

/** Closed box of size (sx, sy, sz) centred at the local offset (ox, oy, oz), rotated by (cos, sin) about y, at (px, py, pz). */
function addBox(w: Writer, px: number, py: number, pz: number, cos: number, sin: number, ox: number, oy: number, oz: number, sx: number, sy: number, sz: number, tile: number, tint: readonly [number, number, number], ao: number): void {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const P = (lx: number, ly: number, lz: number): P3 => {
    const x = ox + lx, z = oz + lz;
    return [px + x * cos + z * sin, py + oy + ly, pz - x * sin + z * cos];
  };
  const v000 = P(-hx, -hy, -hz), v100 = P(hx, -hy, -hz), v110 = P(hx, hy, -hz), v010 = P(-hx, hy, -hz);
  const v001 = P(-hx, -hy, hz), v101 = P(hx, -hy, hz), v111 = P(hx, hy, hz), v011 = P(-hx, hy, hz);
  const c = P(0, 0, 0);
  const f = (a: P3, b: P3, d: P3, e: P3): void => {
    const mx = (a[0] + b[0] + d[0] + e[0]) / 4 - c[0], my = (a[1] + b[1] + d[1] + e[1]) / 4 - c[1], mz = (a[2] + b[2] + d[2] + e[2]) / 4 - c[2];
    face(w, [a, b, d, e], mx, my, mz, tile, tint, ao);
  };
  f(v001, v101, v111, v011); f(v100, v000, v010, v110); f(v101, v100, v110, v111);
  f(v000, v001, v011, v010); f(v011, v111, v110, v010); f(v000, v100, v101, v001);
}

// ------------------------------------------------------------------------------------------------ building prep
/** Vertical placement of a building on the terrain: the single source for meshes, prisms and tests. */
export interface BuildingExtent {
  /** Game y of the ground floor (terrain seat). */
  baseY: number;
  /** Wall bottom (baseY + minHeight) and wall top. */
  y0: number; y1: number;
  /** Lowest ground under the footprint. */
  groundMin: number;
  /** Height of the plinth hanging below baseY (0 for floating parts). */
  plinthHeight: number;
  /** True when the building stands on the ground (minHeight < 0.2 m). */
  grounded: boolean;
}

export function buildingExtent(b: Pick<Building, 'id' | 'height' | 'minHeight'>, ground: Readonly<Record<string, BuildingGround>> | null | undefined, seat: SeatOptions = {}): BuildingExtent {
  const s = seatBuilding(ground, b.id, seat);
  const fin = (v: number | undefined): number => (v !== undefined && Number.isFinite(v) ? v : 0);
  const minH = Math.max(0, fin(b.minHeight));
  const y0 = s.baseY + minH;
  const y1 = Math.max(s.baseY + fin(b.height), y0 + 0.5);
  const grounded = minH < 0.2;
  return { baseY: s.baseY, y0, y1, groundMin: s.groundMin, plinthHeight: grounded ? s.plinthHeight + minH : 0, grounded };
}

/** Cleaned footprint: outer ring with positive shoelace area, holes negative; null when degenerate. */
export function prepareFootprint(b: Pick<Building, 'footprint' | 'holes'>): { outer: XZ[]; holes: XZ[][]; area: number } | null {
  const outer0 = cleanRing(b.footprint);
  if (outer0.length < 3) return null;
  const a = signedArea(outer0);
  if (!(Math.abs(a) >= 0.5)) return null;
  const outer = orientRing(outer0, true);
  const holes: XZ[][] = [];
  let area = Math.abs(a);
  for (const h of b.holes ?? []) {
    const hc = cleanRing(h);
    if (hc.length < 3) continue;
    const ha = Math.abs(signedArea(hc));
    if (ha < 0.5) continue;
    holes.push(orientRing(hc, false));
    area -= ha;
  }
  return { outer, holes, area: Math.max(area, 0.5) };
}

/** A footprint that is a rectangle (after 0.3 m simplification): corners in ring order, long edges are 0-1 and 2-3. */
interface RectRoof { c: [XZ, XZ, XZ, XZ]; halfWidth: number; length: number; }

function rectOf(outer: XZ[]): RectRoof | null {
  const r = simplifyRing(outer, 0.3);
  if (r.length !== 4) return null;
  const e = [0, 1, 2, 3].map((i) => {
    const a = r[i], b = r[(i + 1) % 4];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    return { dx: dx / (l || 1), dz: dz / (l || 1), l };
  });
  for (let i = 0; i < 4; i++) {
    if (e[i].l < 1.5) return null;
    if (Math.abs(e[i].dx * e[(i + 1) % 4].dx + e[i].dz * e[(i + 1) % 4].dz) > 0.3) return null;
  }
  const s = e[0].l + e[2].l >= e[1].l + e[3].l ? 0 : 1; // first long edge
  const c: [XZ, XZ, XZ, XZ] = [r[s], r[(s + 1) % 4], r[(s + 2) % 4], r[(s + 3) % 4]];
  return { c, halfWidth: (e[(s + 1) % 4].l + e[(s + 3) % 4].l) / 4, length: (e[s].l + e[(s + 2) % 4].l) / 2 };
}

export type ResolvedRoofKind = 'flat' | 'parapet' | 'gabled' | 'hipped' | 'hip-skirt' | 'flat-tiled';

/** The roof actually built for a footprint: the rule (roofRule.ts) limited by what the footprint geometry allows. */
export interface ResolvedRoof {
  kind: ResolvedRoofKind;
  spec: RoofSpec;
  /** Height of the roof above the wall top (0 for flat roofs). */
  rise: number;
  rect?: RectRoof;
  /** Inset outer ring (parapet inner edge / hip-skirt top edge); absent = zero-thickness parapet. */
  inset?: XZ[];
}

function holesInside(ring: readonly XZ[], holes: readonly (readonly XZ[])[], clearance: number): boolean {
  const c2 = clearance * clearance;
  for (const h of holes) for (const p of h) {
    if (!pointInRing(p[0], p[1], ring) || distSqToRing(p[0], p[1], ring) < c2) return false;
  }
  return true;
}

export function resolveRoof(b: Parameters<typeof roofSpecFor>[0], outer: XZ[], holes: XZ[][], area: number): ResolvedRoof {
  const spec = roofSpecFor(b);
  if (spec.kind === 'flat') return { kind: 'flat', spec, rise: 0 };
  if (spec.kind === 'parapet') {
    const inset = insetRing(outer, PARAPET_T);
    return { kind: 'parapet', spec, rise: 0, inset: inset && holesInside(inset, holes, 0.4) ? inset : undefined };
  }
  const tan = Math.tan((spec.pitchDeg * Math.PI) / 180);
  if (!holes.length) {
    const rect = rectOf(outer);
    if (rect) return { kind: spec.kind, spec, rise: Math.min(5, Math.max(0.6, rect.halfWidth * tan)), rect };
  }
  // any other footprint: sloped tile band around the eaves + tiled deck
  let d = Math.min(4.5, Math.max(1.2, Math.sqrt(area) * 0.22));
  for (let k = 0; k < 3; k++, d *= 0.5) {
    const inset = insetRing(outer, d);
    if (inset && holesInside(inset, holes, 0.5)) return { kind: 'hip-skirt', spec, rise: Math.max(0.4, d * tan), inset };
  }
  return { kind: 'flat-tiled', spec, rise: 0 };
}

// ------------------------------------------------------------------------------------------------ parts
function appendFacade(w: Writer, b: Building, segs: WallSegment[], style: Partial<FacadeStyle> | undefined, bakeAO: boolean): void {
  if (!segs.length) return;
  const fa = facadeAttributes(b, segs, style);
  if (bakeAO) {
    const ao = bakeGroundAO(fa.position, fa.normal, { indices: fa.index, groundStrength: 0, cornerStrength: 0.3 });
    for (let i = 0; i < fa.count; i++) fa.aSurf[i * 3 + 1] = ao[i];
  }
  w.reserveVertices(fa.count); w.reserveIndices(fa.index.length);
  const v0 = w.n;
  w.position.set(fa.position, v0 * 3); w.normal.set(fa.normal, v0 * 3);
  (w.aUv as Float32Array).set(fa.aUv, v0 * 4); (w.aSurf as Float32Array).set(fa.aSurf, v0 * 3); (w.aTint as Float32Array).set(fa.aTint, v0 * 3);
  (w.aWinA as Float32Array).set(fa.aWinA, v0 * 4); (w.aWinB as Float32Array).set(fa.aWinB, v0 * 4);
  w.n += fa.count;
  for (let i = 0; i < fa.index.length; i++) w.index[w.ni++] = fa.index[i] + v0;
}

function ringSegments(out: WallSegment[], ring: readonly XZ[], y0: number, y1: number, hole: boolean): void {
  // outer rings are positive, holes negative (prepareFootprint): the outward normal of a->b is sign * (dz, -dx)
  const sign = (signedArea(ring) > 0 ? 1 : -1) * (hole ? -1 : 1);
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (!(len >= 0.05)) continue;
    out.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], y0, y1, nx: (sign * dz) / len, nz: (-sign * dx) / len });
  }
}

function addPitchedRect(w: Writer, roof: ResolvedRoof, y1: number, wallTile: number, wallTint: readonly [number, number, number]): void {
  const { c, halfWidth, length } = roof.rect as RectRoof;
  const { tile, tint } = roof.spec;
  const top = y1 + roof.rise;
  const m1: XZ = [(c[1][0] + c[2][0]) / 2, (c[1][1] + c[2][1]) / 2], m3: XZ = [(c[3][0] + c[0][0]) / 2, (c[3][1] + c[0][1]) / 2];
  const cx = (m1[0] + m3[0]) / 2, cz = (m1[1] + m3[1]) / 2;
  let r0: XZ = m3, r1: XZ = m1;
  const hipped = roof.kind === 'hipped';
  if (hipped) {
    const run = Math.min(halfWidth, length / 2);
    const dx = (m1[0] - m3[0]) / (length || 1), dz = (m1[1] - m3[1]) / (length || 1);
    r0 = [m3[0] + dx * run, m3[1] + dz * run]; r1 = [m1[0] - dx * run, m1[1] - dz * run];
  }
  const apex = Math.hypot(r1[0] - r0[0], r1[1] - r0[1]) < 0.05;
  const p = (q: XZ, y: number): P3 => [q[0], y, q[1]];
  const R0 = p(r0, top), R1 = p(r1, top);
  if (apex) {
    face(w, [p(c[0], y1), p(c[1], y1), R0], 0, 1, 0, tile, tint, 1);
    face(w, [p(c[2], y1), p(c[3], y1), R0], 0, 1, 0, tile, tint, 1);
  } else {
    face(w, [p(c[0], y1), p(c[1], y1), R1, R0], 0, 1, 0, tile, tint, 1);
    face(w, [p(c[2], y1), p(c[3], y1), R0, R1], 0, 1, 0, tile, tint, 1);
  }
  if (hipped) {
    face(w, [p(c[1], y1), p(c[2], y1), R1], 0, 1, 0, tile, tint, 1);
    face(w, [p(c[3], y1), p(c[0], y1), R0], 0, 1, 0, tile, tint, 1);
  } else {
    // gable ends in the wall material
    face(w, [p(c[1], y1), p(c[2], y1), R1], m1[0] - cx, 0, m1[1] - cz, wallTile, wallTint, 1);
    face(w, [p(c[3], y1), p(c[0], y1), R0], m3[0] - cx, 0, m3[1] - cz, wallTile, wallTint, 1);
  }
}

function addRoofLod0(w: Writer, roof: ResolvedRoof, outer: XZ[], holes: XZ[][], y1: number, style: FacadeStyle): void {
  const { tile, tint } = roof.spec;
  const trim = style.trimTile >= 0 ? style.trimTile : style.wallTile;
  switch (roof.kind) {
    case 'flat': case 'flat-tiled':
      addCap(w, outer, holes, y1, true, tile, tint, 1);
      return;
    case 'parapet': {
      const deck = y1 - PARAPET_H;
      const inner = roof.inset ?? outer;
      if (roof.inset) {
        // coping: flat band between the wall line and the inset ring
        for (let i = 0, n = outer.length; i < n; i++) {
          const j = (i + 1) % n;
          face(w, [[outer[i][0], y1, outer[i][1]], [outer[j][0], y1, outer[j][1]], [inner[j][0], y1, inner[j][1]], [inner[i][0], y1, inner[i][1]]], 0, 1, 0, trim, WHITE, 1);
        }
      }
      addRingWall(w, inner, deck, y1, false, trim, WHITE, 0.72, 1);
      for (const h of holes) addRingWall(w, h, deck, y1, true, trim, WHITE, 0.72, 1); // back of the courtyard wall, seen from the roof
      addCap(w, inner, holes, deck, true, tile, tint, 0.92);
      return;
    }
    case 'gabled': case 'hipped':
      addPitchedRect(w, roof, y1, style.wallTile, style.tint);
      return;
    case 'hip-skirt': {
      const inner = roof.inset as XZ[], top = y1 + roof.rise;
      for (let i = 0, n = outer.length; i < n; i++) {
        const j = (i + 1) % n;
        face(w, [[outer[i][0], y1, outer[i][1]], [outer[j][0], y1, outer[j][1]], [inner[j][0], top, inner[j][1]], [inner[i][0], top, inner[i][1]]], 0, 1, 0, tile, tint, 1);
      }
      for (const h of holes) addRingWall(w, h, y1, top, false, style.wallTile, style.tint, 1); // courtyard walls continue up to the deck
      addCap(w, inner, holes, top, true, tile, [tint[0] * 0.9, tint[1] * 0.9, tint[2] * 0.9], 1);
      return;
    }
  }
}

/**
 * Terrain height 0.8 m outside every entrance of every building (main thread, where the heightfield lives), for
 * ChunkBuildParams.entranceY. Buildings without usable entrances are omitted.
 */
export function entranceGroundHeights(buildings: readonly Building[], groundAt: (x: number, z: number) => number): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const b of buildings) {
    if (!b.entrances || !b.entrances.length) continue;
    const fp = prepareFootprint(b);
    if (!fp) continue;
    out[b.id] = b.entrances.map((e) => {
      if (!e || !Number.isFinite(e[0]) || !Number.isFinite(e[1])) return NaN;
      const f = entranceFrame(fp.outer, fp.holes, e);
      return groundAt(f.x + f.nx * 0.8, f.z + f.nz * 0.8);
    });
  }
  return out;
}

function addDoors(w: Writer, b: Building, outer: XZ[], holes: XZ[][], floorY: number, groundMin: number, entranceY: ArrayLike<number> | undefined): void {
  const prominent = !!(b.name || b.code);
  const FRAME: readonly [number, number, number] = [0.32, 0.3, 0.3], BLUE: readonly [number, number, number] = [0.035, 0.16, 0.4];
  const WOOD: readonly [number, number, number] = [0.2, 0.11, 0.06], CANOPY: readonly [number, number, number] = [2.6, 1.75, 0.22];
  const entrances = b.entrances ?? [];
  for (let k = 0; k < entrances.length; k++) {
    const e = entrances[k];
    if (!e || !Number.isFinite(e[0]) || !Number.isFinite(e[1])) continue;
    const f = entranceFrame(outer, holes, e);
    // at grade when the ground outside is clearly below the floor (a door through the plinth), else at floor level
    const gy = entranceY ? entranceY[k] : NaN;
    const baseY = Number.isFinite(gy) && gy < floorY - 0.3 ? Math.max(groundMin, gy) : floorY;
    // local +z = outward normal: (lx, lz) -> (lx * cos + lz * sin, -lx * sin + lz * cos) with sin = nx, cos = nz
    const cos = f.nz, sin = f.nx;
    const dw = prominent ? 2.4 : 1.1, dh = prominent ? 2.7 : 2.1;
    addBox(w, f.x, baseY, f.z, cos, sin, 0, (dh + 0.15) / 2, 0.03, dw + 0.3, dh + 0.15, 0.18, Tile.Metal, FRAME, 1);
    addBox(w, f.x, baseY, f.z, cos, sin, 0, (dh - 0.05) / 2, 0.1, dw, dh - 0.05, 0.12, Tile.White, prominent ? BLUE : WOOD, 1);
    if (prominent) addBox(w, f.x, baseY, f.z, cos, sin, 0, (dh - 0.05) / 2, 0.17, 0.07, dh - 0.05, 0.02, Tile.Metal, FRAME, 1); // meeting stile of the double door
    if (prominent) {
      addBox(w, f.x, baseY, f.z, cos, sin, 0, dh + 0.42, 0.75, dw + 1.2, 0.16, 1.5, Tile.Metal, CANOPY, 1);
      addBox(w, f.x, baseY, f.z, cos, sin, 0, 0.04, 0.9, dw + 0.8, 0.08, 1.7, Tile.ConcreteSmooth, WHITE, 0.9);
    }
  }
}

function tileColor(avg: ArrayLike<number>, tile: number, tint: readonly [number, number, number], k: number): [number, number, number] {
  const t = tile >= 0 && tile * 3 + 2 < avg.length ? tile : Tile.White;
  return [avg[t * 3] * tint[0] * k, avg[t * 3 + 1] * tint[1] * k, avg[t * 3 + 2] * tint[2] * k];
}

// ------------------------------------------------------------------------------------------------ per LOD
function buildLod0(w: Writer, b: Building, ground: Readonly<Record<string, BuildingGround>> | null | undefined, params: ChunkBuildParams): boolean {
  const fp = prepareFootprint(b);
  if (!fp) return false;
  const { outer, holes } = fp;
  const ext = buildingExtent(b, ground, params.seat);
  const style = facadeStyleFor(b);
  const roof = resolveRoof(b, outer, holes, fp.area);
  const segs: WallSegment[] = [];
  ringSegments(segs, outer, ext.y0, ext.y1, false);
  for (const h of holes) ringSegments(segs, h, ext.y0, ext.y1, true);
  appendFacade(w, b, segs, undefined, params.bakeAO !== false);
  addRoofLod0(w, roof, outer, holes, ext.y1, style);
  const base = style.trimTile >= 0 ? style.trimTile : Tile.ConcreteSmooth;
  if (ext.grounded) {
    if (ext.plinthHeight > 0) {
      const tint: readonly [number, number, number] = [0.82, 0.82, 0.82];
      addRingWall(w, outer, ext.y0 - ext.plinthHeight, ext.y0, true, base, tint, 0.7, 0.9);
      for (const h of holes) addRingWall(w, h, ext.y0 - ext.plinthHeight, ext.y0, false, base, tint, 0.7, 0.9);
    }
    if (params.doors !== false) addDoors(w, b, outer, holes, ext.baseY, ext.groundMin, params.entranceY ? params.entranceY[b.id] : undefined);
  } else {
    addCap(w, outer, holes, ext.y0, false, base, [0.6, 0.6, 0.6], 0.8);
  }
  return true;
}

function buildLod1(w: Writer, b: Building, ground: Readonly<Record<string, BuildingGround>> | null | undefined, params: ChunkBuildParams): boolean {
  const fp = prepareFootprint(b);
  if (!fp) return false;
  const outer = simplifyRing(fp.outer, 0.4);
  const holes = fp.holes.filter((h) => Math.abs(signedArea(h)) >= 30).map((h) => simplifyRing(h, 0.4));
  const ext = buildingExtent(b, ground, params.seat);
  const style = facadeStyleFor(b);
  // the roof is resolved on the EXACT footprint so that LOD 0 and LOD 1 agree on the roof type
  const roof = resolveRoof(b, fp.outer, fp.holes, fp.area);
  const segs: WallSegment[] = [];
  ringSegments(segs, outer, ext.y0, ext.y1, false);
  for (const h of holes) ringSegments(segs, h, ext.y0, ext.y1, true);
  appendFacade(w, b, segs, params.lod1Windows === false ? { windowStyle: WindowStyle.None } : undefined, false);
  if (roof.rect && (roof.kind === 'gabled' || roof.kind === 'hipped')) addPitchedRect(w, roof, ext.y1, style.wallTile, style.tint);
  else addCap(w, outer, holes, ext.y1, true, roof.spec.tile, roof.spec.tint, 1);
  const base = style.trimTile >= 0 ? style.trimTile : Tile.ConcreteSmooth;
  if (ext.grounded) {
    if (ext.plinthHeight > 0) {
      const tint: readonly [number, number, number] = [0.82, 0.82, 0.82];
      addRingWall(w, outer, ext.y0 - ext.plinthHeight, ext.y0, true, base, tint, 0.8);
      for (const h of holes) addRingWall(w, h, ext.y0 - ext.plinthHeight, ext.y0, false, base, tint, 0.8);
    }
  } else {
    addCap(w, outer, holes, ext.y0, false, base, [0.6, 0.6, 0.6], 0.8);
  }
  return true;
}

function buildLod2(w: Writer, b: Building, ground: Readonly<Record<string, BuildingGround>> | null | undefined, params: ChunkBuildParams): boolean {
  const fp = prepareFootprint(b);
  if (!fp || fp.area < 10) return false;
  let outer = simplifyRing(fp.outer, 2);
  if (outer.length > 12) outer = simplifyRing(fp.outer, 4);
  const holes = fp.holes.filter((h) => Math.abs(signedArea(h)) >= 200).map((h) => simplifyRing(h, 2));
  const ext = buildingExtent(b, ground, params.seat);
  const style = facadeStyleFor(b);
  const spec = roofSpecFor(b);
  const avg = params.tileAvg ?? DEFAULT_TILE_AVG;
  // windows darken a facade seen from afar; glass walls are dark already
  const windows = style.windowStyle !== WindowStyle.None && style.wallTile !== Tile.Glass;
  const wall = tileColor(avg, style.wallTile, style.tint, windows ? 0.8 : 1);
  if (windows) { wall[0] += 0.05; wall[1] += 0.065; wall[2] += 0.08; } // glass reflecting the sky lifts the shaded sides
  const roofC = tileColor(avg, spec.tile, spec.tint, 1);
  const bottom = ext.grounded ? ext.y0 - ext.plinthHeight : ext.y0;
  addRingWall(w, outer, bottom, ext.y1, true, 0, wall, 1);
  for (const h of holes) addRingWall(w, h, bottom, ext.y1, false, 0, wall, 1);
  addCap(w, outer, holes, ext.y1, true, 0, roofC, 1);
  return true;
}

/**
 * Geometry of the buildings of one chunk at one LOD.
 * `groundHeights` is TerrainFile.buildingGround (or the subset for these buildings); missing ids sit on y = 0.
 * A building that throws or is degenerate is listed in `skipped`; it never breaks the rest of the chunk.
 */
export function buildChunkGeometry(
  buildings: readonly Building[], groundHeights: Readonly<Record<string, BuildingGround>> | null | undefined, lod: BuildLod, params: ChunkBuildParams = {},
): ChunkGeometry {
  const w = new Writer(lod !== 2, 2048);
  const ranges = new Uint32Array(buildings.length * 2);
  const skipped: string[] = [];
  const build = lod === 0 ? buildLod0 : lod === 1 ? buildLod1 : buildLod2;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const n0 = w.n, i0 = w.ni;
    let ok = false;
    try { ok = !!b && Array.isArray(b.footprint) && build(w, b, groundHeights, params); } catch { ok = false; }
    if (ok) {
      // a non-finite vertex (broken height in the data) would poison the bounding sphere of the whole chunk
      for (let k = n0 * 3; k < w.n * 3; k++) if (!Number.isFinite(w.position[k])) { ok = false; break; }
    }
    if (!ok || w.ni === i0) { w.n = n0; w.ni = i0; skipped.push(b ? b.id : String(i)); continue; }
    ranges[i * 2] = i0; ranges[i * 2 + 1] = w.ni - i0;
  }
  const n = w.n;
  const bounds = new Float32Array(6);
  if (n) {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const p = w.position;
    for (let i = 0; i < n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    bounds.set([minX, minY, minZ, maxX, maxY, maxZ]);
  }
  const out: ChunkGeometry = {
    lod, vertexCount: n, triangleCount: w.ni / 3,
    index: w.index.slice(0, w.ni), position: w.position.slice(0, n * 3), normal: w.normal.slice(0, n * 3),
    bounds, ranges, skipped,
  };
  if (w.campus) {
    out.aUv = (w.aUv as Float32Array).slice(0, n * 4); out.aSurf = (w.aSurf as Float32Array).slice(0, n * 3); out.aTint = (w.aTint as Float32Array).slice(0, n * 3);
    out.aWinA = (w.aWinA as Float32Array).slice(0, n * 4); out.aWinB = (w.aWinB as Float32Array).slice(0, n * 4);
  } else out.color = (w.color as Float32Array).slice(0, n * 3);
  return out;
}

/** The ArrayBuffers of a ChunkGeometry (for postMessage transfer lists). */
export function chunkGeometryTransferables(g: ChunkGeometry): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const a of [g.index, g.position, g.normal, g.aUv, g.aSurf, g.aTint, g.aWinA, g.aWinB, g.color, g.bounds, g.ranges]) {
    if (a && a.buffer instanceof ArrayBuffer && !out.includes(a.buffer)) out.push(a.buffer);
  }
  return out;
}
