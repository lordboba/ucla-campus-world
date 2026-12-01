// Pure draping helpers: lay flat map features (roads, paths, lawns, plazas, water outlines) onto the terrain.
// Every output vertex sits exactly on the bilinear heightfield plus a small offset, and edges are kept short
// enough (maxSegLen / maxEdge) that the surface between vertices follows the ground too.
// No three.js scene imports (only three's dependency-free Earcut port), no DOM.
import { Earcut } from 'three/src/extras/Earcut.js';
import type { Heightfield } from '../../../shared/terrain.ts';

export type XZPoint = readonly [number, number];

export interface MeshData {
  positions: Float32Array;   // xyz, zone-local metres
  normals: Float32Array;     // terrain normals (so draped surfaces are lit like the ground under them)
  uvs: Float32Array;
  indices: Uint32Array;
}

export interface DrapePolylineOptions {
  /** Height above the ground in metres (default 0.06). Pair with polygonOffset on the material, see index.ts. */
  offset?: number;
  /** Metres of ribbon per V unit along its length (default: the ribbon width, i.e. square texels). */
  uvScale?: number;
  /** Largest miter elongation at corners (default 2). */
  miterLimit?: number;
  /**
   * Largest amount (metres, default 0.5) a vertex may be raised above ground + offset so the ribbon clears ground
   * that bulges up BETWEEN its vertices (bank tops, kerbs): without it steep rough ground pokes through in shards.
   * 0 = vertices exactly on ground + offset.
   */
  maxLift?: number;
}

/** A fresh empty mesh (never a shared instance: callers may hand the arrays to three.js or mutate them). */
function emptyMesh(): MeshData {
  return { positions: new Float32Array(0), normals: new Float32Array(0), uvs: new Float32Array(0), indices: new Uint32Array(0) };
}

/** Finest useful resolution relative to the grid: the bilinear ground has no detail below a fraction of a cell. */
const MIN_SEG_CELLS = 1 / 8;
/** Vertex budget of one drapePolyline call; longer / finer requests are coarsened to fit instead of allocated. */
const MAX_RIBBON_VERTICES = 2_000_000;

function positive(v: number | undefined, fallback: number): number {
  return v !== undefined && v > 0 && Number.isFinite(v) ? v : fallback;
}

function writeVertex(hf: Heightfield, x: number, z: number, offset: number, pos: Float32Array, nor: Float32Array, v: number): void {
  pos[v * 3] = x; pos[v * 3 + 1] = hf.heightAt(x, z) + offset; pos[v * 3 + 2] = z;
  // inline normal (avoids the tuple allocations of Heightfield.normalAt)
  const s = hf.cellSize / 2;
  const gx = (hf.heightAt(x + s, z) - hf.heightAt(x - s, z)) / (2 * s);
  const gz = (hf.heightAt(x, z + s) - hf.heightAt(x, z - s)) / (2 * s);
  const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
  nor[v * 3] = -gx * inv; nor[v * 3 + 1] = inv; nor[v * 3 + 2] = -gz * inv;
}

/**
 * Ribbon of `width` metres along a polyline, draped on the terrain. The centre line is resampled so no segment is
 * longer than `maxSegLen`, and the ribbon is split across its width whenever it is wider than `maxSegLen`, so it
 * follows the ground along AND across (roads on a cross slope neither float nor get buried). Vertices sit on the
 * ground + offset, plus up to `maxLift` where the ground bulges between them.
 * UV: u = 0 (left edge) .. 1 (right edge), v = distance along the line / uvScale.
 */
