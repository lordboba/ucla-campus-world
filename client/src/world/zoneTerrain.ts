// ONE terrain per zone, ONE sampler interface: world/terrain.ts `Terrain` (heightAt / normalAt / baseOf /
// node / drape) is what the exterior scene renders, collides and seats buildings with, and what
// ZoneWorld.terrainAt / groundAt / buildingBaseY (app/context.ts) delegate to — physics, grapple,
// placement and the minimap all sample it.
//
// Where the heights come from:
//   * zones with world/<zone>.terrain.json + .bin (the lit exterior layer's lidar ground returns: UCLA)
//     use exactly that file. The client NEVER loads world/terrain-<zone>.* for such a zone.
//   * other zones (Rose Bowl, Jackie Robinson Stadium) use our USGS 3DEP heightfield
//     (world/terrain-<zone>.json + .bin, tools/src/terrain.ts), converted to the same Terrain class, so
//     the same renderer (ground.ts terrain chunks + draped roads / paths) and the same sampler serve them.
//   * fixture zones and zones without any terrain are flat (Terrain.flat()).
import type { Zone } from '../../../shared/types.ts';
import { loadTerrain as loadUsgsTerrain, type TerrainData } from '../terrain/load.ts';
import { seatBuildings } from './seats.ts';
import { loadTerrain, Terrain, type TerrainMeta } from './terrain.ts';
import { LANDMARKS, pointInRing } from './landmarks.ts';

/**
 * Where a building stands on the ground (for the tennis courts' gates, world/courts.ts): inside a footprint, or —
 * for a landmark model whose blocks are its collision (ownCollision: Straus Stadium round the LA Tennis Center) —
 * inside one of its ground-standing walls / blocks instead. Built lazily: the zone's landmarks are loaded by the time
 * the terrain asks.
 */
function buildingObstacles(zone: Zone): (x: number, z: number) => boolean {
  let rings: Array<{ ring: ReadonlyArray<readonly [number, number]>; x0: number; x1: number; z0: number; z1: number }> | null = null;
  const build = (): typeof rings => {
    const own = LANDMARKS.filter((l) => l.zone === zone.id && l.ownCollision);
    const byOwn = new Set(own.flatMap((l) => [l.buildingId, ...(l.alsoReplaces ?? [])]));
    const all = [...zone.buildings.filter((b) => !byOwn.has(b.id)).map((b) => b.footprint), ...own.flatMap((l) => (l.walls ?? []).filter((w) => (w.bottom ?? 0) < 1).map((w) => w.ring))];
    return all.filter((r) => r.length >= 3).map((ring) => {
      const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
      return { ring, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
    });
  };
  return (x, z) => (rings ??= build())!.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1 && pointInRing(r.ring, x, z));
}

/** The minimal sampler other modules need (ZoneWorld.heightfield); `Terrain` implements it. */
export interface TerrainSampler {
  readonly flat: boolean;
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void;
  /** Grid extent and spacing (metres); a flat terrain reports a 1 x 1 grid at the origin. */
  readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number; readonly cell: number;
}

export type TerrainSource = 'lidar' | 'usgs' | 'flat';

export interface ZoneTerrain {
  terrain: Terrain;
  source: TerrainSource;
  /** Our raw USGS terrain when `source` is 'usgs' (the Rose Bowl pad edits it before conversion). */
  usgs: TerrainData | null;
}

/**
 * Zones whose terrain (and ground image, lidar trees, lawn mask) is published as world/<zone>.terrain.* by the
 * lit exterior layer's pipeline (tools/blender/procgen). Add a zone here when its files are published; the
 * other zones are not probed (a probe would be a 404 in the console on every load).
 */
export const LIDAR_TERRAIN_ZONES: ReadonlySet<string> = new Set(['ucla']);

/** Keep converted grids at or below this many nodes (the terrain renderer has no LOD: 2 triangles per cell). */
const MAX_NODES = 300_000;

