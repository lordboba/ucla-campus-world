// Loading the published terrain (world/terrain-<zone>.json + .bin) with a flat fallback, and ground queries.
// No three.js imports; `fetch` is injectable so the loader is unit-testable in node.
import type { BuildingGround, TerrainFile, TerrainMeta, ZoneId } from '../../../shared/types.ts';
import { Heightfield, decodeTerrain } from '../../../shared/terrain.ts';

export interface TerrainData {
  zone: ZoneId;
  heightfield: Heightfield;
  meta: TerrainMeta;
  /** Per Building.id: lowest / highest ground under the footprint (empty for the flat fallback). */
  buildingGround: Record<string, BuildingGround>;
  /** True when the real files could not be loaded and a flat y = 0 heightfield is used instead. */
  flat: boolean;
  /** Why the fallback was used (only when flat). */
  reason?: string;
  /** Ground height (game y, metres) at zone-local (x, z); clamped to the edge value outside the grid. */
  groundAt(x: number, z: number): number;
}

export interface FlatBounds { minX: number; maxX: number; minZ: number; maxZ: number; }

type FetchLike = (url: string, init?: { cache?: RequestCache }) => Promise<{
  ok: boolean; status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface LoadTerrainOptions {
  /** Extent of the flat fallback (default ±2000 m; pass Zone.bounds). */
  flatBounds?: FlatBounds;
  /** Replacement for the global fetch (tests, service workers). */
  fetch?: FetchLike;
  /** Log a console warning when falling back (default true). */
  warn?: boolean;
}

/** Bind a heightfield's sampler: the `groundAt(x, z)` the player, collision, grapple and minimap code can share. */
export function makeGroundAt(hf: Heightfield): (x: number, z: number) => number {
  return (x, z) => hf.heightAt(x, z);
}

/** A level y = 0 terrain: 2 x 2 nodes spanning `bounds`. Same shape as loaded data, so callers need no branches. */
export function flatTerrain(zone: ZoneId, bounds: FlatBounds = { minX: -2000, maxX: 2000, minZ: -2000, maxZ: 2000 }, reason?: string): TerrainData {
  // tolerate inverted / non-finite bounds: the fallback must never produce NaN geometry
  const fin = (v: number, d: number): number => (Number.isFinite(v) ? v : d);
  const x0 = fin(bounds.minX, -2000), x1 = fin(bounds.maxX, 2000), z0 = fin(bounds.minZ, -2000), z1 = fin(bounds.maxZ, 2000);
  const minX = Math.min(x0, x1), minZ = Math.min(z0, z1);
  const size = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0), 1);
  const meta: TerrainMeta = {
    zone, originX: minX, originZ: minZ, cellSize: size, cols: 2, rows: 2,
    minY: 0, maxY: 0, scale: 0.01, encoding: 'u16le', file: '', baseElevation: 0,
    verticalDatum: 'none', source: 'flat fallback', attribution: '',
  };
  const heightfield = new Heightfield(meta, new Uint16Array(4));
  return { zone, heightfield, meta, buildingGround: {}, flat: true, reason, groundAt: makeGroundAt(heightfield) };
}

/** Largest grid accepted from a file (nodes): far above any real zone, far below what would exhaust memory. */
const MAX_NODES = 1 << 26;

function validMeta(m: TerrainMeta | null | undefined): m is TerrainMeta {
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  return !!m && typeof m === 'object' && num(m.originX) && num(m.originZ) && num(m.cellSize) && m.cellSize > 0
    && Number.isInteger(m.cols) && Number.isInteger(m.rows) && m.cols >= 2 && m.rows >= 2 && m.cols * m.rows <= MAX_NODES
    && num(m.minY) && num(m.scale) && m.scale > 0 && m.encoding === 'u16le' && typeof m.file === 'string' && m.file.length > 0;
}

/** Wrap an already parsed terrain file + its binary (e.g. read from disk in tools/tests). Throws on bad data. */
export function terrainFromFile(file: TerrainFile, bin: ArrayBuffer | ArrayBufferView): TerrainData {
  if (!file || !validMeta(file.meta)) throw new Error('terrain: invalid meta');
  const heightfield = decodeTerrain(file.meta, bin);
  return {
    zone: file.meta.zone, heightfield, meta: file.meta, buildingGround: file.buildingGround ?? {},
    flat: false, groundAt: makeGroundAt(heightfield),
  };
}

function joinUrl(baseUrl: string, path: string): string {
  if (!baseUrl) return path;
  return baseUrl.endsWith('/') ? baseUrl + path : `${baseUrl}/${path}`;
}

/**
 * Load a zone's terrain. `baseUrl` is the client root the data files are published under (the page-relative ''
 * or './' used by world/loader.ts, or import.meta.env.BASE_URL): the meta is fetched from
 * `<baseUrl>world/terrain-<zone>.json` and the height grid from `<baseUrl><meta.file>`.
 * Never rejects: any failure (404, the dev server's HTML fallback, truncated binary, bad meta) resolves to
 * flatTerrain() with `flat: true` and a `reason`.
 */
