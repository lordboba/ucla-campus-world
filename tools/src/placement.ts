// Placement step (I/O): gives every classroom a building, a floor that exists in it and a door, and
// keeps world/ucla.json consistent with that. Contract: shared/types.ts next to Classroom.
//
//   building : data/classroom-overrides.json (documented exceptions) -> generic OSM matcher (classrooms-lib.ts);
//              off-campus buildings become ClassroomFile.offCampus sites with their real OSM footprint
//   floor    : every indexed building is first reset to its base storey data (data/buildings-index.json =
//              OSM tags + data/building-overrides.json), then registrar room evidence raises ESTIMATED
//              storey counts and adds basement levels (placement-lib.ts applyFloorEvidence). Tagged or
//              overridden counts are never silently changed: a conflict is reported and the run fails
//   door     : deterministic corridor slot per building floor (placement-lib.ts assignDoors)
//   enterable: osmBuildingId always names a building the game can enter (placement-lib.ts isEnterable, the
//              client's isEnterable rule): a ground-level outline with a door. The server picks Class Rush
//              targets among rooms with an osmBuildingId and checks claims against it. A room matched by the
//              name of a building:part goes to the outline containing the part; anything else that resolves to
//              a non-enterable building is a reported problem (coverage fails) - never a silent stand-in.
//
// Called by `npm run classrooms` (after scraping), `npm run classrooms:match` and at the end of `npm run osm`
// (when world/classrooms.json exists), so whichever step runs last the published files agree. The step is
// idempotent: it only depends on the index, the override tables and the room list.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { writeFileAtomic } from './atomic.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Building, Classroom, ClassroomFile, OffCampusSite, Zone } from '../../shared/types.ts';
import { createBuildingMatcher, deriveFloor, resolvePlacement, type IndexBuilding } from './classrooms-lib.ts';
import { loadClassroomOverrides } from './overrides.ts';
import {
  applyFloorEvidence, assignBuildingCodes, assignDoors, buildingOf, checkPlacement, floorsByBuilding, metresBetween, orderBuilding,
  type CoverageStats, type FloorChange,
} from './placement-lib.ts';
import { buildOffCampusSites } from './placement-offcampus.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_FILE = path.join(ROOT, 'client/public/world/classrooms.json');
const INDEX_FILE = path.join(ROOT, 'data/buildings-index.json');
const REPORT_FILE = path.join(ROOT, 'data/classrooms-report.json');
const ZONE_FILE = path.join(ROOT, 'client/public/world/ucla.json');
const OFFCAMPUS_RAW = path.join(ROOT, 'data/raw/osm-offcampus');

export interface CodeResolution {
  rooms: number;
  /** "<Building.id> <name>" (or the off-campus site) per building the code's rooms were placed in, with room counts */
  buildings: Record<string, number>;
  methods: string[];
  justification?: string; // from data/classroom-overrides.json when an override row was used
  source?: string;
}
export interface PlacementStats {
  indexPresent: boolean; zonePresent: boolean; indexBuildings: number;
  matchedRooms: number; unmatchedRooms: number;
  matchedCodes: Record<string, string>; unmatchedCodes: string[];
  byMethod: Record<string, number>;
  resolution: Record<string, CodeResolution>;
  expectations: { code: string; ok: boolean; detail: string }[];
  overrideProblems: string[];
  offCampus: { id: string; name: string; address: string; osmId: string; rooms: number }[];
  floors: {
    rule: string;
    /** rooms whose floor is above their building's base storey count (OSM tags + building overrides), before room evidence */
    roomsAboveBaseLevels: number;
    /** rooms on floor 0 or below (A / B / C levels): OSM never maps basements, so all of these come from room evidence */
    roomsBelowFloor1: number;
    buildingsLevelsRaisedByRooms: number; buildingsWithBasementLevels: number;
    changes: FloorChange[]; conflicts: string[];
  };
  doors: { rule: string; withDoor: number; floorsWithDoors: number; maxDoorsOnOneFloor: number };
  /** provenance of Building.levels in the published zone, and the height-estimated classroom buildings for review */
  levelsAudit: {
    zoneBuildingsBySource: Record<string, number>;
    classroomBuildingsBySource: Record<string, number>;
    heightEstimatedClassroomBuildings: { id: string; name?: string; height: number; levels: number; highestRoomFloor: number }[];
  };
  buildingsWithCode: number;
  coverage: CoverageStats;
  problems: string[];
}

type BaseEntry = IndexBuilding & { levels?: number; levelsSource?: Building['levelsSource']; height?: number; basementLevels?: number };