export function drapePolyline(
  points: ReadonlyArray<XZPoint>, width: number, hf: Heightfield, maxSegLen: number = hf.cellSize,
  opts: DrapePolylineOptions = {},
): MeshData {
  const offset = Number.isFinite(opts.offset) ? (opts.offset as number) : 0.06;
  const miterLimit = positive(opts.miterLimit, 2);
  if (!(width > 0) || !Number.isFinite(width)) return emptyMesh();
  // Segment length: non-positive / NaN => one cell; never finer than a fraction of a cell; coarsened until the
  // whole ribbon fits the vertex budget (a hostile 1000 km line must not allocate gigabytes).
  let seg = Math.max(positive(maxSegLen, hf.cellSize), hf.cellSize * MIN_SEG_CELLS);
  {
    let total = 0, px = NaN, pz = NaN, count = 0;
    for (let i = 0; i < points.length; i++) {
      const x = points[i][0], z = points[i][1];
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      if (count++ > 0) total += Math.hypot(x - px, z - pz);
      px = x; pz = z;
    }
    if (!Number.isFinite(total)) return emptyMesh();
    while ((total / seg + count) * (Math.ceil(width / seg) + 1) > MAX_RIBBON_VERTICES) seg *= 2;
  }
  // 1. resample the centre line (non-finite points are skipped)
  const cx: number[] = [], cz: number[] = [], cd: number[] = [];
  let dist = 0;
  for (let i = 0; i < points.length; i++) {
    const x = points[i][0], z = points[i][1];
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (cx.length === 0) { cx.push(x); cz.push(z); cd.push(0); continue; }
    const px = cx[cx.length - 1], pz = cz[cz.length - 1];
    const len = Math.hypot(x - px, z - pz);
    if (len < 1e-6) continue;
    const n = Math.ceil(len / seg);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      cx.push(px + (x - px) * t); cz.push(pz + (z - pz) * t); cd.push(dist + len * t);
    }
    dist += len;
  }
  const rows = cx.length;
  if (rows < 2) return emptyMesh();

  const across = Math.max(1, Math.ceil(width / seg));
  const cols = across + 1;
  const positions = new Float32Array(rows * cols * 3);
  const normals = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices = new Uint32Array((rows - 1) * across * 6);
  const vScale = 1 / positive(opts.uvScale, width);
  const half = width / 2;

  for (let i = 0; i < rows; i++) {
    // unit directions of the segments before and after this point
    let ax = 0, az = 0, bx = 0, bz = 0;
    if (i > 0) { ax = cx[i] - cx[i - 1]; az = cz[i] - cz[i - 1]; const l = Math.hypot(ax, az); ax /= l; az /= l; }
    if (i < rows - 1) { bx = cx[i + 1] - cx[i]; bz = cz[i + 1] - cz[i]; const l = Math.hypot(bx, bz); bx /= l; bz /= l; }
    if (i === 0) { ax = bx; az = bz; }
    if (i === rows - 1) { bx = ax; bz = az; }
    let tx = ax + bx, tz = az + bz;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-6) { tx = bx; tz = bz; } else { tx /= tl; tz /= tl; }   // hairpin: fall back to the outgoing direction
    // left-hand perpendicular of the tangent (heading north => west), scaled by the miter
    const cosHalf = tx * bx + tz * bz;
    const miter = Math.min(miterLimit, 1 / Math.max(cosHalf, 1e-3));
    const lx = tz * miter, lz = -tx * miter;
    for (let k = 0; k < cols; k++) {
      const s = half - (k / across) * width;        // +half (left) .. -half (right)
      const v = i * cols + k;
      writeVertex(hf, cx[i] + lx * s, cz[i] + lz * s, offset, positions, normals, v);
      uvs[v * 2] = k / across; uvs[v * 2 + 1] = cd[i] * vScale;
    }
  }
  let t = 0;
  for (let i = 0; i < rows - 1; i++) {
    for (let k = 0; k < across; k++) {
      const a = i * cols + k, b = a + 1, c = a + cols, d = c + 1;
      indices[t++] = a; indices[t++] = b; indices[t++] = c;
      indices[t++] = b; indices[t++] = d; indices[t++] = c;
    }
  }
  // Clear ground that rises between vertices: for every mesh edge, compare the ground under its midpoint with the
  // edge itself and raise both ends by the shortfall (capped). Computed from the unlifted heights, applied once.
  const maxLift = Number.isFinite(opts.maxLift) ? (opts.maxLift as number) : 0.5;
  if (maxLift > 0) {
    const lift = new Float32Array(rows * cols);
    const edge = (a: number, b: number): void => {
      const mx = (positions[a * 3] + positions[b * 3]) / 2, mz = (positions[a * 3 + 2] + positions[b * 3 + 2]) / 2;
      const need = hf.heightAt(mx, mz) + offset - (positions[a * 3 + 1] + positions[b * 3 + 1]) / 2;
      if (need > lift[a]) lift[a] = need;
      if (need > lift[b]) lift[b] = need;
    };
    for (let i = 0; i < rows; i++) {
      for (let k = 0; k < cols; k++) {
        const a = i * cols + k;
        if (k < across) edge(a, a + 1);
        if (i < rows - 1) { edge(a, a + cols); if (k < across) edge(a + 1, a + cols); }
      }
    }
    for (let v = 0; v < lift.length; v++) positions[v * 3 + 1] += lift[v] > maxLift ? maxLift : lift[v];
  }
  return { positions, normals, uvs, indices };
}