export async function loadTerrain(zoneId: ZoneId, baseUrl = '', opts: LoadTerrainOptions = {}): Promise<TerrainData> {
  const doFetch: FetchLike | undefined = opts.fetch ?? (typeof fetch === 'function' ? (fetch as unknown as FetchLike) : undefined);
  const fail = (reason: string): TerrainData => {
    if (opts.warn !== false) console.warn(`[terrain] ${zoneId}: ${reason} — using flat ground`);
    return flatTerrain(zoneId, opts.flatBounds, reason);
  };
  if (!doFetch) return fail('fetch is not available');
  try {
    const metaUrl = joinUrl(baseUrl, `world/terrain-${zoneId}.json`);
    const res = await doFetch(metaUrl, { cache: 'no-cache' });
    if (!res.ok) return fail(`${metaUrl} -> HTTP ${res.status}`);
    if ((res.headers.get('content-type') ?? '').includes('text/html')) return fail(`${metaUrl} is not published`);
    const file = (await res.json()) as TerrainFile;
    if (!file || typeof file !== 'object' || !validMeta(file.meta)) return fail(`${metaUrl} has no valid meta`);
    const binUrl = joinUrl(baseUrl, file.meta.file);
    const binRes = await doFetch(binUrl, { cache: 'no-cache' });
    if (!binRes.ok) return fail(`${binUrl} -> HTTP ${binRes.status}`);
    if ((binRes.headers.get('content-type') ?? '').includes('text/html')) return fail(`${binUrl} is not published`);
    return terrainFromFile(file, await binRes.arrayBuffer());
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

/** Longest ray raycastTerrain marches (metres): larger than any zone diagonal. */
export const RAYCAST_MAX_DIST = 20000;

/**
 * Height of the terrain exactly as TerrainMesh draws it at full detail (LOD stride 1): each grid cell is two flat
 * triangles split along its north-east / south-west diagonal, whereas heightAt() / groundAt() blend the four
 * corners bilinearly. The two agree at nodes and along cell borders and differ inside twisted cells (UCLA: median
 * < 1 cm, 99th percentile 0.2 m, up to ~1.9 m on retaining walls). Use it where something must touch the visible
 * ground exactly (feet / wheels close to the camera); groundAt stays the smooth gameplay height.
 * Clamped to the edge outside the grid, like heightAt.
 */
export function surfaceHeightAt(hf: Heightfield, x: number, z: number): number {
  const cols = hf.cols, rows = hf.rows;
  let fx = (x - hf.minX) / hf.cellSize, fz = (z - hf.minZ) / hf.cellSize;
  if (!(fx > 0)) fx = 0; else if (fx > cols - 1) fx = cols - 1;
  if (!(fz > 0)) fz = 0; else if (fz > rows - 1) fz = rows - 1;
  let c0 = Math.floor(fx), r0 = Math.floor(fz);
  if (c0 > cols - 2) c0 = cols - 2;
  if (r0 > rows - 2) r0 = rows - 2;
  const tx = fx - c0, tz = fz - r0;
  const d = hf.data, i = r0 * cols + c0;
  const ne = d[i + 1], sw = d[i + cols];
  // tile.ts triangles: (nw, sw, ne) and (ne, sw, se)
  const raw = tx + tz <= 1
    ? d[i] + (ne - d[i]) * tx + (sw - d[i]) * tz
    : d[i + cols + 1] + (sw - d[i + cols + 1]) * (1 - tx) + (ne - d[i + cols + 1]) * (1 - tz);
  return hf.meta.minY + raw * hf.meta.scale;
}

export interface TerrainHit { x: number; y: number; z: number; distance: number; }

/**
 * First intersection of a ray with the terrain surface (grapple hooks, camera collision, click-to-ground).
 * Marches in steps of `step` metres (default half a cell) and refines the crossing by bisection. `dir` need not
 * be normalised. Writes into `out` when given (no allocation) and returns it, or null when nothing is hit within
 * `maxDist`. A ray starting below the surface hits at distance 0. Non-finite origins / directions return null;
 * an infinite `maxDist` is allowed (the march is capped at RAYCAST_MAX_DIST metres). Features thinner than `step`
 * (a kerb seen edge-on) can be stepped over: this is a ground query, not a mesh raycast.
 */
export function raycastTerrain(
  hf: Heightfield, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  maxDist: number, out?: TerrainHit, step: number = hf.cellSize / 2,
): TerrainHit | null {
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 0) || !(maxDist > 0) || !Number.isFinite(len) || !Number.isFinite(ox + oy + oz)) return null;
  if (maxDist > RAYCAST_MAX_DIST) maxDist = RAYCAST_MAX_DIST;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  const hit = out ?? { x: 0, y: 0, z: 0, distance: 0 };
  let prevT = 0;
  const startAbove = oy - hf.heightAt(ox, oz);
  if (startAbove <= 0) { hit.x = ox; hit.y = hf.heightAt(ox, oz); hit.z = oz; hit.distance = 0; return hit; }
  const s = step > 0 ? step : hf.cellSize / 2;
  for (let t = s; prevT < maxDist; t += s) {
    const tt = t > maxDist ? maxDist : t;
    const above = oy + uy * tt - hf.heightAt(ox + ux * tt, oz + uz * tt);
    if (above <= 0) {
      let lo = prevT, hi = tt;
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2;
        if (oy + uy * mid - hf.heightAt(ox + ux * mid, oz + uz * mid) > 0) lo = mid; else hi = mid;
      }
      hit.x = ox + ux * hi; hit.z = oz + uz * hi; hit.y = hf.heightAt(hit.x, hit.z); hit.distance = hi;
      return hit;
    }
    // early out: level or climbing, and already above the highest terrain => nothing left to hit
    if (uy >= 0 && oy + uy * tt > hf.meta.maxY) return null;
    prevT = tt;
  }
  return null;
}
