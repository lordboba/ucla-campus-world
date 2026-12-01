// Exterior stairs pipeline. Reads the raw OSM tiles cached by `npm run osm` (no network) and the published zone
// files, and writes client/public/world/stairs.json (StairFile, see shared/types.ts): every highway=steps way with
// the stair tags OSM records for it, verbatim, plus per-zone tag coverage counts.
// Run: npm run stairs   (after `npm run osm`). A zone whose raw tiles are not cached keeps its previous entries.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StairFile, StairWay } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { ATTRIBUTION } from './osm-build.ts';
import { ZONES } from './osm.ts';
import { loadCachedOsm } from './pois-lib.ts';
import { RAW_DIR, WORLD_DIR, readZone } from './pois.ts';
import { buildStairs, stairCoverage, validateStairs } from './stairs-lib.ts';

import { STAIRS_FILE } from './stairs-paths.ts';

function main() {
  const prev: StairFile | null = existsSync(STAIRS_FILE) ? JSON.parse(readFileSync(STAIRS_FILE, 'utf8')) : null;
  const stairs: StairWay[] = [];
  const coverage: StairFile['coverage'] = {};
  let problems = 0;
  for (const cfg of ZONES) {
    const data = loadCachedOsm(cfg, RAW_DIR);
    if (!data) {
      const kept = prev?.stairs.filter(s => s.zone === cfg.id) ?? [];
      console.warn(`[stairs] ${cfg.id}: raw OSM tiles not cached, keeping ${kept.length} previous entries`);
      stairs.push(...kept);
      if (prev?.coverage[cfg.id]) coverage[cfg.id] = prev.coverage[cfg.id];
      continue;
    }
    const zone = readZone(cfg.id);
    const built = buildStairs(cfg.id, data, zone);
    for (const p of validateStairs(built, zone)) { console.error('   ' + p); problems++; }
    stairs.push(...built);
    coverage[cfg.id] = stairCoverage(built);
    console.log(`[stairs] ${cfg.id}: ${built.length} steps ways, ${built.filter(s => s.buildingId).length} inside a building outline`);
    console.log(`         coverage ${JSON.stringify(coverage[cfg.id])}`);
  }
  if (problems) process.exitCode = 1;
  const body = { attribution: ATTRIBUTION, coverage, stairs };
  let generatedAt = new Date().toISOString();
  if (prev) { const { generatedAt: g, ...rest } = prev; if (JSON.stringify(rest) === JSON.stringify(body)) generatedAt = g; }
  writeFileAtomic(STAIRS_FILE, JSON.stringify({ generatedAt, ...body } satisfies StairFile));
  console.log(`[stairs] wrote ${STAIRS_FILE} (${stairs.length} ways)`);
}

if (process.argv[1]?.endsWith("stairs.ts")) main();
