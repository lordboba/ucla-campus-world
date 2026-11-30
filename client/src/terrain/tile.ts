// Pure terrain tile geometry: typed arrays in, typed arrays out. No three.js / DOM imports, so this file runs
// unchanged on the main thread, in a Worker (tileWorker.ts) and in node tests.
//
// A tile covers `nodesX x nodesZ` full-resolution heightfield nodes. A LOD is a stride (`step`) through those
// nodes; the last row/column is always kept, so every LOD of a tile spans exactly the same rectangle and partial
// tiles at the grid border need no special casing. Neighbouring tiles share their border nodes, so at equal LOD
// the shared edge vertices (position AND normal: normals always come from the full-resolution heights, via a
// one-node apron around the tile) are bit-identical. Where two neighbours use different LODs the coarser edge
// only interpolates the finer one; the resulting hairline gaps are hidden by a vertical skirt hanging from the
// tile perimeter. Its depth is derived per edge from the actual interpolation error of every LOD in use.
import type { Heightfield } from '../../../shared/terrain.ts';

export type TileColorMode = 'none' | 'natural' | 'slope' | 'height' | 'lod';

export interface TileParams {
  /** Full-resolution nodes covered by the tile (cells + 1 in each direction), each >= 2. */
  nodesX: number;
  nodesZ: number;
  /** Metres between full-resolution nodes. */
  cellSize: number;
  /** Zone-local position of the tile's north-west node. Output positions are zone-local (world) metres. */
  originX: number;
  originZ: number;
  /** LOD stride through the full-resolution nodes (1 = full detail, 2 = every other node, ...). */
  step: number;
  /** Every stride any tile may use; drives the skirt depth. Default [step]. */
  lodSteps?: readonly number[];
  /** Hang a skirt from the perimeter (default true). */
  skirt?: boolean;
  /** Extra skirt depth in metres on top of the measured LOD error (default 0.1). */
  skirtMargin?: number;
  /** Metres per UV unit; uv = world (x, z) / uvScale so textures tile seamlessly across tiles (default 8). */
  uvScale?: number;
  /** Vertex colours (default 'natural': a white-ish multiplier, darker/warmer on steep and concave ground). */
  colorMode?: TileColorMode;
  /** Height range for colorMode 'height' (default: the tile's own range). */
  colorMinY?: number;
  colorMaxY?: number;
  /** LOD index for colorMode 'lod'. */
  lodIndex?: number;
}

export interface TileGeometryData {
  positions: Float32Array;   // xyz, zone-local metres
  normals: Float32Array;     // unit, from the full-resolution heights
  uvs: Float32Array;
  colors: Float32Array | null; // rgb 0..1, null for colorMode 'none'
  indices: Uint16Array | Uint32Array;
  /** Vertices / indices of the terrain surface proper; the skirt follows them in the arrays. */
  surfaceVertexCount: number;
  surfaceIndexCount: number;
  /** Surface vertex grid dimensions at this LOD. */
  vertsX: number;
  vertsZ: number;
  /** Height range of the surface, and the lowest skirt vertex (for bounding volumes). */
  minY: number;
  maxY: number;
  bottomY: number;
  /** Skirt depth in metres per edge: north, east, south, west. */
  skirtDepth: [number, number, number, number];
}

/** A usable stride from anything: floor, at least 1; NaN => 1 (full detail); +Infinity => one cell per tile. */
function cleanStride(step: number): number {
  if (!(step >= 1)) return 1;
  return step > 1e9 ? 1e9 : Math.floor(step);
}

/** Node indices a LOD keeps along one axis: 0, step, 2*step, ... and always the last node. */
export function lodIndices(nodes: number, step: number): number[] {
  const out: number[] = [];
  const s = cleanStride(step);
  for (let i = 0; i < nodes - 1; i += s) out.push(i);
  out.push(nodes - 1);
  return out;
}

/** Number of surface vertices along one axis at a stride. */
export function lodVertexCount(nodes: number, step: number): number {
  const s = cleanStride(step);
  return Math.ceil((nodes - 1) / s) + 1;
}

