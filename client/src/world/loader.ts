// Fetch the published data files (see shared/types.ts): world/<zone>.json and
// world/classrooms.json. When a file is missing (404, or the dev server's HTML
// fallback) a small generated fixture is used instead so the client still runs.

import type { ClassroomFile, Zone, ZoneId } from '../../../shared/types.ts';
import { flatTerrain, loadTerrain, type TerrainData } from '../terrain/load.ts';

export interface LoadedZone { zone: Zone; fixture: boolean; }

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('text/html')) return null; // SPA fallback, not our file
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function validZone(z: Zone | null): z is Zone {
  return !!z && Array.isArray(z.buildings) && Array.isArray(z.roads) && Array.isArray(z.paths) && !!z.bounds && Array.isArray(z.spawn);
}

const zoneCache = new Map<ZoneId, Promise<LoadedZone>>();

export function loadZone(id: ZoneId): Promise<LoadedZone> {
  let p = zoneCache.get(id);
  if (!p) {
    p = (async () => {
      const zone = await fetchJson<Zone>(`world/${id}.json`);
      if (validZone(zone)) {
        zone.areas ??= []; zone.trees ??= []; zone.busStops ??= [];
        for (const b of zone.buildings) b.entrances ??= [];
        return { zone, fixture: false };
      }
      console.warn(`[world] world/${id}.json not available — using generated fixture`);
      const { makeFixtureZone } = await import('../dev/fixtures.ts');
      return { zone: makeFixtureZone(id), fixture: true };
    })();
    zoneCache.set(id, p);
  }
  return p;
}

const terrainCache = new Map<ZoneId, Promise<TerrainData>>();

/**
 * Real terrain of a zone (world/terrain-<zone>.json + .bin), cached. Never rejects: fixture zones and zones
 * without published terrain (e.g. a zone whose files are not generated yet) get a flat y = 0 heightfield.
 */
export function loadZoneTerrain(zone: Zone, fixture = false): Promise<TerrainData> {
  let p = terrainCache.get(zone.id);
  if (!p) {
    p = fixture ? Promise.resolve(flatTerrain(zone.id, zone.bounds, 'fixture zone'))
      : loadTerrain(zone.id, '', { flatBounds: zone.bounds });
    terrainCache.set(zone.id, p);
  }
  return p;
}

let classroomsPromise: Promise<ClassroomFile> | null = null;

/** Classroom list (cached). Resolves to an empty file when unavailable. */
export function loadClassrooms(): Promise<ClassroomFile> {
  classroomsPromise ??= (async () => {
    const file = await fetchJson<ClassroomFile>('world/classrooms.json');
    if (file && Array.isArray(file.classrooms)) return file;
    console.warn('[world] world/classrooms.json not available');
    return { generatedAt: new Date(0).toISOString(), sources: [], classrooms: [] };
  })();
  return classroomsPromise;
}
