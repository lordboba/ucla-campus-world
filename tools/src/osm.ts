// OSM world pipeline: downloads (tiled, cached) raw OSM XML and writes
//   client/public/world/ucla.json, client/public/world/rosebowl.json  (Zone, see shared/types.ts)
//   data/buildings-index.json                                         (named UCLA buildings for the classroom matcher)
// Run: npm run osm   (raw tiles are cached in data/raw/osm; delete that directory to refetch)
//
// Storey counts: building:levels tag, else estimated from the height tag, else the kind default; then the
// documented rows of data/building-overrides.json; then - when world/classrooms.json already exists - the
// registrar room evidence (placement-lib.ts applyFloorEvidence), so that re-running only this step never
// leaves a classroom on a floor its building does not have. `npm run classrooms` re-applies the same step.
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { areaKind, buildZone, validateZone, type ZoneConfig } from './osm-build.ts';
import { fetchBBox, fetchRelationFull, fetchStats, type OsmData } from './osm-fetch.ts';
import { loadBuildingOverrides } from './overrides.ts';
import { applyFloorEvidence, assignBuildingCodes, floorsByBuilding } from './placement-lib.ts';
import type { ClassroomFile } from '../../shared/types.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const RAW_DIR = join(ROOT, 'data/raw/osm');
const WORLD_DIR = join(ROOT, 'client/public/world');

export const ZONES: ZoneConfig[] = [
  {
    id: 'ucla',
    name: 'UCLA',
    bbox: { minLon: -118.456, minLat: 34.06, maxLon: -118.437, maxLat: 34.079 },
    origin: { lat: 34.071, lon: -118.444 },
    spawnNames: [/^(the )?bruin bear$/i, /^the bruin$/i, /^bruin plaza$/i],
    spawnHint: { lat: 34.07098, lon: -118.44502 },
  },
  {
    id: 'rosebowl',
    name: 'Rose Bowl',
    bbox: { minLon: -118.1756, minLat: 34.1533, maxLon: -118.1596, maxLat: 34.1693 },
    origin: { lat: 34.1613, lon: -118.1676 },
    spawnNames: [],
    spawnHint: { lat: 34.15985, lon: -118.1676 }, // plaza just outside the stadium's south end
    fallbackStop: {
      id: 'synthetic/rosebowl-shuttle',
      name: 'Rose Bowl Stadium (Game Day Shuttle)',
      at: { lat: 34.15975, lon: -118.1676 },
      radius: 350,
      routes: [],
    },
  },
];

async function completeRelations(data: OsmData, log: (s: string) => void) {
  const todo: string[] = [];
  for (const rel of data.relations.values()) {
    const t = rel.tags;
    if (t.type !== 'multipolygon') continue;
    if (!((t.building && t.building !== 'no') || t['building:part'] || t.leisure === 'stadium' || areaKind(t))) continue;
    if (rel.members.some(m => m.type === 'way' && (!data.ways.has(m.ref) || data.ways.get(m.ref)!.nodes.some(n => !data.nodes.has(n))))) todo.push(rel.id);
  }
  for (const id of todo.slice(0, 40)) {
    const ok = await fetchRelationFull(id, RAW_DIR, data);
    log(`  completed relation/${id}: ${ok ? 'ok' : 'unavailable'}`);
  }
  if (todo.length > 40) log(`  ${todo.length - 40} more incomplete relations left as-is`);
}

async function main() {
  const log = (s: string) => console.log(s);
  mkdirSync(WORLD_DIR, { recursive: true });
  const summary: Record<string, unknown> = {};
  for (const cfg of ZONES) {
    log(`[osm] zone ${cfg.id}: bbox ${Object.values(cfg.bbox).join(',')}`);
    const data = await fetchBBox(cfg.bbox, RAW_DIR, 0.005, log);
    await completeRelations(data, log);
    const buildingOverrides = cfg.id === 'ucla' ? loadBuildingOverrides() : {};
    const { zone, index, stats } = buildZone(cfg, data, { buildingOverrides });
    if (stats.overridesUnused.length) {
      console.error(`[osm] ${cfg.id}: building overrides for unknown ids: ${stats.overridesUnused.join(', ')}`);
      process.exitCode = 1;
    }
    const classroomsFile = join(WORLD_DIR, 'classrooms.json');
    if (cfg.id === 'ucla' && existsSync(classroomsFile)) {
      const cf = JSON.parse(readFileSync(classroomsFile, 'utf8')) as ClassroomFile;
      const ev = applyFloorEvidence(zone.buildings, floorsByBuilding(cf.classrooms));
      const coded = assignBuildingCodes(zone.buildings, cf.classrooms);
      const byId = new Map(zone.buildings.map(b => [b.id, b]));
      for (const e of index) { const b = byId.get(e.id); if (b) { e.levels = b.levels; e.levelsSource = b.levelsSource; } }
      log(`[osm] room evidence from world/classrooms.json: ${ev.changes.length} buildings adjusted, ${ev.conflicts.length} conflicts, ${coded} buildings carry a registrar code`);
      for (const c of ev.conflicts) log(`   ! ${c}`);
    }
    const problems = validateZone(zone);
    if (problems.length) {
      console.error(`[osm] ${cfg.id}: ${problems.length} validation problems`);
      for (const p of problems.slice(0, 30)) console.error('   ' + p);
      process.exitCode = 1;
    }
    const file = join(WORLD_DIR, `${cfg.id}.json`);
    writeFileSync(file, JSON.stringify(zone));
    const bytes = statSync(file).size;
    log(`[osm] wrote ${file} (${(bytes / 1024).toFixed(0)} kB)`);
    summary[cfg.id] = { ...stats, bytes, bounds: zone.bounds, spawn: zone.spawn };
    if (cfg.id === 'ucla') {
      const idxFile = join(ROOT, 'data/buildings-index.json');
      writeFileSync(idxFile, JSON.stringify(index, null, 1));
      log(`[osm] wrote ${idxFile} (${index.length} named buildings)`);
    }
  }
  log(JSON.stringify(summary, null, 1));
  log(`[osm] requests: ${fetchStats.network} network, ${fetchStats.cached} from cache`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err); process.exit(1); });
}
