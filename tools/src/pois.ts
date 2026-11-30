// Points-of-interest pipeline. Reads the raw OSM tiles cached by `npm run osm` (no network) and the published
// zone files, and writes
//   client/public/world/pois.json   (PoiFile, see shared/types.ts)
//   data/osm-named-audit.json       (every named OSM element: how the game data represents it, or why it is excluded)
// Run: npm run pois   (after `npm run osm`; re-run whenever the zone files are regenerated)
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Poi, PoiFile, Zone } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { ATTRIBUTION } from './osm-build.ts';
import { ZONES } from './osm.ts';
import {
  BOLLARD_CAP_PER_ZONE, EXCLUSION_REASONS, SYNTHETIC_POIS, auditNamed, buildPois, compareIds, countAudit, landmarkStatus,
  loadCachedOsm, validatePois, type AuditEntry,
} from './pois-lib.ts';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const RAW_DIR = join(ROOT, 'data/raw/osm');
export const WORLD_DIR = join(ROOT, 'client/public/world');
export const POIS_FILE = join(WORLD_DIR, 'pois.json');
export const AUDIT_FILE = join(ROOT, 'data/osm-named-audit.json');

export const readZone = (id: string): Zone => JSON.parse(readFileSync(join(WORLD_DIR, `${id}.json`), 'utf8'));

/** Keep the previous generatedAt when nothing else changed, so re-runs are byte-identical. */
function stamp<T extends { generatedAt: string }>(file: string, body: Omit<T, 'generatedAt'>): T {
  const now = new Date().toISOString();
  if (existsSync(file)) {
    try {
      const old = JSON.parse(readFileSync(file, 'utf8'));
      const { generatedAt, ...rest } = old;
      if (typeof generatedAt === 'string' && JSON.stringify(rest) === JSON.stringify(body)) return { generatedAt, ...body } as T;
    } catch { /* rewrite */ }
  }
  return { generatedAt: now, ...body } as T;
}

function main() {
  const pois: Poi[] = [];
  const entries: AuditEntry[] = [];
  const caps: Record<string, unknown> = {};
  const zones: Record<string, Zone> = {};
  const fallback: string[] = [];
  const loaded = ZONES.map(cfg => ({ cfg, data: loadCachedOsm(cfg, RAW_DIR) }));
  for (const { cfg, data } of loaded) {
    if (!data) throw new Error(`[pois] raw OSM tiles for zone ${cfg.id} are not cached in ${RAW_DIR}; run "npm run osm" first`);
    const zone = zones[cfg.id] = readZone(cfg.id);
    const built = buildPois(cfg, data, zone);
    pois.push(...built.pois);
    fallback.push(...built.stats.fallbackOther);
    caps[cfg.id] = { unnamedBollardCap: BOLLARD_CAP_PER_ZONE, bollardsDropped: built.stats.bollardsDropped };
    entries.push(...auditNamed(cfg, data, zone, built.pois));
    console.log(`[pois] ${cfg.id}: ${built.pois.length} POIs (${built.pois.filter(p => p.name).length} named), synthetic: ${built.stats.activeSynthetic.join(', ') || 'none'}`);
  }
  pois.sort((a, b) => compareIds(a.id, b.id));

  const problems = validatePois(pois, zones);
  if (problems.length) {
    console.error(`[pois] ${problems.length} validation problems`);
    for (const p of problems.slice(0, 30)) console.error('   ' + p);
    process.exitCode = 1;
  }

  mkdirSync(WORLD_DIR, { recursive: true });
  const file = stamp<PoiFile>(POIS_FILE, { attribution: ATTRIBUTION, pois });
  writeFileAtomic(POIS_FILE, JSON.stringify(file));

  const kinds: Record<string, Record<string, number>> = {};
  for (const p of pois) { (kinds[p.zone] ??= {})[p.kind] = (kinds[p.zone][p.kind] ?? 0) + 1; }
  for (const z of Object.keys(kinds)) kinds[z] = Object.fromEntries(Object.entries(kinds[z]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));

  const landmarks = landmarkStatus(pois);
  const mergedFrom: Record<string, string[]> = {};
  for (const p of pois) if (p.mergedFrom) mergedFrom[p.id] = p.mergedFrom;
  const unrepresented = entries.filter(e => !e.excluded && !e.rep?.length);
  const audit = stamp<{ generatedAt: string } & Record<string, unknown>>(AUDIT_FILE, {
    about: 'Every OSM element with a name tag in the cached raw tiles of each zone, and how the game data carries it. Written by tools/src/pois.ts.',
    totals: countAudit(entries),
    byZone: Object.fromEntries(ZONES.map(z => [z.id, countAudit(entries.filter(e => e.zone === z.id))])),
    exclusionReasons: EXCLUSION_REASONS,
    unrepresented,
    poiCounts: { total: pois.length, byZone: Object.fromEntries(Object.entries(kinds).map(([z, k]) => [z, Object.values(k).reduce((s, n) => s + n, 0)])), byKind: kinds },
    landmarks,
    missingLandmarks: landmarks.filter(l => !l.poiIds.length).map(l => l.slug),
    syntheticOverrides: SYNTHETIC_POIS.map(s => ({ id: `synthetic/${s.slug}`, landmark: s.landmark, approximate: s.approximate, active: pois.some(p => p.id === `synthetic/${s.slug}`), justification: s.justification, source: s.source })),
    caps,
    fallbackOther: fallback.sort(compareIds),
    mergedFrom,
    entries,
  });
  // readable but compact: one audit entry per line
  const { entries: es, ...head } = audit as unknown as { entries: AuditEntry[] } & Record<string, unknown>;
  const text = JSON.stringify(head, null, 1).replace(/\n}$/, `,\n "entries": [\n${es.map(e => '  ' + JSON.stringify(e)).join(',\n')}\n ]\n}\n`);
  JSON.parse(text);
  writeFileSync(AUDIT_FILE, text);

  console.log(`[pois] wrote ${POIS_FILE} (${(statSync(POIS_FILE).size / 1024).toFixed(0)} kB, ${pois.length} POIs)`);
  console.log(`[pois] wrote ${AUDIT_FILE} (${(statSync(AUDIT_FILE).size / 1024).toFixed(0)} kB)`);
  console.log(JSON.stringify({ kinds, audit: countAudit(entries), missingLandmarks: landmarks.filter(l => !l.poiIds.length).map(l => l.slug) }, null, 1));
  if (unrepresented.length) {
    console.error(`[pois] ${unrepresented.length} named OSM features are neither represented nor excluded:`);
    for (const e of unrepresented) console.error(`   ${e.zone} ${e.id} "${e.name}" (${e.cls})`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
