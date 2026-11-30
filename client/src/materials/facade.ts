// Per-vertex data for the campus building material. Pure (typed arrays; no three.js), so the building
// mesher (owned elsewhere) can adopt it directly and it is unit-testable.
//
// VERTEX FORMAT (attribute name, item size) understood by the `building` material of CampusMaterials:
//   position 3, normal 3
//   aUv    4  x: metres along the building perimeter (continuous round corners, increases to the viewer's right),
//             y: metres above the wall base, z: metres from the wall segment's left end, w: segment length
//   aSurf  3  x: wall tile id, y: baked AO (1 = unoccluded), z: trim tile id (-1 = no trim)
//   aTint  3  linear RGB multiplier for the tile albedo
//   aWinA  4  x: bay width m, y: floor height m, z: wall height m, w: seed (buildingSeed * 256 + wall index)
//   aWinB  4  x: window width / bay, y: window height / floor, z: sill height / floor, w: WindowStyle
// Non-wall geometry in the same mesh (roofs, slabs) uses style WindowStyle.World (-1): the shader then
// projects the tile from world position along the dominant normal axis and ignores aUv / aWinA.

import type { Building, XZ } from '../../../shared/types.ts';
import { WindowStyle, type WindowStyleId } from './interiorMath.ts';
import { hashU32 } from './noise.ts';
import { TILE_COUNT, Tile, type TileId } from './tiles.ts';

/** One vertical wall quad of an extruded footprint. (nx, nz) is the unit OUTWARD normal. */
export interface WallSegment {
  ax: number; az: number;
  bx: number; bz: number;
  /** World y of the wall base and top. */
  y0: number; y1: number;
  nx: number; nz: number;
}

/** Shoelace area of a ring in the x/z plane (same sign convention as core/math.ts ringSignedArea). */
export function ringArea(ring: readonly XZ[]): number {
  let a = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function pushRing(out: WallSegment[], ring: readonly XZ[], y0: number, y1: number, hole: boolean): void {
  // For a ring with positive shoelace area the outward normal of edge a->b is (dz, 0, -dx); holes flip it.
  const sign = (ringArea(ring) > 0 ? 1 : -1) * (hole ? -1 : 1);
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (!(len >= 0.05) || !Number.isFinite(len)) continue;   // degenerate edge or NaN / infinite coordinate
    out.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], y0, y1, nx: sign * dz / len, nz: -sign * dx / len });
  }
}

/**
 * Wall segments of an extruded building: the outer ring followed by each hole (courtyard walls face into
 * the courtyard). `baseY` is the ground height under the building (terrain); walls span
 * [baseY + minHeight, baseY + height].
 */
export function footprintWallSegments(b: Pick<Building, 'footprint' | 'holes' | 'height' | 'minHeight'>, baseY = 0): WallSegment[] {
  const out: WallSegment[] = [];
  const fin = (v: number | undefined): number => (v !== undefined && Number.isFinite(v) ? v : 0);
  const base = fin(baseY);
  const y0 = base + Math.max(0, fin(b.minHeight));
  const y1 = Math.max(base + fin(b.height), y0 + 0.5);   // never a zero-height or inverted wall
  if (b.footprint.length >= 3) pushRing(out, b.footprint, y0, y1, false);
  for (const h of b.holes ?? []) if (h.length >= 3) pushRing(out, h, y0, y1, true);
  return out;
}

/** The look of one building: which tiles, which windows. All fields are per-building constants. */
export interface FacadeStyle {
  wallTile: TileId;
  /** Base course, cornice, sills and window reveals; -1 for none. */
  trimTile: TileId | -1;
  roofTile: TileId;
  /** Linear RGB multiplier for the wall tile. */
  tint: [number, number, number];
  windowStyle: WindowStyleId;
  /** Window bay width, metres. */
  bay: number;
  /** Floor-to-floor height, metres. */
  floorH: number;
  /** Window width as a fraction of the bay, height and sill as fractions of the floor height. */
  winW: number; winH: number; sill: number;
  /** 0..255, drives every per-building random choice in the shader. */
  seed: number;
}

