// Classroom placement (pure, no I/O; unit-tested in placement.test.ts):
//   building floors from registrar room evidence, door slots, registrar codes on buildings, and the
//   coverage check behind the contract documented next to Classroom in shared/types.ts.
import { hasUsableDoor } from '../../shared/importance.ts';
import type { Building, Classroom, ClassroomFile } from '../../shared/types.ts';

const STOREY = 3.6; // drawing height of one storey (LEVEL_HEIGHT in osm-geo.ts)
const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
const r1 = (v: number) => Math.round(v * 10) / 10;

const BUILDING_KEYS: (keyof Building)[] = [
  'id', 'name', 'code', 'kind', 'footprint', 'holes', 'height', 'minHeight', 'levels', 'basementLevels', 'levelsSource',
  'centroid', 'entrances', 'color', 'roofShape',
];
/** Canonical key order for published Building records (so re-running any pipeline step is byte-stable). */
export function orderBuilding(b: Building): Building {
  const out: Record<string, unknown> = {};
  const src = b as unknown as Record<string, unknown>;
  for (const k of BUILDING_KEYS) if (src[k] !== undefined) out[k] = src[k];
  for (const k of Object.keys(src)) if (!(k in out) && src[k] !== undefined) out[k] = src[k];
  return out as unknown as Building;
}

/**
 * The game can only host rooms in a ground-level outline with a door (tools/src/osm-build.ts only gives such outlines
 * a door). This is the structural half of THE ENTERABLE RULE (shared/importance.ts hasUsableDoor); the other half —
 * the building must be important — holds for every classroom host by clause (a) of that rule, so for a host
 * "has a usable door" and "is enterable in the game" are the same thing.
 */
export function isEnterable(b: Pick<Building, 'kind' | 'entrances' | 'footprint' | 'minHeight'>): boolean {
  return hasUsableDoor({ id: '', ...b }); // the structural check never reads the id
}

/** Valid Classroom.floor range of a building: [1 - basementLevels, levels]. */
export function floorRange(b: Pick<Building, 'levels' | 'basementLevels'>): { min: number; max: number } {
  return { min: 1 - (b.basementLevels ?? 0), max: b.levels };
}

/** Resolve a classroom's building: zone building (osmBuildingId) or the off-campus site's building. */
export function buildingOf(c: Classroom, zoneById: Map<string, Building>, file: Pick<ClassroomFile, 'offCampus'>): Building | undefined {
  if (c.osmBuildingId) return zoneById.get(c.osmBuildingId);
  if (c.offCampusId) return file.offCampus?.find((s) => s.id === c.offCampusId)?.building;
  return undefined;
}

export interface FloorChange {
  id: string; name?: string;
  levels?: { from: number; to: number; source: string };       // raised to the highest room floor
  basementLevels?: { from: number; to: number };               // lowered to the lowest room floor
  roomsMinFloor: number; roomsMaxFloor: number;
}
export interface FloorEvidenceResult { changes: FloorChange[]; conflicts: string[] }

/**
 * A registrar room on floor N proves that floor N exists. For every building that hosts classrooms:
 *  - lowest room floor < 1  => basementLevels = 1 - lowest floor (A level = 0, B = -1, C = -2);
 *  - highest room floor > levels:
 *      * levels only ESTIMATED (levelsSource height / default / parts / rooms, or unknown) => levels is raised
 *        to that floor, levelsSource becomes 'rooms'; unless the height is a real OSM height tag (or comes from
 *        the building:parts on the outline) it grows to at least levels * 3.6 + 1 so the storeys fit;
 *      * levels AUTHORITATIVE (building:levels tag or a documented override) => nothing is changed and a
 *        conflict is returned: either the floor heuristic or the tag is wrong and a human must add a
 *        documented row to data/building-overrides.json (the coverage test fails until then).
 * `groups` maps a building to the floors of its rooms. Mutates the buildings; idempotent.
 */