/** Place `classrooms` (mutated) and re-write world/ucla.json with the adjusted floors / codes. */
export async function applyPlacement(classrooms: Classroom[]): Promise<{ stats: PlacementStats; offCampus: OffCampusSite[] }> {
  const stats: PlacementStats = {
    indexPresent: false, zonePresent: false, indexBuildings: 0, matchedRooms: 0, unmatchedRooms: 0, matchedCodes: {}, unmatchedCodes: [],
    byMethod: {}, resolution: {}, expectations: [], overrideProblems: [], offCampus: [],
    floors: {
      rule: 'floor range of a building = [1 - basementLevels, levels]; estimated levels are raised to the highest registrar room floor, tagged/overridden levels are not (conflict); basementLevels = 1 - lowest room floor',
      roomsAboveBaseLevels: 0, roomsBelowFloor1: 0, buildingsLevelsRaisedByRooms: 0, buildingsWithBasementLevels: 0, changes: [], conflicts: [],
    },
    doors: { rule: 'door = { entrance: 0 (index into Building.entrances), slot, slots }: the classrooms of one building floor in natural room-number order', withDoor: 0, floorsWithDoors: 0, maxDoorsOnOneFloor: 0 },
    levelsAudit: { zoneBuildingsBySource: {}, classroomBuildingsBySource: {}, heightEstimatedClassroomBuildings: [] },
    buildingsWithCode: 0,
    coverage: checkPlacement({ generatedAt: '', sources: [], classrooms: [] }, []).stats,
    problems: [],
  };
  for (const c of classrooms) { delete c.osmBuildingId; delete c.offCampusId; delete c.door; }
  if (!existsSync(INDEX_FILE) || !existsSync(ZONE_FILE)) {
    stats.unmatchedRooms = classrooms.length;
    stats.unmatchedCodes = [...new Set(classrooms.map((c) => c.buildingCode))].sort();
    const cov = checkPlacement({ generatedAt: '', sources: [], classrooms }, []);
    stats.coverage = cov.stats; stats.problems = cov.problems;
    return { stats, offCampus: [] };
  }
  const raw: unknown = JSON.parse(await readFile(INDEX_FILE, 'utf8'));
  const list = (Array.isArray(raw) ? raw : (raw as { buildings?: unknown }).buildings ?? []) as BaseEntry[];
  const index = list.filter((b) => b && typeof b.id === 'string' && typeof b.name === 'string');
  const zone = JSON.parse(await readFile(ZONE_FILE, 'utf8')) as Zone;
  const zoneById = new Map<string, Building>(zone.buildings.map((b) => [b.id, b]));
  stats.indexPresent = true; stats.zonePresent = true;
  stats.indexBuildings = index.length;

  // back to the base storey data, so that the result does not depend on earlier runs
  for (const e of index) {
    const b = zoneById.get(e.id);
    if (!b || e.levels == null) continue;
    b.levels = e.levels;
    if (e.levelsSource) b.levelsSource = e.levelsSource; else delete b.levelsSource;
    if (e.height != null) b.height = e.height;
    if (e.basementLevels) b.basementLevels = e.basementLevels; else delete b.basementLevels;
  }

  const overrides = loadClassroomOverrides();
  for (const [code, o] of Object.entries(overrides.codes)) {
    if (o.osmId && !zoneById.has(o.osmId)) stats.overrideProblems.push(`codes.${code}: ${o.osmId} is not a building of zone ucla`);
  }
  overrides.rooms.forEach((r, i) => { if (!zoneById.has(r.osmId)) stats.overrideProblems.push(`rooms[${i}] (${r.code}): ${r.osmId} is not a building of zone ucla`); });
  const offCampus = await buildOffCampusSites(overrides.codes, OFFCAMPUS_RAW);
  const file = { offCampus };

  // -- building
  const matcher = createBuildingMatcher(index);
  const unmatched = new Set<string>();
  const usedCodeOverrides = new Set<string>();
  for (const c of classrooms) {
    const p = resolvePlacement(c, matcher, overrides);
    const res = (stats.resolution[c.buildingCode] ??= { rooms: 0, buildings: {}, methods: [] });
    res.rooms++;
    if (!p) { stats.unmatchedRooms++; unmatched.add(c.buildingCode); continue; }
    if (p.osmBuildingId) c.osmBuildingId = p.osmBuildingId; else c.offCampusId = p.offCampusId;
    stats.matchedRooms++;
    stats.byMethod[p.method] = (stats.byMethod[p.method] ?? 0) + 1;
    const b = buildingOf(c, zoneById, file);
    const label = c.osmBuildingId ? `${c.osmBuildingId} ${b?.name ?? ''}`.trim() : `${c.offCampusId} (${b?.id ?? '?'}) ${b?.name ?? ''}`.trim();
    res.buildings[label] = (res.buildings[label] ?? 0) + 1;
    const how = (p.matched ? `${p.method}: "${p.matched}"` : p.method) + (p.part ? ` (named building:part ${p.part}, placed in its outline)` : '');
    if (!res.methods.includes(how)) res.methods.push(how);
    if (p.method.startsWith('override:code')) usedCodeOverrides.add(c.buildingCode);
    const prev = stats.matchedCodes[c.buildingCode];
    if (!prev) stats.matchedCodes[c.buildingCode] = label;
    else if (!prev.split(' | ').includes(label)) stats.matchedCodes[c.buildingCode] = `${prev} | ${label}`;
  }
  for (const code of usedCodeOverrides) {
    const o = overrides.codes[code];
    stats.resolution[code].justification = o.why; stats.resolution[code].source = o.source;
  }
  for (const r of overrides.rooms) {
    const res = stats.resolution[r.code];
    if (res?.methods.some((m) => m.startsWith('override:room'))) { res.justification = r.why; res.source = r.source; }
  }
  stats.unmatchedCodes = [...unmatched].sort();
  stats.byMethod = Object.fromEntries(Object.entries(stats.byMethod).sort((a, b) => a[0].localeCompare(b[0])));
  stats.resolution = Object.fromEntries(Object.entries(stats.resolution).sort((a, b) => a[0].localeCompare(b[0])));
  stats.matchedCodes = Object.fromEntries(Object.entries(stats.matchedCodes).sort((a, b) => a[0].localeCompare(b[0])));
  stats.offCampus = offCampus.map((s) => ({ id: s.id, name: s.name, address: s.address, osmId: s.building.id, rooms: classrooms.filter((c) => c.offCampusId === s.id).length }));

  // -- position assertions for names that are ambiguous around Westwood
  const unproject = (p: [number, number]) => ({
    lat: zone.origin.lat - p[1] / 110540,
    lon: zone.origin.lon + p[0] / (Math.cos((zone.origin.lat * Math.PI) / 180) * 111320),
  });
  for (const [code, e] of Object.entries(overrides.expect)) {
    const ids = [...new Set(classrooms.filter((c) => c.buildingCode === code).map((c) => c.osmBuildingId ?? c.offCampusId ?? '(unplaced)'))];
    const b = ids.length === 1 ? zoneById.get(ids[0]) : undefined;
    const d = b ? metresBetween(unproject(b.centroid), e) : Infinity;
    const ok = !!b && (!e.osmId || e.osmId === b.id) && d <= e.maxMeters;
    stats.expectations.push({ code, ok, detail: b ? `${b.id} ${b.name ?? ''} is ${Math.round(d)} m from the reference point (limit ${e.maxMeters} m)` : `rooms placed in: ${ids.join(', ') || 'nothing'}` });
    if (!ok) stats.overrideProblems.push(`expect.${code} failed`);
  }

  // -- floors: registrar room evidence on the buildings (zone + off-campus)
  const allBuildings = [...zone.buildings, ...offCampus.map((s) => s.building)];
  const floors = floorsByBuilding(classrooms, file);
  for (const c of classrooms) {
    const b = buildingOf(c, zoneById, file);
    if (!b) continue;
    if (c.floor > b.levels) stats.floors.roomsAboveBaseLevels++;
    if (c.floor < 1) stats.floors.roomsBelowFloor1++;
  }
  const ev = applyFloorEvidence(allBuildings, floors);
  stats.floors.changes = ev.changes; stats.floors.conflicts = ev.conflicts;
  stats.floors.buildingsLevelsRaisedByRooms = ev.changes.filter((c) => c.levels).length;
  stats.floors.buildingsWithBasementLevels = allBuildings.filter((b) => floors.has(b.id) && (b.basementLevels ?? 0) > 0).length;
  stats.buildingsWithCode = assignBuildingCodes(zone.buildings, classrooms);

  const count = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
  for (const b of zone.buildings) {
    if (b.kind !== 'part') count(stats.levelsAudit.zoneBuildingsBySource, b.levelsSource ?? 'unknown');
    const fl = floors.get(b.id);
    if (!fl) continue;
    count(stats.levelsAudit.classroomBuildingsBySource, b.levelsSource ?? 'unknown');
    if (b.levelsSource === 'height') {
      stats.levelsAudit.heightEstimatedClassroomBuildings.push({ id: b.id, ...(b.name ? { name: b.name } : {}), height: b.height, levels: b.levels, highestRoomFloor: Math.max(...fl) });
    }
  }
  stats.levelsAudit.heightEstimatedClassroomBuildings.sort((a, b) => b.levels - a.levels || a.id.localeCompare(b.id));

  // -- doors
  assignDoors(classrooms, (c) => buildingOf(c, zoneById, file));
  stats.doors.withDoor = classrooms.filter((c) => c.door).length;
  stats.doors.floorsWithDoors = classrooms.filter((c) => c.door?.slot === 0).length;
  stats.doors.maxDoorsOnOneFloor = Math.max(0, ...classrooms.map((c) => c.door?.slots ?? 0));

  // -- coverage (same check as tools/src/placement.test.ts)
  const cov = checkPlacement({ generatedAt: '', sources: [], classrooms, offCampus }, zone.buildings);
  stats.coverage = cov.stats;
  stats.problems = [...stats.overrideProblems, ...ev.conflicts, ...cov.problems];

  zone.buildings = zone.buildings.map(orderBuilding);
  for (const s of offCampus) s.building = orderBuilding(s.building);
  writeFileAtomic(ZONE_FILE, JSON.stringify(zone));
  return { stats, offCampus };
}

