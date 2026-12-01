// Passages pipeline: reads the cached raw OSM, world/<zone>.json, the landmark manifests (which buildings a hand-made
// model draws: only their collision is opened) and data/passage-overrides.json; writes client/public/world/passages.json
// (PassageFile, see shared/types.ts). Run: npm run passages
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PassageFile } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { ATTRIBUTION } from './osm-build.ts';
import { ZONES } from './osm.ts';
import { buildPassages, validatePassages, type PassageBuild, type UnderpassOverride } from './passages-lib.ts';
import { loadCachedOsm } from './pois-lib.ts';
import { loadLidar } from './lidar.ts';
import { RAW_DIR, ROOT, WORLD_DIR, readZone } from './pois.ts';

export const PASSAGES_FILE = join(WORLD_DIR, 'passages.json');
export const PASSAGE_OVERRIDES = join(ROOT, 'data/passage-overrides.json');
const LANDMARKS = join(ROOT, 'client/src/world/landmarks');

export function modelledBuildings(): Set<string> {
  const out = new Set<string>();
  for (const dir of [LANDMARKS, join(LANDMARKS, 'gen')]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (f.endsWith('.json')) { const m = JSON.parse(readFileSync(join(dir, f), 'utf8')); if (m.buildingId) out.add(m.buildingId); }
  }
  return out;
}

function main() {
  const prev: PassageFile | null = existsSync(PASSAGES_FILE) ? JSON.parse(readFileSync(PASSAGES_FILE, 'utf8')) : null;
  const overrides = (JSON.parse(readFileSync(PASSAGE_OVERRIDES, 'utf8')) as { underpasses: UnderpassOverride[] }).underpasses;
  const all: PassageBuild = { passages: [], forms: [], extraBuildings: [], restoredWays: [], onStructure: [] };
  const modelled = modelledBuildings();
  let problems = 0;
  for (const cfg of ZONES) {
    const data = loadCachedOsm(cfg, RAW_DIR);
    if (!data) { console.warn(`[passages] ${cfg.id}: raw OSM not cached, skipped`); continue; }
    const zone = readZone(cfg.id);
    const pb = buildPassages(cfg.id, data, zone, cfg.id === 'ucla' ? overrides : [], modelled, loadLidar(cfg.id));
    for (const p of validatePassages(pb, zone)) { console.error('   ' + p); problems++; }
    all.passages.push(...pb.passages); all.forms.push(...pb.forms); all.extraBuildings.push(...pb.extraBuildings); all.restoredWays.push(...pb.restoredWays); all.onStructure.push(...pb.onStructure);
    const n = (k: string) => pb.passages.filter((p) => p.kind === k).length;
    console.log(`[passages] ${cfg.id}: ${n('passage')} building passages, ${n('arcade')} covered walks, ${n('underpass')} underpasses; ${pb.forms.length} buildings re-formed (${pb.passages.filter((p) => p.modelled).length} on landmark models: collision only)`);
  }
  if (problems) process.exitCode = 1;
  const body = { attribution: ATTRIBUTION, ...all };
  let generatedAt = new Date().toISOString();
  if (prev) { const { generatedAt: g, ...rest } = prev; if (JSON.stringify(rest) === JSON.stringify(body)) generatedAt = g; }
  writeFileAtomic(PASSAGES_FILE, JSON.stringify({ generatedAt, ...body } satisfies PassageFile));
  console.log(`[passages] wrote ${PASSAGES_FILE}`);
}

if (process.argv[1]?.endsWith('passages.ts')) main();
