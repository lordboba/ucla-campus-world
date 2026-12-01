// Courtyards pipeline. Reads world/<zone>.json, the cached raw OSM (`npm run osm`), data/courtyard-overrides.json
// and the UCLA campus-plants database (data/greenery/sources/campus_plants.csv), and writes
// client/public/world/courtyards.json (CourtyardFile, see shared/types.ts). Run: npm run courtyards
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Courtyard, CourtyardFile } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { buildCourtyards, parsePlantsCsv, validateCourtyards, type CourtyardOverride } from './courtyards-lib.ts';
import { ATTRIBUTION } from './osm-build.ts';
import { ZONES } from './osm.ts';
import { loadCachedOsm } from './pois-lib.ts';
import { RAW_DIR, ROOT, WORLD_DIR, readZone } from './pois.ts';

export const COURTYARDS_FILE = join(WORLD_DIR, 'courtyards.json');
export const OVERRIDES_FILE = join(ROOT, 'data/courtyard-overrides.json');
export const PLANTS_FILE = join(ROOT, 'data/greenery/sources/campus_plants.csv');

export function loadOverrides(): CourtyardOverride[] {
  return (JSON.parse(readFileSync(OVERRIDES_FILE, 'utf8')) as { courtyards: CourtyardOverride[] }).courtyards;
}

function main() {
  const prev: CourtyardFile | null = existsSync(COURTYARDS_FILE) ? JSON.parse(readFileSync(COURTYARDS_FILE, 'utf8')) : null;
  const overrides = loadOverrides();
  const plants = parsePlantsCsv(readFileSync(PLANTS_FILE, 'utf8'));
  const all: Courtyard[] = [];
  let problems = 0;
  for (const cfg of ZONES) {
    const data = loadCachedOsm(cfg, RAW_DIR);
    if (!data) { const kept = prev?.courtyards.filter((c) => c.zone === cfg.id) ?? []; console.warn(`[courtyards] ${cfg.id}: raw OSM not cached, keeping ${kept.length}`); all.push(...kept); continue; }
    const zone = readZone(cfg.id);
    const cs = buildCourtyards({ zoneId: cfg.id, zone, data, overrides: cfg.id === 'ucla' ? overrides : [], plants: cfg.id === 'ucla' ? plants : [] });
    for (const p of validateCourtyards(cs, zone)) { console.error('   ' + p); problems++; }
    all.push(...cs);
    const n = (f: (c: Courtyard) => boolean) => cs.filter(f).length;
    console.log(`[courtyards] ${cfg.id}: ${cs.length} (${n((c) => c.kind === 'hole')} holes, ${n((c) => c.kind === 'enclosed')} enclosed, ${n((c) => c.kind === 'cut')} cut); access: ${n((c) => c.passages.length > 0)} passage, ${n((c) => c.openPaths.length > 0)} open path, ${n((c) => c.doors.length > 0)} door, ${n((c) => !c.passages.length && !c.openPaths.length && !c.doors.length)} none`);
  }
  if (problems) process.exitCode = 1;
  all.sort((a, b) => (a.id < b.id ? -1 : 1));
  const body = { attribution: ATTRIBUTION, courtyards: all };
  let generatedAt = new Date().toISOString();
  if (prev) { const { generatedAt: g, ...rest } = prev; if (JSON.stringify(rest) === JSON.stringify(body)) generatedAt = g; }
  writeFileAtomic(COURTYARDS_FILE, JSON.stringify({ generatedAt, ...body } satisfies CourtyardFile));
  console.log(`[courtyards] wrote ${COURTYARDS_FILE}`);
}

if (process.argv[1]?.endsWith('courtyards.ts')) main();