export function applyFloorEvidence(buildings: Iterable<Building>, floorsByBuilding: Map<string, number[]>): FloorEvidenceResult {
  const changes: FloorChange[] = [];
  const conflicts: string[] = [];
  for (const b of buildings) {
    const floors = floorsByBuilding.get(b.id);
    if (!floors?.length) continue;
    const lo = Math.min(...floors), hi = Math.max(...floors);
    const ch: FloorChange = { id: b.id, roomsMinFloor: lo, roomsMaxFloor: hi };
    if (b.name) ch.name = b.name;
    const base = b.basementLevels ?? 0;
    if (1 - lo > base) { b.basementLevels = 1 - lo; ch.basementLevels = { from: base, to: 1 - lo }; }
    if (hi > b.levels) {
      const src = b.levelsSource ?? 'unknown';
      if (src === 'osm' || src === 'override') {
        conflicts.push(`${b.id}${b.name ? ` (${b.name})` : ''}: rooms on floor ${hi} but levels=${b.levels} from ${src === 'osm' ? 'the OSM building:levels tag' : 'data/building-overrides.json'}`);
      } else {
        ch.levels = { from: b.levels, to: hi, source: src };
        // real heights are kept: an OSM height tag, or the height of the building:parts standing on the outline
        if (src !== 'height' && src !== 'parts') b.height = Math.max(b.height, r1(hi * STOREY + 1 + (b.minHeight ?? 0)));
        b.levels = hi; b.levelsSource = 'rooms';
      }
    }
    if (ch.levels || ch.basementLevels) changes.push(ch);
  }
  changes.sort((a, b) => natural(a.id, b.id));
  return { changes, conflicts };
}

/** Floors of the classrooms per building id (zone buildings by osmBuildingId, off-campus by the site's building id). */
export function floorsByBuilding(classrooms: Classroom[], file: Pick<ClassroomFile, 'offCampus'> = {}): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const c of classrooms) {
    const id = c.osmBuildingId ?? (c.offCampusId ? file.offCampus?.find((s) => s.id === c.offCampusId)?.building.id : undefined);
    if (!id) continue;
    const l = out.get(id);
    if (l) l.push(c.floor); else out.set(id, [c.floor]);
  }
  return out;
}

/**
 * Door slots: the classrooms of one building floor, in natural room-number order, get slot 0..n-1 of n.
 * `entrance` is the index of the building entrance to use: 0, the first OSM entrance node (or the synthesized
 * one). Rooms without a resolvable building get no door.
 */
export function assignDoors(classrooms: Classroom[], resolve: (c: Classroom) => Building | undefined): void {
  const groups = new Map<string, Classroom[]>();
  for (const c of classrooms) {
    delete c.door;
    const b = resolve(c);
    if (!b || b.entrances.length < 1) continue;
    const key = `${c.osmBuildingId ?? c.offCampusId}|${c.floor}`;
    const g = groups.get(key);
    if (g) g.push(c); else groups.set(key, [c]);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => natural(a.room, b.room) || natural(a.id, b.id));
    g.forEach((c, i) => { c.door = { entrance: 0, slot: i, slots: g.length }; });
  }
}

/** Building.code = the registrar code with the most rooms in that building (ties: alphabetical). */
export function assignBuildingCodes(buildings: Iterable<Building>, classrooms: Classroom[]): number {
  const counts = new Map<string, Map<string, number>>();
  for (const c of classrooms) {
    if (!c.osmBuildingId) continue;
    const m = counts.get(c.osmBuildingId) ?? new Map<string, number>();
    m.set(c.buildingCode, (m.get(c.buildingCode) ?? 0) + 1);
    counts.set(c.osmBuildingId, m);
  }
  let n = 0;
  for (const b of buildings) {
    const m = counts.get(b.id);
    if (!m) { delete b.code; continue; }
    b.code = [...m.entries()].sort((a, c) => c[1] - a[1] || natural(a[0], c[0]))[0][0];
    n++;
  }
  return n;
}

export interface CoverageStats {
  classrooms: number; placed: number; unplaced: number;
  onCampus: number; offCampus: number;
  withBuilding: number; withFloorInRange: number; withDoor: number;
  buildingCodes: number; buildingCodesPlaced: number;
  distinctBuildings: number; offCampusSites: number;
  coveragePercent: number;
}
export interface CoverageResult { stats: CoverageStats; problems: string[]; unplacedIds: string[] }

/**
 * The coverage contract: every classroom has exactly one building reference that resolves, a floor inside
 * that building's range, and a valid door (see shared/types.ts). Returns every violation.
 */
