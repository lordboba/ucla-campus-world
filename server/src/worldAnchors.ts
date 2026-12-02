// World data for the relocation rules (relocation.ts): bus stop positions and building entrances of every zone,
// read from the published client/public/world/<zone>.json (shipped with the server image next to classrooms.json
// and in the built client). Loaded lazily per zone, retried every 30 s while a file is missing; only the few numbers
// the rules need are kept.
import { RETURN_STOPS } from '../../shared/returnPoints.ts';
import { stopOutsideOutlines } from '../../shared/stopPlacement.ts';
import { serverExtraEntrances } from '../../shared/extraEntrances.ts';
import { buildingImportance, importanceContext, roomsInEnterableBuildings, type ImportanceBuilding, type ImportanceCtx } from '../../shared/importance.ts';
import type { ZoneId } from '../../shared/types.ts';
import type { WorldAnchors, XZ } from './relocation.ts';
import type { WorldFiles } from './worldFiles.ts';

interface ZoneAnchors { stops: XZ[]; buildings: Map<string, { entrances: XZ[]; bbox: [number, number, number, number]; enterable?: boolean }> }
type ZoneFile = { busStops?: { pos: [number, number] }[]; buildings?: (ImportanceBuilding & { id: string; footprint: [number, number][]; entrances?: [number, number][] })[] };

/** The anchors of one zone file's contents (exported for tests). */
/**
 * `importance`: THE ENTERABLE RULE's context (shared/importance.ts). When given, every building carries `enterable`
 * (exactly what the client offers a door + interior for) and the relocation rules refuse an interior entry into a
 * building that has none; without it (the other world files are missing) entries are not checked.
 * `extraEntrances`: Building.id -> doors missing from the file (shared/extraEntrances.ts EXTRA_ENTRANCES[zone]).
 */
export function anchorsOfZone(zone: ZoneFile, importance?: ImportanceCtx | null, courtDoors: CourtDoor[] = [], extraEntrances?: Readonly<Record<string, ReadonlyArray<XZ>>>): ZoneAnchors {
  const buildings = new Map<string, { entrances: XZ[]; bbox: [number, number, number, number]; enterable?: boolean }>();
  for (const b of zone.buildings ?? []) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of b.footprint ?? []) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    if (!Number.isFinite(x0)) continue;
    // real doors missing from the map data (shared/extraEntrances.ts; the client appends the same ones)
    const entrances: XZ[] = [...(b.entrances ?? []), ...(extraEntrances?.[b.id] ?? [])].map((e) => [e[0], e[1]] as const);
    buildings.set(b.id, { entrances, bbox: [x0, x1, z0, z1], ...(importance ? { enterable: buildingImportance(b, importance).enterable } : {}) });
  }
  // Court doors (courtyards.json): the client appends them to Building.entrances at load (client/src/courtyards/
  // apply.ts), so a player may enter or leave a building at one - some are far from every mapped entrance.
  for (const d of courtDoors) {
    const b = buildings.get(d.buildingId);
    if (b && !b.entrances.some((e) => Math.hypot(e[0] - d.pos[0], e[1] - d.pos[1]) < 0.5)) b.entrances.push([d.pos[0], d.pos[1]] as const);
  }
  return { stops: (zone.busStops ?? []).map((s) => stopOutsideOutlines(s.pos, zone.buildings ?? []) as XZ), buildings };
}

export interface CourtDoor { buildingId: string; pos: [number, number] }

/** The court doors of `zone` in courtyards.json; none when the file is missing or malformed. */
export function loadCourtDoors(files: WorldFiles, zone: ZoneId): CourtDoor[] {
  try {
    const file = files.read('courtyards.json') as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const out: CourtDoor[] = [];
    for (const c of Array.isArray(file?.courtyards) ? file.courtyards : []) {
      if (c?.zone !== zone || !Array.isArray(c.doors)) continue;
      for (const d of c.doors) {
        if (typeof d?.buildingId === 'string' && Array.isArray(d.pos) && Number.isFinite(d.pos[0]) && Number.isFinite(d.pos[1])) out.push({ buildingId: d.buildingId, pos: [d.pos[0], d.pos[1]] });
      }
    }
    return out;
  } catch { return []; }
}

