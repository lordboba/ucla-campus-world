// Chunk grid: the zone is cut into square chunks; every building belongs to exactly one chunk (by centroid).
// Pure: no three.js / DOM.
import type { Building, XZ } from '../../../shared/types.ts';

/** Edge length of a streaming chunk, metres. */
export const CHUNK_SIZE = 128;

export interface ChunkCoord { cx: number; cz: number; }

export function chunkCoord(x: number, z: number, size = CHUNK_SIZE): ChunkCoord {
  return { cx: Math.floor(x / size), cz: Math.floor(z / size) };
}
export function chunkKey(cx: number, cz: number): string { return `${cx},${cz}`; }
export function chunkKeyAt(x: number, z: number, size = CHUNK_SIZE): string {
  return `${Math.floor(x / size)},${Math.floor(z / size)}`;
}
export function parseChunkKey(key: string): ChunkCoord {
  const i = key.indexOf(',');
  return { cx: Number(key.slice(0, i)), cz: Number(key.slice(i + 1)) };
}

/** The 8 neighbours of a chunk (W, E, N, S, then diagonals). */
export function chunkNeighbours(cx: number, cz: number): ChunkCoord[] {
  return [
    { cx: cx - 1, cz }, { cx: cx + 1, cz }, { cx, cz: cz - 1 }, { cx, cz: cz + 1 },
    { cx: cx - 1, cz: cz - 1 }, { cx: cx + 1, cz: cz - 1 }, { cx: cx - 1, cz: cz + 1 }, { cx: cx + 1, cz: cz + 1 },
  ];
}

export interface ChunkInfo {
  key: string;
  cx: number; cz: number;
  /** Indices into the building list the grid was built from, ascending. */
  buildings: number[];
  /**
   * xz bounding box of everything in the chunk (footprints may overhang the chunk square, since membership is by
   * centroid). Distances for LOD selection are measured to this box.
   */
  minX: number; maxX: number; minZ: number; maxZ: number;
}

function validCentroid(b: Building): XZ | null {
  const c = b.centroid;
  if (c && Number.isFinite(c[0]) && Number.isFinite(c[1])) return c;
  // fall back to the vertex mean so a building with a broken centroid is still streamed
  let sx = 0, sz = 0, n = 0;
  for (const p of b.footprint) if (Number.isFinite(p[0]) && Number.isFinite(p[1])) { sx += p[0]; sz += p[1]; n++; }
  return n ? [sx / n, sz / n] : null;
}

/**
 * Assign every building (except ids in `exclude` and buildings without any finite coordinate) to the chunk that
 * contains its centroid. Deterministic; chunks are returned in a Map keyed by `chunkKey`.
 */
export function assignBuildings(buildings: readonly Building[], exclude?: ReadonlySet<string> | null, size = CHUNK_SIZE): Map<string, ChunkInfo> {
  const chunks = new Map<string, ChunkInfo>();
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (exclude && exclude.has(b.id)) continue;
    const c = validCentroid(b);
    if (!c) continue;
    const cx = Math.floor(c[0] / size), cz = Math.floor(c[1] / size);
    const key = chunkKey(cx, cz);
    let info = chunks.get(key);
    if (!info) { info = { key, cx, cz, buildings: [], minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }; chunks.set(key, info); }
    info.buildings.push(i);
    for (const p of b.footprint) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      if (p[0] < info.minX) info.minX = p[0];
      if (p[0] > info.maxX) info.maxX = p[0];
      if (p[1] < info.minZ) info.minZ = p[1];
      if (p[1] > info.maxZ) info.maxZ = p[1];
    }
  }
  return chunks;
}

/** Horizontal distance from a point to a chunk's content box (0 inside). */
export function distanceToChunk(info: Pick<ChunkInfo, 'minX' | 'maxX' | 'minZ' | 'maxZ'>, x: number, z: number): number {
  const dx = x < info.minX ? info.minX - x : x > info.maxX ? x - info.maxX : 0;
  const dz = z < info.minZ ? info.minZ - z : z > info.maxZ ? z - info.maxZ : 0;
  return Math.hypot(dx, dz);
}