/** Largest |full-resolution height - LOD interpolation| along a run of edge heights. */
export function edgeLodError(edge: ArrayLike<number>, step: number): number {
  const n = edge.length;
  const s = cleanStride(step);
  let err = 0;
  for (let i0 = 0; i0 < n - 1; i0 += s) {
    const i1 = Math.min(i0 + s, n - 1);
    const h0 = edge[i0], h1 = edge[i1];
    for (let i = i0 + 1; i < i1; i++) {
      const e = Math.abs(edge[i] - (h0 + (h1 - h0) * ((i - i0) / (i1 - i0))));
      if (e > err) err = e;
    }
  }
  return err;
}

/**
 * Skirt depth that hides any gap along an edge between two tiles drawn at any two strides of `lodSteps`:
 * the two surfaces differ by at most err(a) + err(b), so the two largest errors plus a margin are enough.
 */
export function skirtDepthForEdge(edge: ArrayLike<number>, lodSteps: readonly number[], margin = 0.1): number {
  let e1 = 0, e2 = 0;
  for (const s of lodSteps) {
    const e = edgeLodError(edge, s);
    if (e > e1) { e2 = e1; e1 = e; } else if (e > e2) e2 = e;
  }
  return e1 + e2 + margin;
}

function slopeColor(slope: number, out: Float32Array, o: number): void {
  // green (flat) -> yellow -> red (>= 45 degrees)
  const t = slope >= 1 ? 1 : slope;
  out[o] = t < 0.5 ? 0.25 + 1.5 * t : 1;
  out[o + 1] = t < 0.5 ? 0.75 : 0.75 - 1.3 * (t - 0.5);
  out[o + 2] = 0.2;
}

function heightColor(t: number, out: Float32Array, o: number): void {
  // hypsometric ramp: deep green -> light green -> tan -> pale
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  if (u < 0.4) { const k = u / 0.4; out[o] = 0.22 + 0.33 * k; out[o + 1] = 0.45 + 0.22 * k; out[o + 2] = 0.25 + 0.05 * k; }
  else if (u < 0.75) { const k = (u - 0.4) / 0.35; out[o] = 0.55 + 0.27 * k; out[o + 1] = 0.67 - 0.02 * k; out[o + 2] = 0.3 + 0.12 * k; }
  else { const k = (u - 0.75) / 0.25; out[o] = 0.82 + 0.12 * k; out[o + 1] = 0.65 + 0.25 * k; out[o + 2] = 0.42 + 0.44 * k; }
}

const LOD_COLORS = [[0.3, 0.8, 0.35], [0.95, 0.8, 0.25], [0.9, 0.4, 0.3], [0.5, 0.45, 0.9], [0.4, 0.8, 0.9]];

/**
 * Build one terrain tile.
 * @param heights (nodesX + 2) * (nodesZ + 2) game-space heights, row-major (north -> south, west -> east), i.e. the
 *   tile's nodes plus a one-node apron on every side (clamped at the grid border): node (c, r) of the tile is at
 *   index (r + 1) * (nodesX + 2) + (c + 1). Use extractTileHeights() to cut it out of a Heightfield.
 */