export interface DrapeRingOptions {
  holes?: ReadonlyArray<ReadonlyArray<XZPoint>>;
  /** Hard cap on triangle edge length, metres (default 4 * heightfield.cellSize). */
  maxEdge?: number;
  /**
   * Adaptive refinement: an edge longer than `minEdge` is also split when the ground under it (sampled every
   * cellSize / 2) leaves the straight edge by more than this many metres (default 0.08). Flat lawns and even
   * slopes stay coarse, banks and steps get dense. 0 disables it (uniform subdivision by maxEdge only).
   */
  tolerance?: number;
  /** Edges at or below this length are never split (default heightfield.cellSize). */
  minEdge?: number;
  /** Height above the ground in metres (default 0.04). */
  offset?: number;
  /** Metres per UV unit; uv = world (x, z) / uvScale (default 8). */
  uvScale?: number;
  /** Safety valve: stop subdividing once this many triangles exist (default 200000). */
  maxTriangles?: number;
}

/**
 * Triangulated area mesh draped on the terrain. The ring (and optional holes) is triangulated by ear clipping and
 * every edge that is longer than `maxEdge`, or under which the ground deviates from the straight edge by more than
 * `tolerance`, is then split at its midpoint, repeatedly. Splits are decided per EDGE and the
 * midpoints are shared, so neighbouring triangles always agree and the mesh has no T-junctions or cracks.
 * All triangles face up (+y).
 */