/**
 * Our USGS heightfield as a world/terrain.ts Terrain. Building seats (Terrain.baseOf) follow world/seats.ts:
 * the published buildingGround table, re-measured inside `reseat` (the Rose Bowl pad). Grids above MAX_NODES
 * are decimated by an integer stride (every kept node is an original node).
 */
export function terrainFromUsgs(data: TerrainData, zone: Pick<Zone, 'buildings'>, reseat?: (x: number, z: number) => boolean): Terrain {
  if (data.flat) return Terrain.flat();
  const hf = data.heightfield;
  let stride = 1;
  while (Math.ceil(hf.cols / stride) * Math.ceil(hf.rows / stride) > MAX_NODES) stride++;
  const nx = Math.floor((hf.cols - 1) / stride) + 1, nz = Math.floor((hf.rows - 1) / stride) + 1;
  const h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = hf.nodeHeight(i * stride, j * stride);
  const bases: Record<string, number> = {};
  for (const [id, seat] of seatBuildings(zone, data, reseat)) bases[id] = Math.round(seat.baseY * 100) / 100;
  const meta: TerrainMeta = {
    zone: String(data.zone), file: '', cell: hf.cellSize * stride, x0: hf.minX, z0: hf.minZ, nx, nz,
    h0: hf.meta.baseElevation, scale: hf.meta.scale, bases,
  };
  return new Terrain(meta, h);
}

const cache = new Map<string, Promise<ZoneTerrain>>();

/** Terrain of a zone (cached, never rejects). See the header for which data serves which zone. */
export function loadZoneTerrain(zone: Zone, fixture = false): Promise<ZoneTerrain> {
  let p = cache.get(zone.id);
  if (!p) {
    p = (async (): Promise<ZoneTerrain> => {
      if (fixture) return { terrain: Terrain.flat(), source: 'flat', usgs: null };
      if (LIDAR_TERRAIN_ZONES.has(zone.id)) {
        const lidar = await loadTerrain(zone.id, [...(zone.paths ?? []), ...(zone.roads ?? [])], buildingObstacles(zone));
        // UCLA never falls back to terrain-ucla.*: one heightfield per zone, and that zone's is the lidar file
        return { terrain: lidar, source: lidar.flat ? 'flat' : 'lidar', usgs: null };
      }
      const usgs = await loadUsgsTerrain(zone.id, '', { flatBounds: zone.bounds });
      if (usgs.flat) return { terrain: Terrain.flat(), source: 'flat', usgs: null };
      return { terrain: terrainFromUsgs(usgs, zone), source: 'usgs', usgs };
    })();
    cache.set(zone.id, p);
  }
  return p;
}

export interface SamplerHit { x: number; y: number; z: number; distance: number; }

/**
 * First hit of a ray with the terrain surface (grapple, placement): marched in half-cell steps, refined by
 * bisection. Null when the ray stays above the ground for `maxDist` metres (or starts below it).
 */
export function raycastSampler(t: TerrainSampler, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, out?: SamplerHit): SamplerHit | null {
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 0) || !(maxDist > 0)) return null;
  dx /= len; dy /= len; dz /= len;
  if (oy < t.heightAt(ox, oz)) return null;
  const step = Math.max(0.25, t.cell * 0.5), max = Math.min(maxDist, 20000);
  let prev = 0;
  for (let d = step; prev < max; d += step) {
    const cur = Math.min(d, max);
    if (oy + dy * cur <= t.heightAt(ox + dx * cur, oz + dz * cur)) {
      let lo = prev, hi = cur;
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) / 2;
        if (oy + dy * mid <= t.heightAt(ox + dx * mid, oz + dz * mid)) hi = mid; else lo = mid;
      }
      const hit = out ?? { x: 0, y: 0, z: 0, distance: 0 };
      hit.x = ox + dx * hi; hit.z = oz + dz * hi; hit.y = t.heightAt(hit.x, hit.z); hit.distance = hi;
      return hit;
    }
    prev = cur;
  }
  return null;
}
