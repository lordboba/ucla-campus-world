// Underground level: writes client/public/world/tunnels.json (TunnelFile, see shared/types.ts).
// Real part: tunnel-like ways from the cached raw OSM tiles of zone 'ucla' (data/raw/osm, shared with `npm run osm`).
// Procedural part: an imagined utility-tunnel network (see tunnels-lib.ts) - NOT the real UCLA tunnel layout.
// Run: npm run tunnels   (after `npm run osm`; reads client/public/world/ucla.json)
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TunnelFile, Zone } from '../../shared/types.ts';
import { writeFileAtomic } from './atomic.ts';
import { fetchBBox } from './osm-fetch.ts';
import { ZONES } from './osm.ts';
import { buildTunnelFile, extractOsmTunnels, validateTunnels, type BuildResult, type OsmTunnelExtract } from './tunnels-lib.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const RAW_DIR = join(ROOT, 'data/raw/osm');
export const ZONE_FILE = join(ROOT, 'client/public/world/ucla.json');
export const TUNNEL_FILE = join(ROOT, 'client/public/world/tunnels.json');

export function loadZone(): Zone { return JSON.parse(readFileSync(ZONE_FILE, 'utf8')); }

/** Real tunnel-like OSM geometry for zone 'ucla' (uses the tile cache; only hits the network when tiles are missing). */
export async function loadOsmTunnels(zone: Zone, log: (s: string) => void = () => {}): Promise<OsmTunnelExtract> {
  const cfg = ZONES.find(z => z.id === 'ucla')!;
  const data = await fetchBBox(cfg.bbox, RAW_DIR, 0.005, log);
  return extractOsmTunnels(data, zone.origin, zone.bounds);
}

/** generatedAt is passed in so that two runs over the same inputs are byte-identical apart from it. */
export async function generate(generatedAt: string, log: (s: string) => void = () => {}): Promise<BuildResult & { osm: OsmTunnelExtract; zone: Zone }> {
  const zone = loadZone();
  const osm = await loadOsmTunnels(zone, log);
  return { ...buildTunnelFile(zone, osm, generatedAt), osm, zone };
}

export const serialize = (f: TunnelFile) => JSON.stringify(f);

async function main() {
  const { file, stats, osm, zone } = await generate(new Date().toISOString());
  const log = (s: string) => console.log(s);
  const r = osm.report;
  log('[tunnels] OSM tunnel-like tags on ways in the zone: ' + JSON.stringify(r.tagCounts));
  log(`[tunnels] OSM tunnels included (${r.included.length}, ${r.included.reduce((s, w) => s + w.length, 0).toFixed(1)} m):`);
  for (const w of r.included) log(`   ${w.osmId} highway=${w.highway} tunnel=${w.tunnel} layer=${w.layer ?? '-'} ${w.length} m ${w.name ?? ''}`);
  log(`[tunnels] building passages listed (not in graph): ${r.passages}, ${r.passageLength} m`);
  log(`[tunnels] culverts listed (not in graph): ${r.culverts.map(c => `${c.osmId} ${c.name ?? c.waterway} ${c.lengthInZone} m`).join('; ')}`);
  log(`[tunnels] underground buildings: ${r.undergroundBuildings.map(b => `${b.osmId} ${b.name}`).join('; ')}`);
  const reasons: Record<string, number> = {};
  for (const e of r.excluded) reasons[e.reason] = (reasons[e.reason] ?? 0) + 1;
  log('[tunnels] excluded: ' + JSON.stringify(reasons, null, 1));
  if (process.argv.includes('--verbose')) for (const e of r.excluded) log(`   ${e.osmId} ${e.length} m [${e.reason}] ${e.tags}`);

  const proc = file.segments.filter(s => s.source === 'procedural');
  const sum = (xs: { length: number }[]) => xs.reduce((s, x) => s + x.length, 0).toFixed(0);
  const kinds: Record<string, number> = {};
  for (const n of file.nodes) { const k = n.kind === 'access' ? `access:${n.accessKind}` : n.kind; kinds[k] = (kinds[k] ?? 0) + 1; }
  const roles: Record<string, string> = {};
  for (const role of ['trunk', 'lateral', 'spur', 'link']) { const xs = proc.filter(s => s.role === role); roles[role] = `${xs.length} segs / ${sum(xs)} m`; }
  log(`[tunnels] nodes ${file.nodes.length}: ${JSON.stringify(kinds)}`);
  log(`[tunnels] segments ${file.segments.length}: procedural ${proc.length} (${sum(proc)} m) ${JSON.stringify(roles)}, osm ${file.segments.length - proc.length} (${sum(file.segments.filter(s => s.source === 'osm'))} m)`);
  log(`[tunnels] buildings served (${stats.served.length}): ${stats.served.map(s => `${s.name} [${s.id}, ${s.lateral} m]`).join('; ')}`);
  log(`[tunnels] wishlist patterns with no building in ucla.json: ${stats.unmatched.join(', ') || '-'}`);
  log(`[tunnels] matched but too far from every trunk: ${stats.unreachable.join(', ') || '-'}`);
  log(`[tunnels] stamps (${file.stamps.length}): ${file.stamps.map(s => `${s.name} @${s.nodeId}`).join('; ')}`);
  for (const w of stats.warnings) console.warn('[tunnels] WARNING ' + w);
  const problems = validateTunnels(file, zone);
  if (problems.length) {
    for (const p of problems.slice(0, 40)) console.error('[tunnels] PROBLEM ' + p);
    process.exitCode = 1;
  }
  writeFileAtomic(TUNNEL_FILE, serialize(file));
  log(`[tunnels] wrote ${TUNNEL_FILE} (${(statSync(TUNNEL_FILE).size / 1024).toFixed(1)} kB)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err); process.exit(1); });
}