export function drapeRing(ring: ReadonlyArray<XZPoint>, hf: Heightfield, opts: DrapeRingOptions = {}): MeshData {
  const maxEdge = positive(opts.maxEdge, hf.cellSize * 4);
  const tolerance = Number.isFinite(opts.tolerance) ? (opts.tolerance as number) : 0.08;
  // never refine below a fraction of a cell, whatever minEdge says: the ground has no detail there
  const minEdge2 = Math.max(positive(opts.minEdge, hf.cellSize), hf.cellSize * MIN_SEG_CELLS) ** 2;
  const sampleStep = hf.cellSize / 2;
  const offset = Number.isFinite(opts.offset) ? (opts.offset as number) : 0.04;
  const uvInv = 1 / positive(opts.uvScale, 8);
  const maxTriangles = opts.maxTriangles !== undefined && opts.maxTriangles >= 0 ? opts.maxTriangles : 200000;

  const xs: number[] = [], zs: number[] = [];
  const flat: number[] = [], holeIdx: number[] = [];
  /** Append a ring's usable vertices (finite, no repeats, no explicit closing point); false when fewer than 3 remain. */
  const pushRing = (r: ReadonlyArray<XZPoint>): boolean => {
    const start = xs.length;
    for (let i = 0; i < r.length; i++) {
      const x = r[i][0], z = r[i][1];
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      const last = xs.length - 1;
      if (last >= start && xs[last] === x && zs[last] === z) continue;
      xs.push(x); zs.push(z);
    }
    if (xs.length - start > 1 && xs[start] === xs[xs.length - 1] && zs[start] === zs[zs.length - 1]) { xs.pop(); zs.pop(); }
    if (xs.length - start < 3) { xs.length = start; zs.length = start; return false; }
    for (let i = start; i < xs.length; i++) flat.push(xs[i], zs[i]);
    return true;
  };
  if (!pushRing(ring)) return emptyMesh();
  for (const h of opts.holes ?? []) {
    const at = xs.length;
    if (pushRing(h)) holeIdx.push(at);
  }
  let tris: number[] = Earcut.triangulate(flat, holeIdx, 2);
  if (tris.length < 3) return emptyMesh();

  // orient every triangle to face up and drop degenerate ones
  {
    const kept: number[] = [];
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i], b = tris[i + 1], c = tris[i + 2];
      const up = (zs[b] - zs[a]) * (xs[c] - xs[a]) - (xs[b] - xs[a]) * (zs[c] - zs[a]);
      if (Math.abs(up) < 1e-9) continue;
      if (up > 0) kept.push(a, b, c); else kept.push(a, c, b);
    }
    tris = kept;
  }

  // edge-midpoint subdivision until no edge is longer than maxEdge
  const maxEdge2 = maxEdge * maxEdge;
  const KEY = 4194304; // 2^22 vertices per key half: far beyond any ring we drape
  for (let pass = 0; pass < 16 && tris.length / 3 < maxTriangles; pass++) {
    const mids = new Map<number, number>();
    let splits = 0;
    const mid = (a: number, b: number): number => {
      const key = a < b ? a * KEY + b : b * KEY + a;
      let m = mids.get(key);
      if (m !== undefined) return m;
      const dx = xs[b] - xs[a], dz = zs[b] - zs[a];
      const len2 = dx * dx + dz * dz;
      if (len2 <= maxEdge2) {
        if (tolerance <= 0 || len2 <= minEdge2) { mids.set(key, -1); return -1; }
        // does the ground under the edge stay within `tolerance` of the straight line between its ends?
        const ya = hf.heightAt(xs[a], zs[a]), yb = hf.heightAt(xs[b], zs[b]);
        const n = Math.ceil(Math.sqrt(len2) / sampleStep);
        let bent = false;
        for (let k = 1; k < n; k++) {
          const t = k / n;
          if (Math.abs(hf.heightAt(xs[a] + dx * t, zs[a] + dz * t) - (ya + (yb - ya) * t)) > tolerance) { bent = true; break; }
        }
        if (!bent) { mids.set(key, -1); return -1; }
      }
      {
        m = xs.length;
        xs.push((xs[a] + xs[b]) / 2); zs.push((zs[a] + zs[b]) / 2);
        mids.set(key, m);
        splits++;
      }
      return m;
    };
    const next: number[] = [];
    for (let i = 0; i < tris.length; i += 3) {
      let a = tris[i], b = tris[i + 1], c = tris[i + 2];
      let mab = mid(a, b), mbc = mid(b, c), mca = mid(c, a);
      const count = (mab >= 0 ? 1 : 0) + (mbc >= 0 ? 1 : 0) + (mca >= 0 ? 1 : 0);
      if (count === 0) { next.push(a, b, c); continue; }
      if (count === 3) { next.push(a, mab, mca, mab, b, mbc, mca, mbc, c, mab, mbc, mca); continue; }
      if (count === 1) {
        // rotate so the split edge is ab
        if (mbc >= 0) { const t = a; a = b; b = c; c = t; mab = mbc; }
        else if (mca >= 0) { const t = c; c = b; b = a; a = t; mab = mca; }
        next.push(a, mab, c, mab, b, c);
        continue;
      }
      // two split edges: rotate so the UNSPLIT edge is ca
      if (mab < 0) { const t = a; a = b; b = c; c = t; mab = mbc; mbc = mca; }
      else if (mbc < 0) { const t = c; c = b; b = a; a = t; mbc = mab; mab = mca; }
      next.push(mab, b, mbc, a, mab, mbc, a, mbc, c);
    }
    tris = next;
    if (splits === 0) break;
  }

  const n = xs.length;
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  for (let v = 0; v < n; v++) {
    writeVertex(hf, xs[v], zs[v], offset, positions, normals, v);
    uvs[v * 2] = xs[v] * uvInv; uvs[v * 2 + 1] = zs[v] * uvInv;
  }
  return { positions, normals, uvs, indices: Uint32Array.from(tris) };
}

/** Concatenate meshes (e.g. every road of a zone, or of a chunk) into one draw call's worth of buffers. */
export function mergeMeshData(parts: ReadonlyArray<MeshData>): MeshData {
  let nv = 0, ni = 0;
  for (const p of parts) { nv += p.positions.length / 3; ni += p.indices.length; }
  const positions = new Float32Array(nv * 3), normals = new Float32Array(nv * 3), uvs = new Float32Array(nv * 2);
  const indices = new Uint32Array(ni);
  let v = 0, i = 0;
  for (const p of parts) {
    positions.set(p.positions, v * 3); normals.set(p.normals, v * 3); uvs.set(p.uvs, v * 2);
    for (let k = 0; k < p.indices.length; k++) indices[i++] = p.indices[k] + v;
    v += p.positions.length / 3;
  }
  return { positions, normals, uvs, indices };
}
