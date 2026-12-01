// Street furniture pipeline: traffic signals, crossings and stop / give-way signs from the cached raw OSM, per zone.
// Writes client/public/world/street-furniture.json (StreetFurnitureFile, see shared/types.ts). Run: npm run traffic
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StreetFurnitureFile, XZ } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { ATTRIBUTION } from './osm-build.ts';
import { ZONES } from './osm.ts';
import { loadCachedOsm } from './pois-lib.ts';
import { RAW_DIR, WORLD_DIR, readZone } from './pois.ts';
import { buildCrossings, buildIntersections, buildSigns, roadIndex, trafficCoverage } from './traffic-lib.ts';

export const FURNITURE_FILE = join(WORLD_DIR, 'street-furniture.json');

function main() {
  const prev: StreetFurnitureFile | null = existsSync(FURNITURE_FILE) ? JSON.parse(readFileSync(FURNITURE_FILE, 'utf8')) : null;
  const body: Omit<StreetFurnitureFile, 'generatedAt'> = { attribution: ATTRIBUTION, coverage: {}, intersections: [], crossings: [], signs: [] };
  for (const cfg of ZONES) {
    const data = loadCachedOsm(cfg, RAW_DIR);
    if (!data) {
      console.warn(`[traffic] ${cfg.id}: raw OSM not cached, keeping previous entries`);
      if (prev) { body.intersections.push(...prev.intersections.filter((x) => x.zone === cfg.id)); body.crossings.push(...prev.crossings.filter((x) => x.zone === cfg.id)); body.signs.push(...prev.signs.filter((x) => x.zone === cfg.id)); if (prev.coverage[cfg.id]) body.coverage[cfg.id] = prev.coverage[cfg.id]; }
      continue;
    }
    const zone = readZone(cfg.id);
    const b = zone.bounds, inB = (p: XZ) => p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minZ && p[1] <= b.maxZ;
    const ri = roadIndex(data, zone.origin);
    const ints = buildIntersections(cfg.id, data, ri, inB);
    const xs = buildCrossings(cfg.id, data, ri, inB, ints);
    const signs = buildSigns(cfg.id, data, ri, inB);
    body.coverage[cfg.id] = trafficCoverage(data);
    body.intersections.push(...ints); body.crossings.push(...xs); body.signs.push(...signs);
    console.log(`[traffic] ${cfg.id}: ${ints.length} signalised intersections (${ints.reduce((s, i) => s + i.approaches.length, 0)} approaches), ${xs.length} crossings on roads, ${signs.length} signs`);
  }
  let generatedAt = new Date().toISOString();
  if (prev) { const { generatedAt: g, ...rest } = prev; if (JSON.stringify(rest) === JSON.stringify(body)) generatedAt = g; }
  writeFileAtomic(FURNITURE_FILE, JSON.stringify({ generatedAt, ...body } satisfies StreetFurnitureFile));
  console.log(`[traffic] wrote ${FURNITURE_FILE}`);
}

if (process.argv[1]?.endsWith('traffic.ts')) main();
