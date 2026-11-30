// Fun-facts pipeline. Reads every data/facts/verified/*.json (fact candidates that passed the independent
// verification pass; data/facts/candidates/ holds the unverified originals and is never published), resolves each
// fact's place and writes
//   client/public/world/facts.json   (FactFile, see shared/types.ts)
//   data/facts/facts-report.json     (how every place was resolved, what was dropped and why, coverage gaps)
// No network. Needs the published zone / classroom / dorm files and, for non-building spots, the raw OSM tiles
// cached by `npm run osm` in data/raw/osm (when that gitignored cache is missing, world/pois.json - which is
// built from the same tiles - and the zone files' named streets / areas supply the named features instead).
// Run: npm run facts   (after osm, classrooms and dorms)
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClassroomFile, DormFile, FactFile, PoiFile, XZ, Zone, ZoneId } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { ZONES } from './osm.ts';
import { r1 } from './osm-geo.ts';
import { loadCachedOsm } from './pois-lib.ts';
import {
  PLACE_OVERRIDES, TARGET_TOTAL, buildFacts, computeGaps, nameKey, namedOsmFeatures, validateFactFile,
  type BuildingIndexEntry, type Candidate, type OsmFeature, type ResolveContext,
} from './facts-lib.ts';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const WORLD_DIR = join(ROOT, 'client/public/world');
export const VERIFIED_DIR = join(ROOT, 'data/facts/verified');
export const RAW_OSM_DIR = join(ROOT, 'data/raw/osm');
export const FACTS_FILE = join(WORLD_DIR, 'facts.json');
export const REPORT_FILE = join(ROOT, 'data/facts/facts-report.json');
const OSM_ATTRIBUTION = 'Place positions: © OpenStreetMap contributors (ODbL)';

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8'));

/** All verified candidates, in a stable order (file name, then position in the file). */
export function loadVerified(dir = VERIFIED_DIR): Candidate[] {
  const out: Candidate[] = [];
  for (const f of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    const list = readJson<Candidate[]>(join(dir, f));
    if (!Array.isArray(list)) throw new Error(`[facts] ${f}: expected an array of facts`);
    for (const c of list) out.push({ ...c, file: f });
  }
  return out;
}

/** Named non-building features of every zone and where they came from ('osm-cache' or 'pois.json'). */
export function loadFeatures(zones: Record<ZoneId, Zone>): { features: OsmFeature[]; source: Record<string, string> } {
  const features: OsmFeature[] = [];
  const source: Record<string, string> = {};
  let pois: PoiFile | undefined;
  for (const cfg of ZONES) {
    const zone = zones[cfg.id];
    // FACTS_NO_OSM_CACHE=1 forces the fallback (used to check that a checkout without data/raw still builds)
    const data = existsSync(RAW_OSM_DIR) && !process.env.FACTS_NO_OSM_CACHE ? loadCachedOsm(cfg, RAW_OSM_DIR) : undefined;
    if (data) {
      features.push(...namedOsmFeatures(data, zone));
      source[cfg.id] = 'osm-cache';
      continue;
    }
    pois ??= existsSync(join(WORLD_DIR, 'pois.json')) ? readJson<PoiFile>(join(WORLD_DIR, 'pois.json')) : undefined;
    if (!pois) throw new Error(`[facts] neither the raw OSM cache (${RAW_OSM_DIR}) nor world/pois.json is available for zone ${cfg.id}; run "npm run osm" first`);
    for (const p of pois.pois) {
      if (p.zone !== cfg.id || !p.name || (p.buildingId && p.buildingId === p.id)) continue;
      features.push({ id: p.id, zone: cfg.id, name: p.name, keys: [nameKey(p.name)], pos: p.pos, kind: p.sub ? `${p.kind}=${p.sub}` : p.kind });
    }
    // named streets, paths and areas of the zone file (pois.json leaves those to the Zone)
    const mid = (pts: XZ[]): XZ => pts[Math.floor(pts.length / 2)];
    for (const l of [...zone.roads, ...zone.paths]) if (l.name && l.points.length) features.push({ id: l.id, zone: cfg.id, name: l.name, keys: [nameKey(l.name)], pos: mid(l.points), kind: `highway=${l.kind}` });
    for (const a of zone.areas) if (a.name && a.ring.length) features.push({ id: a.id, zone: cfg.id, name: a.name, keys: [nameKey(a.name)], pos: [r1(a.ring.reduce((s, p) => s + p[0], 0) / a.ring.length), r1(a.ring.reduce((s, p) => s + p[1], 0) / a.ring.length)], kind: a.kind });
    source[cfg.id] = 'pois.json';
  }
  return { features, source };
}

