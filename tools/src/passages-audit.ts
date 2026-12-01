// Coverage audit of archways, passages, arcades, tunnels and bridges in the campus OSM data and what the game does
// with each (world/passages.json, the POI layer's footbridges, the explorable tunnels.json layer).
// Run: npx tsx src/passages-audit.ts [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PassageFile, TunnelFile, XZ } from '../../shared/types.ts';
import { ZONES } from './osm.ts';
import { pointInRing, project } from './osm-geo.ts';
import { passageKind } from './passages-lib.ts';
import { PASSAGES_FILE } from './passages.ts';
import { loadCachedOsm } from './pois-lib.ts';
import { RAW_DIR, WORLD_DIR, readZone } from './pois.ts';

const cfg = ZONES[0];
const data = loadCachedOsm(cfg, RAW_DIR);
if (!data) throw new Error('raw OSM not cached: npm run osm');
const zone = readZone('ucla');
const pf: PassageFile = JSON.parse(readFileSync(PASSAGES_FILE, 'utf8'));
const tunnels: TunnelFile = JSON.parse(readFileSync(join(WORLD_DIR, 'tunnels.json'), 'utf8'));
const pois = JSON.parse(readFileSync(join(WORLD_DIR, 'pois.json'), 'utf8')) as { pois: { id: string; kind: string }[] };
const built = new Map(pf.passages.flatMap((p) => p.osmIds.map((id) => [id, p] as const)));
const inTunnelGraph = new Set(tunnels.segments.flatMap((s) => (s.osmId ? [s.osmId] : [])));
const poiBridge = new Set(pois.pois.filter((p) => p.kind === 'bridge').map((p) => p.id));
const lineOf = (nodes: string[]): XZ[] => nodes.map((n) => data.nodes.get(n)).filter((n): n is NonNullable<typeof n> => !!n).map((n) => project(n.lat, n.lon, zone.origin));
const within = (p: XZ) => zone.buildings.filter((b) => b.kind !== 'part' && pointInRing(p, b.footprint)).map((b) => b.name ?? b.id);

type Row = { id: string; type: string; name?: string; tags: string; mid: XZ; buildings: string[]; game: string };
const rows: Row[] = [];
for (const w of data.ways.values()) {
  const t = w.tags;
  if (!t.highway && t.man_made !== 'bridge' && t.building !== 'arch' && t.historic !== 'gate') continue;
  const k = passageKind(t);
  const underground = !!t.highway && (t.tunnel === 'yes' || t.tunnel === 'culvert' || Number(t.layer) < 0) && !k;
  const bridge = (!!t.highway && !!t.bridge && t.bridge !== 'no') || t.man_made === 'bridge';
  const arch = t.building === 'arch' || t.historic === 'gate' || /\barch(way)?\b/i.test(t.name ?? '');
  if (!k && !underground && !bridge && !arch) continue;
  const l = lineOf(w.nodes); if (l.length < 2) continue;
  const mid = l[Math.floor(l.length / 2)];
  const id = `way/${w.id}`;
  const p = built.get(id);
  let type: string, game: string;
  if (k === 'passage') { type = 'building passage'; game = p ? `OPEN: cut through ${p.buildingIds.join(', ')} (${p.width} m x ${p.clearance} m, width ${p.widthSource}, clearance ${p.clearanceSource})${p.modelled ? `; landmark model draws ${p.modelled.join(', ')} (collision opened only)` : ''}` : 'not inside any building outline: open ground already'; }
  else if (k === 'covered') { type = `covered walk (covered=${t.covered ?? t.arcade})`; game = p ? `OPEN arcade: cut through ${p.buildingIds.join(', ')} (${p.width} x ${p.clearance} m)` : 'free-standing canopy / outside outlines: open ground (no canopy drawn)'; }
  else if (underground) { type = `underground / tunnel (${t.tunnel ? `tunnel=${t.tunnel}` : ''} ${t.layer ? `layer=${t.layer}` : ''})`.trim(); game = p ? `OPEN underpass: ${p.name}` : inTunnelGraph.has(id) ? 'in the explorable tunnel level (tunnels.json, source osm)' : 'not drawn (the zone pipeline drops tunnel / layer<0 ways)'; }
  else if (bridge) { type = `bridge (${t.highway ?? t.man_made}${t.layer ? ` layer=${t.layer}` : ''})`; game = pf.onStructure.includes(id) ? 'on the Strathmore underpass deck: not drawn at grade' : poiBridge.has(id) ? 'POI layer footbridge: deck + railings between the ground at its ends' : 'not drawn as a bridge (road bridges are drawn as roads; or merged / outside the zone)'; }
  else { type = 'arch / gate'; game = 'see notes'; }
  rows.push({ id, type, ...(t.name ? { name: t.name } : {}), tags: Object.entries(t).filter(([key]) => /tunnel|covered|layer|bridge|width|maxheight|level|lanes|highway/.test(key)).map(([a, b]) => `${a}=${b}`).join(' '), mid: [Math.round(mid[0]), Math.round(mid[1])], buildings: within(mid), game });
}
rows.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.id < b.id ? -1 : 1));
const count: Record<string, number> = {};
for (const r of rows) { const key = r.type.replace(/\s*\(.*$/, ''); count[key] = (count[key] ?? 0) + 1; }
console.log('[passages-audit] ucla:', count);
console.log('  named arches / gates mapped in OSM: none (no building=arch / historic=gate / *arch* names; "Bel Air West Gate" is an area, not a gate structure)');
console.log('  TUNNEL CANDIDATES (walk/drive-through ways players would expect at street level):');
for (const r of rows.filter((x) => x.type.startsWith('underground') && /unclassified|tertiary|residential|service|footway|path/.test(x.tags))) console.log(`    ${r.id} ${r.name ?? ''} [${r.tags}] at ${r.mid}: ${r.game}`);
for (const r of rows) console.log(`  ${r.type.padEnd(34)} ${r.id.padEnd(16)} ${(r.name ?? '').padEnd(24)} ${r.buildings.join('; ').slice(0, 40).padEnd(40)} ${r.game}`);
const out = process.argv.indexOf('--json');
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ counts: count, rows }, null, 1));