export function printPlacement(stats: PlacementStats | undefined): void {
  if (!stats) { console.log(`placement: ${path.relative(ROOT, OUT_FILE)} not found - nothing to place`); return; }
  if (!stats.indexPresent) {
    console.log(`placement: ${path.relative(ROOT, INDEX_FILE)} / ${path.relative(ROOT, ZONE_FILE)} not found - rooms left unplaced (run "npm run osm")`);
    return;
  }
  const c = stats.coverage;
  console.log(`placement: index has ${stats.indexBuildings} entries; rooms matched ${stats.matchedRooms}, unmatched ${stats.unmatchedRooms}`);
  console.log(`placement: codes matched ${Object.keys(stats.matchedCodes).length}, unmatched ${stats.unmatchedCodes.length}: ${stats.unmatchedCodes.join(', ') || '-'}`);
  console.log(`placement: by method ${Object.entries(stats.byMethod).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  console.log(`floors: ${stats.floors.roomsAboveBaseLevels} rooms above their building's base storey count, ${stats.floors.roomsBelowFloor1} rooms below floor 1; room evidence raised levels of ${stats.floors.buildingsLevelsRaisedByRooms} buildings, ${stats.floors.buildingsWithBasementLevels} buildings have basement levels; ${stats.floors.conflicts.length} conflicts`);
  console.log(`coverage: ${c.placed}/${c.classrooms} classrooms placed (${c.coveragePercent}%): building ${c.withBuilding}, floor in range ${c.withFloorInRange}, door ${c.withDoor}; on campus ${c.onCampus}, off campus ${c.offCampus}; ${c.distinctBuildings} buildings`);
  for (const p of stats.problems.slice(0, 40)) console.log(`  ! ${p}`);
  if (stats.problems.length) process.exitCode = 1;
}

/** Stable key order for the published file. */
export function orderClassroom(c: Classroom): Classroom {
  return {
    id: c.id, buildingCode: c.buildingCode, buildingName: c.buildingName, room: c.room, floor: c.floor,
    ...(c.capacity !== undefined ? { capacity: c.capacity } : {}),
    ...(c.type ? { type: c.type } : {}),
    features: c.features, photos: c.photos,
    ...(c.sourceUrl ? { sourceUrl: c.sourceUrl } : {}),
    generalAssignment: c.generalAssignment,
    ...(c.osmBuildingId ? { osmBuildingId: c.osmBuildingId } : {}),
    ...(c.offCampusId ? { offCampusId: c.offCampusId } : {}),
    ...(c.door ? { door: c.door } : {}),
  };
}

export async function writeClassroomFile(file: ClassroomFile): Promise<void> {
  await mkdir(path.dirname(OUT_FILE), { recursive: true });
  writeFileAtomic(OUT_FILE, JSON.stringify(file, null, 1) + '\n');
}

/**
 * Re-place the already published world/classrooms.json (no scraping): everything else in the file (photos,
 * features, capacities) is kept. Also refreshes the placement part of data/classrooms-report.json.
 * Returns undefined when there is no published file yet.
 */
export async function placePublishedClassrooms(): Promise<PlacementStats | undefined> {
  if (!existsSync(OUT_FILE)) return undefined;
  const file = JSON.parse(await readFile(OUT_FILE, 'utf8')) as ClassroomFile;
  // the floor is re-derived so that changes to the floor heuristic apply without a re-scrape
  for (const c of file.classrooms) c.floor = deriveFloor(c.room, c.buildingCode);
  const { stats, offCampus } = await applyPlacement(file.classrooms);
  await writeClassroomFile({
    generatedAt: file.generatedAt, sources: file.sources, classrooms: file.classrooms.map(orderClassroom),
    ...(offCampus.length ? { offCampus } : {}),
  });
  if (existsSync(REPORT_FILE)) {
    const rep = JSON.parse(await readFile(REPORT_FILE, 'utf8'));
    rep.coverage = stats.coverage;
    rep.match = stats;
    await writeFile(REPORT_FILE, JSON.stringify(rep, null, 2) + '\n');
  }
  return stats;
}
