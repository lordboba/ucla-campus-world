// OSM world pipeline: downloads (tiled, cached) raw OSM XML and writes
//   client/public/world/ucla.json, rosebowl.json, jrs.json            (Zone, see shared/types.ts)
//   data/buildings-index.json                                         (named UCLA buildings for the classroom matcher)
// Run: npm run osm   (raw tiles are cached in data/raw/osm; delete that directory to refetch)
//
// Storey counts: building:levels tag, else estimated from the height tag, else the kind default; then the
// documented rows of data/building-overrides.json. These base values are also stored in the index.
// When world/classrooms.json already exists the placement step (placement.ts) runs at the end, so that
// re-running only this pipeline never leaves a classroom without building / floor / door.
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileAtomic } from './atomic.ts';
import { areaKind, buildZone, validateZone, type ZoneConfig } from './osm-build.ts';
import { fetchBBox, fetchRelationFull, fetchStats, type OsmData } from './osm-fetch.ts';
import { loadBuildingOverrides } from './overrides.ts';
import { placePublishedClassrooms, printPlacement } from './placement.ts';
import { orderBuilding } from './placement-lib.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const RAW_DIR = join(ROOT, 'data/raw/osm');
const WORLD_DIR = join(ROOT, 'client/public/world');

// Jackie Robinson Stadium: the spectator entrance is behind home plate (south side); it is reached from parking
// Lot 15 (OSM way/807732518) by the footway way/1270229165. Spawn = east end of that footway on the Lot 15 side;
// the synthetic shuttle stop stands in the south corner of Lot 15 beside Constitution Avenue (OSM has no bus stop here).
const JRS_SPAWN_HINT = { lat: 34.05857, lon: -118.45867 };
const JRS_STOP = { lat: 34.05824, lon: -118.45862 };

export const ZONES: ZoneConfig[] = [
  {
    id: 'ucla',
    name: 'UCLA',
    bbox: { minLon: -118.456, minLat: 34.06, maxLon: -118.437, maxLat: 34.079 },
    origin: { lat: 34.071, lon: -118.444 },
    spawnNames: [/^(the )?bruin bear$/i, /^the bruin$/i, /^bruin plaza$/i],
    // origin/main proposes spawning on the Royce quad at Powell instead: spawnHint { lat: 34.072067, lon: -118.442178 } (open question)
    spawnHint: { lat: 34.07098, lon: -118.44502 },
    // Soft southern edge of the playable world: z = 1000 is just south of Weyburn Avenue where it passes the Fox
    // Westwood Village Theater (way/425181752, southern tip z = 952.5; Weyburn runs at z 930..995 there, only its
    // far west / east ends bend further south). The rest of Westwood Village down to the bbox edge (z ~ 1216)
    // stays in the file as context only; the client gently turns players back at this line.
    softBounds: { maxZ: 1000 },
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
  {
    // Jackie Robinson Stadium (UCLA baseball; OSM way/232920641, pitch 'Steele Field' way/232920643) on the VA West
    // Los Angeles grounds west of the I-405. A deliberately tight ~450 m x 450 m box centred on the ballpark:
    // the surrounding VA campus / Brentwood houses are context only (no interiors, no quests).
    id: 'jrs',
    name: 'Jackie Robinson Stadium',
    bbox: { minLon: -118.4617, minLat: 34.0572, maxLon: -118.4569, maxLat: 34.0613 },
    origin: { lat: 34.0592, lon: -118.4593 }, // infield of Steele Field
    spawnNames: [],
    spawnHint: JRS_SPAWN_HINT,
    fallbackStop: {
      id: 'synthetic/jrs-shuttle',
      name: 'Jackie Robinson Stadium (Game Day Shuttle)',
      at: JRS_STOP,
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
    const buildingOverrides = loadBuildingOverrides(undefined, cfg.id);
    const { zone, index, stats } = buildZone(cfg, data, { buildingOverrides });
    if (stats.overridesUnused.length) {
      console.error(`[osm] ${cfg.id}: building overrides for unknown ids: ${stats.overridesUnused.join(', ')}`);
      process.exitCode = 1;
    }
    const problems = validateZone(zone);
    if (problems.length) {
      console.error(`[osm] ${cfg.id}: ${problems.length} validation problems`);
      for (const p of problems.slice(0, 30)) console.error('   ' + p);
      process.exitCode = 1;
    }
    zone.buildings = zone.buildings.map(orderBuilding);
    const file = join(WORLD_DIR, `${cfg.id}.json`);
    writeFileAtomic(file, JSON.stringify(zone));
    const bytes = statSync(file).size;
    log(`[osm] wrote ${file} (${(bytes / 1024).toFixed(0)} kB)`);
    summary[cfg.id] = { ...stats, bytes, bounds: zone.bounds, spawn: zone.spawn };
    if (cfg.id === 'ucla') {
      const idxFile = join(ROOT, 'data/buildings-index.json');
      writeFileAtomic(idxFile, JSON.stringify(index, null, 1));
      log(`[osm] wrote ${idxFile} (${index.length} named buildings)`);
    }
  }
  log(JSON.stringify(summary, null, 1));
  // world/ucla.json was rebuilt from scratch: put the classroom placement (floors, codes, doors) back
  const placed = await placePublishedClassrooms();
  if (placed) printPlacement(placed);
  log(`[osm] requests: ${fetchStats.network} network, ${fetchStats.cached} from cache`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err); process.exit(1); });
}