/** A zone's stops plus its return points (shared/returnPoints.ts: the client adds the same ones to Zone.busStops). */
function withReturnStops(zone: ZoneId, stops: XZ[] | null): XZ[] | null {
  const extra = RETURN_STOPS[zone];
  return stops && extra?.length ? [...stops, ...extra.map((s) => [s.pos[0], s.pos[1]] as const)] : stops;
}

/** WorldAnchors over in-memory zone data (tests, fixtures). */
export function worldAnchorsFrom(zones: Partial<Record<ZoneId, ZoneAnchors>>): WorldAnchors {
  return {
    stops: (zone) => zones[zone]?.stops ?? null,
    building: (zone, id) => zones[zone]?.buildings.get(id) ?? null,
  };
}

/**
 * The enterable rule's context from the published world files (ucla.json, classrooms.json, dorms.json,
 * dining.json, tunnels.json, facts.json, pois.json — the same inputs as the client, client/src/data/importance.ts). null when a
 * file is missing or unreadable: a partial context would call buildings exterior-only that the client lets players enter.
 */
export function loadImportance(files: WorldFiles): ImportanceCtx | null {
  try {
    const read = (name: string): any => files.read(name); // eslint-disable-line @typescript-eslint/no-explicit-any
    const classrooms = read('classrooms.json');
    return importanceContext({
      zones: { ucla: read('ucla.json') }, classrooms: classrooms.classrooms, offCampus: classrooms.offCampus ?? null,
      dorms: read('dorms.json').dorms, dining: read('dining.json').venues, tunnelNodes: read('tunnels.json').nodes, factPlaces: read('facts.json').places, pois: read('pois.json').pois,
    });
  } catch { return null; }
}

/** WorldAnchors read from `<zone>.json` in the first of `sources` that has the file (Node: worldDir(path) per directory). */
export function loadWorldAnchors(sources: readonly WorldFiles[], log: (m: string) => void = () => {}): WorldAnchors {
  const cache = new Map<ZoneId, ZoneAnchors>(), lastTry = new Map<ZoneId, number>(), importance = new Map<WorldFiles, ImportanceCtx | null>();
  const get = (zone: ZoneId): ZoneAnchors | null => {
    const hit = cache.get(zone);
    if (hit) return hit;
    if (Date.now() - (lastTry.get(zone) ?? -Infinity) < 30_000) return null;
    lastTry.set(zone, Date.now());
    for (const source of sources) {
      try {
        const file = source.read(`${zone}.json`);
        if (file === null) continue;
        if (!importance.has(source)) importance.set(source, loadImportance(source));
        const a = anchorsOfZone(file as ZoneFile, importance.get(source), loadCourtDoors(source, zone), serverExtraEntrances(zone));
        cache.set(zone, a);
        const enterable = importance.get(source) ? `${[...a.buildings.values()].filter((b) => b.enterable).length} enterable` : 'enterable rule not loaded: interior entries are not checked';
        log(`relocation: ${zone} from ${source.label} (${a.stops.length} bus stops, ${a.buildings.size} buildings, ${enterable})`);
        return a;
      } catch { /* not there */ }
    }
    log(`relocation: no world data for zone ${zone} - bus stops and doors of that zone are not checked`);
    return null;
  };
  return { stops: (zone) => withReturnStops(zone, get(zone)?.stops ?? null), building: (zone, id) => get(zone)?.buildings.get(id) ?? null };
}

/** Class Rush targets: the rooms whose building is enterable (a mapped room in a building with no door is dropped). */
export function reachableRooms<T extends { osmBuildingId?: string }>(rooms: readonly T[], world: WorldAnchors): T[] {
  return roomsInEnterableBuildings(rooms, (id) => world.building('ucla', id)?.enterable);
}
