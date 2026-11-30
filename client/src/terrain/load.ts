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
  const size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ, 1);
  const meta: TerrainMeta = {
    zone, originX: bounds.minX, originZ: bounds.minZ, cellSize: size, cols: 2, rows: 2,
    minY: 0, maxY: 0, scale: 0.01, encoding: 'u16le', file: '', baseElevation: 0,
    verticalDatum: 'none', source: 'flat fallback', attribution: '',
  };
  const heightfield = new Heightfield(meta, new Uint16Array(4));
  return { zone, heightfield, meta, buildingGround: {}, flat: true, reason, groundAt: makeGroundAt(heightfield) };
}

function validMeta(m: TerrainMeta | undefined): m is TerrainMeta {
  return !!m && Number.isFinite(m.originX) && Number.isFinite(m.originZ) && m.cellSize > 0 && m.cols >= 2 && m.rows >= 2
    && Number.isFinite(m.minY) && m.scale > 0 && m.encoding === 'u16le' && typeof m.file === 'string' && m.file.length > 0;
}

/** Wrap an already parsed terrain file + its binary (e.g. read from disk in tools/tests). Throws on bad data. */
export function terrainFromFile(file: TerrainFile, bin: ArrayBuffer | ArrayBufferView): TerrainData {
  if (!validMeta(file.meta)) throw new Error('terrain: invalid meta');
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
    if (!file || !validMeta(file.meta)) return fail(`${metaUrl} has no valid meta`);
    const binUrl = joinUrl(baseUrl, file.meta.file);
    const binRes = await doFetch(binUrl, { cache: 'no-cache' });
    if (!binRes.ok) return fail(`${binUrl} -> HTTP ${binRes.status}`);
    if ((binRes.headers.get('content-type') ?? '').includes('text/html')) return fail(`${binUrl} is not published`);
    return terrainFromFile(file, await binRes.arrayBuffer());
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

export interface TerrainHit { x: number; y: number; z: number; distance: number; }

/**
 * First intersection of a ray with the terrain surface (grapple hooks, camera collision, click-to-ground).
 * Marches in steps of `step` metres (default half a cell) and refines the crossing by bisection. `dir` need not
 * be normalised. Writes into `out` when given (no allocation) and returns it, or null when nothing is hit within
 * `maxDist`. A ray starting below the surface hits at distance 0.
 */
export function raycastTerrain(
  hf: Heightfield, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  maxDist: number, out?: TerrainHit, step: number = hf.cellSize / 2,
): TerrainHit | null {
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 0) || !(maxDist > 0)) return null;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  const hit = out ?? { x: 0, y: 0, z: 0, distance: 0 };
  let prevT = 0;
  let prevAbove = oy - hf.heightAt(ox, oz);
  if (prevAbove <= 0) { hit.x = ox; hit.y = hf.heightAt(ox, oz); hit.z = oz; hit.distance = 0; return hit; }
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
    // early out: climbing away above the highest terrain
    if (uy >= 0 && oy + uy * tt > hf.meta.maxY && above > prevAbove) return null;
    prevT = tt; prevAbove = above;
  }
  return null;
}