export function checkPlacement(file: ClassroomFile, zoneBuildings: Building[]): CoverageResult {
  const byId = new Map(zoneBuildings.map((b) => [b.id, b]));
  const problems: string[] = [];
  const bad = new Set<string>();
  const fail = (c: Classroom, msg: string) => { problems.push(`${c.id}: ${msg}`); bad.add(c.id); };
  const sites = new Map((file.offCampus ?? []).map((s) => [s.id, s]));
  for (const s of file.offCampus ?? []) {
    if (!/^offcampus\//.test(s.id)) problems.push(`${s.id}: off-campus id must start with "offcampus/"`);
    if (byId.has(s.building.id)) problems.push(`${s.id}: building ${s.building.id} is also in the zone`);
    if (!(s.building.entrances.length >= 1)) problems.push(`${s.id}: building has no entrance`);
    if (!(s.building.footprint.length >= 3)) problems.push(`${s.id}: building has no footprint`);
    if (!s.address || !s.sourceUrl || !Number.isFinite(s.lat) || !Number.isFinite(s.lon)) problems.push(`${s.id}: address / coordinates / source missing`);
  }
  let withBuilding = 0, inRange = 0, withDoor = 0, on = 0, off = 0;
  const slotSeen = new Map<string, Set<number>>();
  const slotCount = new Map<string, number>();
  const used = new Set<string>();
  for (const c of file.classrooms) {
    if (!!c.osmBuildingId === !!c.offCampusId) {
      fail(c, c.osmBuildingId ? 'both osmBuildingId and offCampusId set' : `no building (code ${c.buildingCode})`);
      continue;
    }
    const b = c.osmBuildingId ? byId.get(c.osmBuildingId) : sites.get(c.offCampusId!)?.building;
    if (!b) { fail(c, c.osmBuildingId ? `osmBuildingId ${c.osmBuildingId} is not a building of the zone` : `offCampusId ${c.offCampusId} is not a declared off-campus site`); continue; }
    withBuilding++;
    if (c.osmBuildingId) on++; else off++;
    used.add(b.id);
    const { min, max } = floorRange(b);
    if (!Number.isInteger(c.floor) || c.floor < min || c.floor > max) fail(c, `floor ${c.floor} outside ${b.id}${b.name ? ` (${b.name})` : ''} range ${min}..${max}`);
    else inRange++;
    if (b.entrances.length < 1) fail(c, `building ${b.id} has no entrance`);
    else if (!isEnterable(b)) fail(c, `building ${b.id}${b.name ? ` (${b.name})` : ''} is not enterable (${b.kind === 'part' ? 'building:part' : `min height ${b.minHeight} m`})`);
    const d = c.door;
    const key = `${c.osmBuildingId ?? c.offCampusId}|${c.floor}`;
    slotCount.set(key, (slotCount.get(key) ?? 0) + 1);
    if (!d) { fail(c, 'no door'); continue; }
    const okDoor = Number.isInteger(d.entrance) && d.entrance >= 0 && d.entrance < b.entrances.length
      && Number.isInteger(d.slot) && Number.isInteger(d.slots) && d.slot >= 0 && d.slot < d.slots;
    if (!okDoor) { fail(c, `invalid door ${JSON.stringify(d)}`); continue; }
    const seen = slotSeen.get(key) ?? new Set<number>();
    if (seen.has(d.slot)) { fail(c, `door slot ${d.slot} used twice on ${key}`); continue; }
    seen.add(d.slot); slotSeen.set(key, seen);
    withDoor++;
  }
  for (const c of file.classrooms) {
    if (!c.door || bad.has(c.id)) continue;
    const key = `${c.osmBuildingId ?? c.offCampusId}|${c.floor}`;
    if (c.door.slots !== slotCount.get(key)) { fail(c, `door.slots ${c.door.slots} != ${slotCount.get(key)} classrooms on ${key}`); withDoor--; }
  }
  const codes = new Set(file.classrooms.map((c) => c.buildingCode));
  const badCodes = new Set(file.classrooms.filter((c) => bad.has(c.id)).map((c) => c.buildingCode));
  const n = file.classrooms.length;
  const placed = n - bad.size;
  return {
    stats: {
      classrooms: n, placed, unplaced: bad.size, onCampus: on, offCampus: off,
      withBuilding, withFloorInRange: inRange, withDoor,
      buildingCodes: codes.size, buildingCodesPlaced: [...codes].filter((c) => !badCodes.has(c)).length,
      distinctBuildings: used.size, offCampusSites: sites.size,
      coveragePercent: n ? Math.round((placed / n) * 10000) / 100 : 0,
    },
    problems, unplacedIds: [...bad].sort(natural),
  };
}

/** Distance in metres between two lat/lon points (equirectangular; fine below a few km). */
export function metresBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const x = (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180) * 111320;
  const z = (a.lat - b.lat) * 110540;
  return Math.hypot(x, z);
}