export function buildTerrainTile(heights: Float32Array, params: TileParams): TileGeometryData {
  const { nodesX, nodesZ, cellSize, originX, originZ } = params;
  if (nodesX < 2 || nodesZ < 2) throw new Error('terrain tile: needs at least 2x2 nodes');
  const stride = nodesX + 2;
  if (heights.length !== stride * (nodesZ + 2)) {
    throw new Error(`terrain tile: expected ${stride * (nodesZ + 2)} heights (with apron), got ${heights.length}`);
  }
  const step = cleanStride(params.step);
  const lodSteps = params.lodSteps && params.lodSteps.length ? params.lodSteps : [step];
  const withSkirt = params.skirt !== false;
  const margin = params.skirtMargin !== undefined && params.skirtMargin >= 0 && Number.isFinite(params.skirtMargin) ? params.skirtMargin : 0.1;
  const uvInv = 1 / (params.uvScale !== undefined && params.uvScale > 0 && Number.isFinite(params.uvScale) ? params.uvScale : 8);
  const colorMode = params.colorMode ?? 'natural';

  const xi = lodIndices(nodesX, step), zi = lodIndices(nodesZ, step);
  const vx = xi.length, vz = zi.length;
  const surfaceVerts = vx * vz;
  const perimeter = 2 * (vx + vz);              // corners duplicated per edge: each edge has its own depth
  const vertCount = surfaceVerts + (withSkirt ? perimeter * 2 : 0);
  const surfaceIndexCount = (vx - 1) * (vz - 1) * 6;
  const skirtIndexCount = withSkirt ? ((vx - 1) * 2 + (vz - 1) * 2) * 6 : 0;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = colorMode === 'none' ? null : new Float32Array(vertCount * 3);
  const indices = vertCount > 65535 ? new Uint32Array(surfaceIndexCount + skirtIndexCount)
    : new Uint16Array(surfaceIndexCount + skirtIndexCount);

  let minY = Infinity, maxY = -Infinity;
  if (colorMode === 'height' && (params.colorMinY === undefined || params.colorMaxY === undefined)) {
    for (let r = 0; r < nodesZ; r++) for (let c = 0; c < nodesX; c++) {
      const h = heights[(r + 1) * stride + c + 1];
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
    }
  }
  const cMin = params.colorMinY ?? minY, cMax = params.colorMaxY ?? maxY;
  const cInv = cMax > cMin ? 1 / (cMax - cMin) : 0;
  minY = Infinity; maxY = -Infinity;
  const lodCol = LOD_COLORS[(params.lodIndex ?? 0) % LOD_COLORS.length];
  const inv2 = 1 / (2 * cellSize);

  // ---- surface ----
  let v = 0;
  for (let j = 0; j < vz; j++) {
    const r = zi[j];
    for (let i = 0; i < vx; i++, v++) {
      const c = xi[i];
      const k = (r + 1) * stride + c + 1;
      const h = heights[k];
      const x = originX + c * cellSize, z = originZ + r * cellSize;
      positions[v * 3] = x; positions[v * 3 + 1] = h; positions[v * 3 + 2] = z;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      const gx = (heights[k + 1] - heights[k - 1]) * inv2;
      const gz = (heights[k + stride] - heights[k - stride]) * inv2;
      const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      normals[v * 3] = -gx * inv; normals[v * 3 + 1] = inv; normals[v * 3 + 2] = -gz * inv;
      uvs[v * 2] = x * uvInv; uvs[v * 2 + 1] = z * uvInv;
      if (colors) {
        const slope = Math.sqrt(gx * gx + gz * gz);
        if (colorMode === 'slope') slopeColor(slope, colors, v * 3);
        else if (colorMode === 'height') {
          // hypsometric tint, darkened on slopes so banks and steps read even where the tint barely changes
          heightColor((h - cMin) * cInv, colors, v * 3);
          const k = 1 - 0.45 * (slope > 0.6 ? 1 : slope / 0.6);
          colors[v * 3] *= k; colors[v * 3 + 1] *= k; colors[v * 3 + 2] *= k;
        }
        else if (colorMode === 'lod') { colors[v * 3] = lodCol[0]; colors[v * 3 + 1] = lodCol[1]; colors[v * 3 + 2] = lodCol[2]; }
        else {
          // 'natural': multiplier for the integrator's ground texture. Steeper => drier/darker; hollows (positive
          // Laplacian) slightly darker, crests slightly lighter: cheap baked ambient occlusion.
          const lap = (heights[k + 1] + heights[k - 1] + heights[k + stride] + heights[k - stride] - 4 * h) / cellSize;
          const ao = 1 - Math.max(-0.08, Math.min(0.22, lap * 0.35));
          const s = slope > 0.7 ? 1 : slope / 0.7;
          colors[v * 3] = ao * (1 - 0.14 * s);
          colors[v * 3 + 1] = ao * (1 - 0.24 * s);
          colors[v * 3 + 2] = ao * (1 - 0.36 * s);
        }
      }
    }
  }
  let t = 0;
  for (let j = 0; j < vz - 1; j++) {
    for (let i = 0; i < vx - 1; i++) {
      const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
      indices[t++] = a; indices[t++] = c; indices[t++] = b;   // counter-clockwise seen from above (+y)
      indices[t++] = b; indices[t++] = c; indices[t++] = d;
    }
  }

  // ---- skirt ----
  const skirtDepth: [number, number, number, number] = [0, 0, 0, 0];
  let bottomY = minY;
  if (withSkirt) {
    const edgeN = new Float32Array(nodesX), edgeS = new Float32Array(nodesX);
    const edgeW = new Float32Array(nodesZ), edgeE = new Float32Array(nodesZ);
    for (let c = 0; c < nodesX; c++) { edgeN[c] = heights[stride + c + 1]; edgeS[c] = heights[nodesZ * stride + c + 1]; }
    for (let r = 0; r < nodesZ; r++) { edgeW[r] = heights[(r + 1) * stride + 1]; edgeE[r] = heights[(r + 1) * stride + nodesX]; }
    skirtDepth[0] = skirtDepthForEdge(edgeN, lodSteps, margin);
    skirtDepth[1] = skirtDepthForEdge(edgeE, lodSteps, margin);
    skirtDepth[2] = skirtDepthForEdge(edgeS, lodSteps, margin);
    skirtDepth[3] = skirtDepthForEdge(edgeW, lodSteps, margin);

    // Walk the perimeter clockwise on the map (N edge eastwards, E southwards, S westwards, W northwards) so that
    // (top0, top1, bottom0) winds counter-clockwise seen from OUTSIDE the tile.
    for (let e = 0; e < 4; e++) {
      const n = e % 2 === 0 ? vx : vz;
      const depth = skirtDepth[e];
      const first = v;
      for (let s = 0; s < n; s++) {
        const src = e === 0 ? s : e === 1 ? s * vx + (vx - 1) : e === 2 ? (vz - 1) * vx + (vx - 1 - s) : (vz - 1 - s) * vx;
        for (let k = 0; k < 2; k++, v++) {
          positions[v * 3] = positions[src * 3];
          positions[v * 3 + 1] = positions[src * 3 + 1] - (k === 1 ? depth : 0);
          positions[v * 3 + 2] = positions[src * 3 + 2];
          normals[v * 3] = normals[src * 3]; normals[v * 3 + 1] = normals[src * 3 + 1]; normals[v * 3 + 2] = normals[src * 3 + 2];
          uvs[v * 2] = uvs[src * 2]; uvs[v * 2 + 1] = uvs[src * 2 + 1];
          if (colors) { colors[v * 3] = colors[src * 3]; colors[v * 3 + 1] = colors[src * 3 + 1]; colors[v * 3 + 2] = colors[src * 3 + 2]; }
        }
        const by = positions[(v - 1) * 3 + 1];
        if (by < bottomY) bottomY = by;
        if (s > 0) {
          const t1 = first + s * 2, b1 = t1 + 1, t0 = t1 - 2, b0 = t0 + 1;
          indices[t++] = t0; indices[t++] = t1; indices[t++] = b0;
          indices[t++] = t1; indices[t++] = b1; indices[t++] = b0;
        }
      }
    }
  }

  return {
    positions, normals, uvs, colors, indices,
    surfaceVertexCount: surfaceVerts, surfaceIndexCount,
    vertsX: vx, vertsZ: vz, minY, maxY, bottomY, skirtDepth,
  };
}

