// Fetch the published data files (see shared/types.ts): world/<zone>.json and
// world/classrooms.json. When a file is missing (404, or the dev server's HTML
// fallback) a small generated fixture is used instead so the client still runs.

import { stopOutsideOutlines } from '../../../shared/stopPlacement.ts';
import { RETURN_STOPS } from '../../../shared/returnPoints.ts';
import type { ClassroomFile, CourtyardFile, PassageFile, Zone, ZoneId } from '../../../shared/types.ts';
import { applyCourtyards } from '../courtyards/apply.ts';
import { applyPassages } from '../passages/apply.ts';
import { modelFloorRings } from './apron.ts';
import { setModelFloors } from './covered.ts';
import { applyLandmarkEntrances } from './landmarkEntrances.ts';
import { LANDMARKS, loadZoneLandmarkData } from './landmarks.ts';
import { loadJson } from '../data/json.ts';
import { dropReplacedOutlines } from './replacedOutlines.ts';

export interface LoadedZone { zone: Zone; fixture: boolean; }

// world files come through the shared, memoized loader (data/json.ts): one request + one parse per file per page;
// courtyards.json / passages.json used to be fetched again for every zone
const fetchJson = loadJson;

function validZone(z: Zone | null): z is Zone {
  return !!z && Array.isArray(z.buildings) && Array.isArray(z.roads) && Array.isArray(z.paths) && !!z.bounds && Array.isArray(z.spawn);
}

/**
 * Display names of host outlines whose real name is carried by a named building:part standing on them (the data
 * pipeline keeps the OSM name of the outline). In memory only — the published files are not touched.
 * way/30724960: OSM "Parking 5" (the parking structure outline), registrar code ANDERSON = Marion Anderson Hall.
 */
const HOST_DISPLAY_NAMES: Record<string, string> = { 'way/30724960': 'Marion Anderson Hall' };

/** The host gets the name; a non-enterable part of the same name loses its label (it is not a separate destination). */
export function applyDisplayNames(zone: Pick<Zone, 'buildings'>): void {
  for (const b of zone.buildings) {
    const name = HOST_DISPLAY_NAMES[b.id];
    if (!name) continue;
    b.name = name;
    for (const part of zone.buildings) if (part !== b && part.kind === 'part' && part.name === name && !(part.entrances?.length)) delete part.name;
  }
}

/**
 * THE one place where a zone's spawn point differs from the published data (in memory only; world/<zone>.json and
 * the pipeline are untouched, building ids stay stable). `spawn` replaces Zone.spawn for everybody who reads it;
 * `lookAt` is what a freshly spawned player faces (app/features/siteLandmarks.ts applies it on Play).
 * ucla: the data's spawn (-94.2, -0.3) is beside the Bruin Bear; players appear on the Royce quad instead, 17 m in
 * front of Powell Library's north entrance (168.2, -100.7), looking north across the quad at Royce Hall's steps.
 */
export const SPAWN_OVERRIDES: Partial<Record<ZoneId, { spawn: [number, number]; lookAt: [number, number] }>> = {
  ucla: { spawn: [168.2, -118], lookAt: [167.6, -164] },
};

const zoneCache = new Map<ZoneId, Promise<LoadedZone>>();

export function loadZone(id: ZoneId): Promise<LoadedZone> {
  let p = zoneCache.get(id);
  if (!p) {
    p = (async () => {
      // the zone's landmark data chunks (generated models, roof collision), fetched beside the zone file: everything
      // below that reads LANDMARKS (replaced outlines, entrances, model floors, passages) needs the complete list
      const landmarkData = loadZoneLandmarkData(id);
      const zone = await fetchJson<Zone>(`world/${id}.json`);
      await landmarkData;
      if (validZone(zone)) {
        zone.areas ??= []; zone.trees ??= []; zone.busStops ??= [];
        for (const b of zone.buildings) b.entrances ??= [];
        applyDisplayNames(zone);
        // a stop mapped just inside a building outline stands outside its wall (shared/stopPlacement.ts; the server does the same)
        for (const s of zone.busStops) s.pos = stopOutsideOutlines(s.pos, zone.buildings);
        // outlines a walk-in landmark model replaces (Drake's grandstand block) are not part of the zone
        dropReplacedOutlines(zone);
        // doors of landmark buildings follow their models: gates of walk-in stadiums, modelled entrances (in memory only)
        applyLandmarkEntrances(zone);
        // the ground layers draw nothing of their own under a landmark model's floor (world/covered.ts)
        setModelFloors(zone.id, modelFloorRings(zone));
        // courts OSM lacks are cut into their building, court doors appended (courtyards/apply.ts; in memory only)
        const courts = await fetchJson<CourtyardFile>('world/courtyards.json');
        if (courts && Array.isArray(courts.courtyards)) applyCourtyards(zone, courts);
        // passages cut through buildings, the underpass deck + the street under it (passages/apply.ts; in memory only)
        const passages = await fetchJson<PassageFile>('world/passages.json');
        if (passages && Array.isArray(passages.passages)) applyPassages(zone, passages, new Set(LANDMARKS.filter((l) => l.zone === id).map((l) => l.buildingId)));
        // the stadium zones' extra return stops (shared/returnPoints.ts; the server counts them as stops too)
        for (const s of RETURN_STOPS[id] ?? []) if (!zone.busStops.some((b) => b.id === s.id)) zone.busStops.push({ ...s, pos: [s.pos[0], s.pos[1]], routes: [...s.routes] });
        const sp = SPAWN_OVERRIDES[id];
        if (sp) zone.spawn = [sp.spawn[0], sp.spawn[1]];
        return { zone, fixture: false };
      }
      console.warn(`[world] world/${id}.json not available, using generated fixture`);
      const { makeFixtureZone } = await import('../dev/fixtures.ts');
      return { zone: makeFixtureZone(id), fixture: true };
    })();
    zoneCache.set(id, p);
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