/** FNV-1a string hash (stable across sessions; used for building seeds). */
export function hashId(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** The 1929-era Lombard Romanesque brick halls around Dickson Court (matched by name, whatever colour the data gives). */
const ROMANESQUE = /royce hall|powell library|haines hall|kaplan hall|kerckhoff hall|moore hall|dodd hall|student activities center/i;
const WINDOWLESS = new Set(['roof', 'parking', 'garage', 'shed', 'grandstand', 'stadium', 'tent', 'greenhouse', 'carport', 'service', 'warehouse']);
const HOUSES = new Set(['house', 'residential', 'detached', 'apartments', 'hotel', 'church', 'chapel']);
const GLASSY = new Set(['office', 'commercial']);

function srgbChan(c: number): number { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function hexLinear(hex: string | undefined, out: [number, number, number]): boolean {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const n = parseInt(hex.slice(1), 16);
  out[0] = srgbChan(((n >> 16) & 255) / 255); out[1] = srgbChan(((n >> 8) & 255) / 255); out[2] = srgbChan((n & 255) / 255);
  return true;
}
/** Is this hex a warm brick / terracotta colour (red clearly above blue)? */
function isBrickColour(hex: string | undefined): boolean {
  const c: [number, number, number] = [0, 0, 0];
  if (!hexLinear(hex, c)) return false;
  return c[0] > c[2] * 1.9 && c[0] > c[1] * 1.25;
}

/**
 * Default material assignment from Building.kind / colour / name: brick halls with cream trim and
 * (for the Romanesque originals) arched windows, concrete with ribbon windows, stucco housing, glass offices.
 * Deterministic per building id. The mesher may override any field.
 */
export function facadeStyleFor(b: Pick<Building, 'id' | 'kind' | 'height' | 'levels'> & Partial<Pick<Building, 'name' | 'color' | 'minHeight'>>): FacadeStyle {
  const h = hashId(b.id);
  const seed = h & 255;
  const r1 = ((h >>> 8) & 255) / 255, r2 = ((h >>> 16) & 255) / 255;
  // missing / non-finite numbers in the data must not leak NaN into the vertex attributes
  const bh = Number.isFinite(b.height) ? b.height : 0, bmin = b.minHeight !== undefined && Number.isFinite(b.minHeight) ? b.minHeight : 0;
  const wallH = Math.max(0.5, bh - bmin);
  const levels = Number.isFinite(b.levels) && b.levels >= 1 ? b.levels : Math.max(1, Math.round(wallH / 3.6));
  const floorH = Math.min(5.2, Math.max(2.9, wallH / levels));
  const vary = 0.9 + r1 * 0.2;
  const s: FacadeStyle = {
    wallTile: Tile.Stucco, trimTile: -1, roofTile: Tile.Gravel, tint: [vary, vary, vary],
    windowStyle: WindowStyle.Punched, bay: 3.2, floorH, winW: 0.42, winH: 0.5, sill: 0.26, seed,
  };
  const name = b.name ?? '';
  const brick = isBrickColour(b.color);
  if (WINDOWLESS.has(b.kind) || wallH < 2.6) {
    s.wallTile = b.kind === 'roof' || b.kind === 'shed' ? Tile.Metal : Tile.ConcreteSmooth;
    s.windowStyle = WindowStyle.None;
    s.roofTile = b.kind === 'roof' ? Tile.Metal : Tile.ConcreteSmooth;
  } else if (ROMANESQUE.test(name)) {
    s.wallTile = Tile.BrickBlend; s.trimTile = Tile.Stone; s.roofTile = Tile.RoofTile;
    s.windowStyle = WindowStyle.Arched; s.bay = 3.4; s.winW = 0.36; s.winH = 0.6; s.sill = 0.2;
  } else if (brick || b.kind === 'dormitory') {
    s.wallTile = r2 < 0.6 ? Tile.BrickBlend : r2 < 0.85 ? Tile.BrickRed : Tile.BrickBuff;
    s.trimTile = Tile.Stone;
    s.roofTile = wallH < 26 && r1 < 0.6 ? Tile.RoofTile : Tile.Gravel;
    s.bay = 3.0 + r1 * 0.6;
  } else if (GLASSY.has(b.kind)) {
    s.wallTile = Tile.Glass; s.trimTile = Tile.Metal;
    s.windowStyle = WindowStyle.Curtain; s.bay = 3.0; s.winW = 0.95; s.winH = 0.74; s.sill = 0.06;
  } else if (HOUSES.has(b.kind)) {
    s.wallTile = Tile.Stucco;
    s.roofTile = r2 < 0.7 ? Tile.RoofTile : Tile.Gravel;
    s.bay = 3.4; s.winW = 0.38; s.winH = 0.42; s.sill = 0.3;
    const c: [number, number, number] = [1, 1, 1];
    if (hexLinear(b.color, c)) {
      // stucco takes half of the building colour's hue (normalised so the brightest channel stays 1)
      const m = Math.max(c[0], c[1], c[2], 1e-3);
      s.tint = [vary * (0.5 + 0.5 * c[0] / m), vary * (0.5 + 0.5 * c[1] / m), vary * (0.5 + 0.5 * c[2] / m)];
    }
  } else if (b.kind === 'hospital' || r2 < 0.55) {
    // large institutional concrete: ribbon windows
    s.wallTile = b.kind === 'hospital' ? Tile.ConcreteSmooth : Tile.ConcreteBoard;
    s.trimTile = Tile.ConcreteSmooth;
    s.windowStyle = WindowStyle.Ribbon; s.bay = 4.2; s.winW = 0.9; s.winH = 0.46; s.sill = 0.28;
  } else {
    s.wallTile = r2 < 0.8 ? Tile.Stucco : Tile.ConcreteSmooth;
    s.trimTile = Tile.ConcreteSmooth;
  }
  return s;
}

function clampNum(v: number, lo: number, hi: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}
/**
 * Clamp a (possibly caller-overridden) style to what the shader can digest: positive bay / floor height (the
 * shader divides by them), window fractions inside the cell, an integer seed 0..255 (the per-wall seed must stay
 * an exact float below 65536) and finite, non-negative tints. Unknown tile ids fall back to plain white.
 */
function sanitizeStyle(s: FacadeStyle): FacadeStyle {
  const tile = (t: number, fallback: number): number => (Number.isInteger(t) && t >= 0 && t < TILE_COUNT ? t : fallback);
  const sill = clampNum(s.sill, 0, 0.9, 0.26);
  const style = Number.isInteger(s.windowStyle) && s.windowStyle >= WindowStyle.None && s.windowStyle <= WindowStyle.Curtain ? s.windowStyle : WindowStyle.None;
  const t = s.tint ?? [1, 1, 1];
  return {
    wallTile: tile(s.wallTile, Tile.White) as TileId,
    trimTile: (s.trimTile === -1 ? -1 : tile(s.trimTile, -1)) as TileId | -1,
    roofTile: tile(s.roofTile, Tile.Gravel) as TileId,
    tint: [clampNum(t[0], 0, 4, 1), clampNum(t[1], 0, 4, 1), clampNum(t[2], 0, 4, 1)],
    windowStyle: style,
    bay: clampNum(s.bay, 0.5, 50, 3.2),
    floorH: clampNum(s.floorH, 1.5, 50, 3.6),
    winW: clampNum(s.winW, 0.05, 1, 0.42),
    winH: Math.min(clampNum(s.winH, 0.05, 1, 0.5), 1 - sill),
    sill,
    seed: Math.floor(clampNum(s.seed, 0, 255, 0)),
  };
}

/** Typed arrays for `count` vertices in the campus vertex format (see the header of this file). */
export interface CampusVertexBuffers {
  count: number;
  position: Float32Array;
  normal: Float32Array;
  aUv: Float32Array;
  aSurf: Float32Array;
  aTint: Float32Array;
  aWinA: Float32Array;
  aWinB: Float32Array;
}

export function createCampusVertexBuffers(count: number): CampusVertexBuffers {
  return {
    count,
    position: new Float32Array(count * 3), normal: new Float32Array(count * 3),
    aUv: new Float32Array(count * 4), aSurf: new Float32Array(count * 3), aTint: new Float32Array(count * 3),
    aWinA: new Float32Array(count * 4), aWinB: new Float32Array(count * 4),
  };
}

export interface FacadeAttributes extends CampusVertexBuffers {
  /** Two triangles per wall segment, counter-clockwise seen from outside; indices are relative to vertex 0. */
  index: Uint32Array;
}

/** What `facadeAttributes` needs to know about the building (a full shared `Building` satisfies it). */
export type FacadeBuildingInput = Pick<Building, 'id' | 'kind' | 'height' | 'levels'> & Partial<Pick<Building, 'name' | 'color' | 'minHeight'>>;

/**
 * Per-vertex data for the prism walls of one building: 4 vertices per wall segment in the order
 * [a-bottom, b-bottom, b-top, a-top], plus an index buffer.
 *
 * - `aUv.x` runs continuously around the perimeter in the order the segments are given, so brick courses
 *   and bond wrap around corners without a jump; `aUv.z/w` are per-segment so the window grid is centred on
 *   every wall and never crosses a corner.
 * - `style` overrides fields of `facadeStyleFor(building)`.
 * - `aSurf.y` (baked AO) is 1; multiply in the result of `bakeGroundAO` if wanted.
 */
export function facadeAttributes(building: FacadeBuildingInput, wallSegments: readonly WallSegment[], style?: Partial<FacadeStyle>): FacadeAttributes {
  const st = sanitizeStyle({ ...facadeStyleFor(building), ...style });
  const n = wallSegments.length;
  const out = createCampusVertexBuffers(n * 4) as FacadeAttributes;
  out.index = new Uint32Array(n * 6);
  let run = 0; // distance walked along the perimeter
  for (let i = 0; i < n; i++) {
    const w = wallSegments[i];
    const dx = w.bx - w.ax, dz = w.bz - w.az;
    const len = Math.hypot(dx, dz);
    // T = up x N = (nz, 0, -nx): u must increase along T. dir = +1 when a->b runs along T.
    const dir = dx * w.nz - dz * w.nx >= 0 ? 1 : -1;
    const ua = dir * run, ub = dir * (run + len);
    const sa = dir > 0 ? 0 : len, sb = dir > 0 ? len : 0;
    const wallH = Number.isFinite(w.y1 - w.y0) ? Math.max(0, w.y1 - w.y0) : 0;
    const seed = st.seed * 256 + (hashU32(i, st.seed, 7, 0) & 255);
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      const atB = k === 1 || k === 2, top = k >= 2;
      out.position[v * 3] = atB ? w.bx : w.ax;
      out.position[v * 3 + 1] = top ? w.y1 : w.y0;
      out.position[v * 3 + 2] = atB ? w.bz : w.az;
      out.normal[v * 3] = w.nx; out.normal[v * 3 + 1] = 0; out.normal[v * 3 + 2] = w.nz;
      out.aUv[v * 4] = atB ? ub : ua;
      out.aUv[v * 4 + 1] = top ? wallH : 0;
      out.aUv[v * 4 + 2] = atB ? sb : sa;
      out.aUv[v * 4 + 3] = len;
      out.aSurf[v * 3] = st.wallTile; out.aSurf[v * 3 + 1] = 1; out.aSurf[v * 3 + 2] = st.trimTile;
      out.aTint[v * 3] = st.tint[0]; out.aTint[v * 3 + 1] = st.tint[1]; out.aTint[v * 3 + 2] = st.tint[2];
      out.aWinA[v * 4] = st.bay; out.aWinA[v * 4 + 1] = st.floorH; out.aWinA[v * 4 + 2] = wallH; out.aWinA[v * 4 + 3] = seed;
      out.aWinB[v * 4] = st.winW; out.aWinB[v * 4 + 1] = st.winH; out.aWinB[v * 4 + 2] = st.sill; out.aWinB[v * 4 + 3] = st.windowStyle;
    }
    // (b-a) x up = (-dz, 0, dx); if that is the outward normal, (a0, b0, b1) is already counter-clockwise.
    const ccw = -dz * w.nx + dx * w.nz > 0;
    const o = i * 6, v0 = i * 4;
    if (ccw) { out.index.set([v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3], o); }
    else { out.index.set([v0, v0 + 2, v0 + 1, v0, v0 + 3, v0 + 2], o); }
    run += len;
  }
  return out;
}

/**
 * Fill the material attributes of `count` vertices starting at `start` for NON-facade geometry (roofs, slabs,
 * ground, props): world-projected tile `tile` with a tint. Leaves position / normal untouched.
 */
export function fillSurfaceAttributes(buf: CampusVertexBuffers, start: number, count: number, tile: number, tint: readonly [number, number, number] = [1, 1, 1], ao = 1): void {
  for (let v = start; v < start + count; v++) {
    buf.aSurf[v * 3] = tile; buf.aSurf[v * 3 + 1] = ao; buf.aSurf[v * 3 + 2] = -1;
    buf.aTint[v * 3] = tint[0]; buf.aTint[v * 3 + 1] = tint[1]; buf.aTint[v * 3 + 2] = tint[2];
    buf.aUv[v * 4] = 0; buf.aUv[v * 4 + 1] = 0; buf.aUv[v * 4 + 2] = 0; buf.aUv[v * 4 + 3] = 0;
    buf.aWinA[v * 4] = 1; buf.aWinA[v * 4 + 1] = 1; buf.aWinA[v * 4 + 2] = 0; buf.aWinA[v * 4 + 3] = 0;
    buf.aWinB[v * 4] = 0; buf.aWinB[v * 4 + 1] = 0; buf.aWinB[v * 4 + 2] = 0; buf.aWinB[v * 4 + 3] = WindowStyle.World;
  }
}