// ---------------- tile layout ----------------

export interface TileRect {
  index: number;
  ix: number; iz: number;           // tile column / row
  col0: number; row0: number;       // heightfield node of the tile's north-west corner
  nodesX: number; nodesZ: number;   // full-resolution nodes covered (cells + 1)
  minX: number; maxX: number; minZ: number; maxZ: number; // zone-local metres
}

/** Split a heightfield grid into tiles of `tileCells` cells (the last row/column of tiles may be narrower). */
export function tileLayout(
  grid: { cols: number; rows: number; cellSize: number; minX: number; minZ: number },
  tileCells: number,
): { tilesX: number; tilesZ: number; tiles: TileRect[] } {
  const tc = cleanStride(tileCells);
  const tilesX = Math.max(1, Math.ceil((grid.cols - 1) / tc));
  const tilesZ = Math.max(1, Math.ceil((grid.rows - 1) / tc));
  const tiles: TileRect[] = [];
  for (let iz = 0; iz < tilesZ; iz++) {
    for (let ix = 0; ix < tilesX; ix++) {
      const col0 = ix * tc, row0 = iz * tc;
      const nodesX = Math.min(tc, grid.cols - 1 - col0) + 1;
      const nodesZ = Math.min(tc, grid.rows - 1 - row0) + 1;
      const minX = grid.minX + col0 * grid.cellSize, minZ = grid.minZ + row0 * grid.cellSize;
      tiles.push({
        index: tiles.length, ix, iz, col0, row0, nodesX, nodesZ,
        minX, minZ, maxX: minX + (nodesX - 1) * grid.cellSize, maxZ: minZ + (nodesZ - 1) * grid.cellSize,
      });
    }
  }
  return { tilesX, tilesZ, tiles };
}