export function loadContext(): { ctx: ResolveContext; featureSource: Record<string, string> } {
  const zones = Object.fromEntries(ZONES.map(z => [z.id, readJson<Zone>(join(WORLD_DIR, `${z.id}.json`))])) as Record<ZoneId, Zone>;
  const { features, source } = loadFeatures(zones);
  return {
    ctx: {
      zones,
      classrooms: readJson<ClassroomFile>(join(WORLD_DIR, 'classrooms.json')),
      dorms: readJson<DormFile>(join(WORLD_DIR, 'dorms.json')),
      buildingsIndex: readJson<BuildingIndexEntry[]>(join(ROOT, 'data/buildings-index.json')),
      features,
    },
    featureSource: source,
  };
}

/** Keep the previous generatedAt when nothing else changed, so re-runs are byte-identical. */
function stamp<T extends { generatedAt: string }>(file: string, body: Omit<T, 'generatedAt'>): T {
  if (existsSync(file)) {
    try {
      const { generatedAt, ...rest } = readJson<Record<string, unknown>>(file);
      if (typeof generatedAt === 'string' && JSON.stringify(rest) === JSON.stringify(body)) return { generatedAt, ...body } as T;
    } catch { /* rewrite */ }
  }
  return { generatedAt: new Date().toISOString(), ...body } as T;
}

function main() {
  const { ctx, featureSource } = loadContext();
  const candidates = loadVerified();
  const built = buildFacts(candidates, ctx, [OSM_ATTRIBUTION]);
  const problems = validateFactFile(built.file, ctx);
  if (problems.length) {
    console.error(`[facts] ${problems.length} validation problems`);
    for (const p of problems.slice(0, 40)) console.error('   ' + p);
    process.exit(1);
  }
  const gaps = computeGaps(built.file, ctx);
  const byCategory: Record<string, number> = {};
  for (const f of built.file.facts) byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
  const byFile: Record<string, { candidates: number; published: number; dropped: number }> = {};
  const published = new Set(built.file.facts.map(f => f.id));
  for (const c of candidates) {
    const e = byFile[c.file!] ??= { candidates: 0, published: 0, dropped: 0 };
    e.candidates++;
    if (published.has(c.id)) e.published++; else e.dropped++;
  }

  const file = stamp<FactFile>(FACTS_FILE, built.file);
  mkdirSync(dirname(FACTS_FILE), { recursive: true });
  writeFileAtomic(FACTS_FILE, JSON.stringify(file));

  const report = stamp<{ generatedAt: string }>(REPORT_FILE, {
    verifiedCandidates: built.candidates,
    published: built.file.facts.length,
    places: built.file.places.length,
    byCategory: Object.fromEntries(Object.entries(byCategory).sort()),
    legendFacts: built.file.facts.filter(f => f.legend).map(f => f.id),
    byVerifiedFile: byFile,
    namedFeatureSource: featureSource,
    placeOverrides: PLACE_OVERRIDES.map(o => ({ match: String(o.match), zone: o.zone, slug: o.slug, osmName: o.osmName, latLon: o.latLon, anchor: o.anchor, why: o.why })),
    dropped: built.dropped,
    warnings: built.warnings,
    gaps,
    resolutions: built.resolutions,
  } as never);
  writeFileSync(REPORT_FILE, JSON.stringify(report, null, 1) + '\n');

  console.log(`[facts] ${built.candidates} verified candidates -> ${file.facts.length} facts at ${file.places.length} places (${(statSync(FACTS_FILE).size / 1024).toFixed(0)} kB)`);
  console.log(`[facts] by category: ${Object.entries(byCategory).sort().map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`[facts] named features from: ${Object.entries(featureSource).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  for (const d of built.dropped) console.log(`[facts] dropped ${d.id}: ${d.reason}`);
  for (const w of built.warnings) console.log(`[facts] warning ${w}`);
  console.log(`[facts] gaps: ${gaps.dormsWithoutFact.length} dorms without a fact, ${gaps.classroomBuildingsWithoutFact.length} classroom buildings (>= 8 rooms) without a fact, ` +
    `${gaps.landmarksWithoutFact.length} required landmarks without a fact, total ${file.facts.length}/${TARGET_TOTAL}`);
  console.log(`[facts] wrote ${FACTS_FILE} and ${REPORT_FILE}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