/** Cut a tile's heights (plus the one-node apron buildTerrainTile needs) out of a heightfield. */
export function extractTileHeights(hf: Heightfield, tile: { col0: number; row0: number; nodesX: number; nodesZ: number }): Float32Array {
  const stride = tile.nodesX + 2;
  const out = new Float32Array(stride * (tile.nodesZ + 2));
  let k = 0;
  for (let r = -1; r <= tile.nodesZ; r++) {
    for (let c = -1; c <= tile.nodesX; c++) out[k++] = hf.nodeHeight(tile.col0 + c, tile.row0 + r);
  }
  return out;
}

/** Parameters for buildTerrainTile for one tile of a heightfield at a given stride. */
export function tileParams(
  hf: Heightfield, tile: TileRect, step: number,
  extra: Partial<Omit<TileParams, 'nodesX' | 'nodesZ' | 'cellSize' | 'originX' | 'originZ' | 'step'>> = {},
): TileParams {
  return { nodesX: tile.nodesX, nodesZ: tile.nodesZ, cellSize: hf.cellSize, originX: tile.minX, originZ: tile.minZ, step, ...extra };
}

// ---------------- LOD selection ----------------

/** Horizontal distance from a point to a tile rectangle (0 inside), combined with the height above `tileY`. */
export function distanceToTile(tile: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, y: number, z: number, tileY = 0): number {
  const dx = x < tile.minX ? tile.minX - x : x > tile.maxX ? x - tile.maxX : 0;
  const dz = z < tile.minZ ? tile.minZ - z : z > tile.maxZ ? z - tile.maxZ : 0;
  const dy = y - tileY;
  return Math.sqrt(dx * dx + dz * dz + dy * dy);
}

/**
 * LOD index for a distance. `lodDistances[i]` is where LOD i hands over to LOD i + 1 (ascending, one entry fewer
 * than there are LODs). `current` + `hysteresis` (fraction, default 0.12) keep a tile from flickering between two
 * levels when the camera hovers around a threshold; pass current = -1 for a fresh decision.
 */
export function selectLod(distance: number, lodDistances: readonly number[], current = -1, hysteresis = 0.12): number {
  if (distance !== distance) return current >= 0 && current <= lodDistances.length ? Math.floor(current) : lodDistances.length;   // NaN camera: keep what is shown
  let lod = 0;
  while (lod < lodDistances.length && distance > lodDistances[lod]) lod++;
  if (!(current >= 0) || lod === current) return lod;           // also catches NaN
  if (current > lodDistances.length) current = lodDistances.length;
  if (lod > current) {
    // moving away: only leave `current` once clearly past its outer threshold
    let l = current;
    while (l < lodDistances.length && distance > lodDistances[l] * (1 + hysteresis)) l++;
    return l;
  }
  // approaching: only refine once clearly inside the inner threshold
  let l = current;
  while (l > 0 && distance < lodDistances[l - 1] * (1 - hysteresis)) l--;
  return l;
}
