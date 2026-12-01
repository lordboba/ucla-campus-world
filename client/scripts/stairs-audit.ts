// Coverage audit of the exterior stairs: every OSM highway=steps way of a zone (world/stairs.json) with its
// resolved StairSpec on the REAL terrain the game uses (UCLA lidar terrain file) and the landmark manifests, or the
// reason it is skipped. Defaults are listed per stair (`defaulted`), so tag gaps can be audited / fixed in OSM.
// Run: npx vite-node scripts/stairs-audit.ts [zone] [--json out.json]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { StairFile, ZoneId } from '../../shared/types.ts';
import { coveredWayIds, railSpecs, type ExtStair } from '../src/stairs/adapter.ts';
import { planStairs, type LandmarkCover } from '../src/stairs/plan.ts';
import { Terrain, type TerrainMeta } from '../src/world/terrain.ts';

const WORLD = new URL('../public/world/', import.meta.url);
const LM = new URL('../src/world/landmarks/', import.meta.url);

export function loadLidar(id: string): Terrain | null {
  try {
    const meta = JSON.parse(readFileSync(new URL(`${id}.terrain.json`, WORLD), 'utf8')) as TerrainMeta;
    const bytes = readFileSync(new URL(meta.file, WORLD));
    const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const h = new Float32Array(raw.length);
    for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
    return new Terrain(meta, h);
  } catch { return null; }
}

export function loadManifests(): LandmarkCover[] {
  const out: LandmarkCover[] = [];
  for (const dir of [LM, new URL('gen/', LM)]) {
    let names: string[] = [];
    try { names = readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { continue; }
    for (const n of names) out.push(JSON.parse(readFileSync(new URL(n, dir), 'utf8')));
  }
  return out;
}

export function auditZone(zone: ZoneId) {
  const file = JSON.parse(readFileSync(new URL('stairs.json', WORLD), 'utf8')) as StairFile;
  const terrain = loadLidar(zone);
  const ground = terrain ? (x: number, z: number) => terrain.heightAt(x, z) : () => 0;
  // the exterior layer's flights (world/<zone>.stairs.json) win where they exist: rails only on them
  let ext: ExtStair[] = [];
  try { ext = (JSON.parse(readFileSync(new URL(`${zone}.stairs.json`, WORLD), 'utf8')) as { stairs: ExtStair[] }).stairs; } catch { /* zone without */ }
  const covered = coveredWayIds(ext);
  const rails = railSpecs(ext, file.stairs.filter((w) => w.zone === zone));
  const railRows = rails.map(({ spec, wayId, stairId }) => ({
    id: spec.id, way: wayId, stair: stairId, railing: [spec.railing.left && 'left', spec.railing.centre && 'centre', spec.railing.right && 'right'].filter(Boolean).join('+') || 'none',
    railSource: spec.railing.source, defaulted: spec.defaulted.filter((d) => d !== 'rail-style'), tactile: spec.tactile,
  }));
  const decisions = planStairs({ stairs: file.stairs.filter((w) => !covered.has(w.id)) }, zone, ground, loadManifests());
  const rows = decisions.map(({ way, spec, skip }) => spec ? {
    id: way.id, name: way.name ?? '', built: true,
    from: [+spec.run[0][0].toFixed(1), +spec.y0.toFixed(2), +spec.run[0][1].toFixed(1)],
    to: [+spec.run[spec.run.length - 1][0].toFixed(1), +spec.y1.toFixed(2), +spec.run[spec.run.length - 1][1].toFixed(1)],
    length: +spec.length.toFixed(1), rise: +spec.rise.toFixed(2), steps: spec.steps, riser: +spec.riser.toFixed(3), tread: +spec.tread.toFixed(2),
    flights: spec.flights.length, width: spec.width,
    railing: [spec.railing.left && 'left', spec.railing.centre && 'centre', spec.railing.right && 'right'].filter(Boolean).join('+') || 'none',
    railSource: spec.railing.source, style: spec.railing.style, ramp: spec.ramp ? `${spec.ramp.kind}@${spec.ramp.side}` : '', surface: spec.surface,
    tactile: spec.tactile, orientedBy: spec.orientedBy, defaulted: spec.defaulted.filter((d) => d !== 'rail-style'), osm: way.tags,
  } : { id: way.id, name: way.name ?? '', built: false, skip, osm: way.tags });
  return { zone, total: file.stairs.filter((w) => w.zone === zone).length, coveredByExteriorStairs: covered.size, built: rows.filter((r) => r.built).length, rows, rails: railRows };
}

if (!process.env.VITEST && !process.env.NO_AUDIT_MAIN) {
  const zone = (process.argv.slice(2).find((a) => !a.startsWith('--') && !a.endsWith('.json')) ?? 'ucla') as ZoneId;
  const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
  const a = auditZone(zone);
  const count = (f: (r: (typeof a.rows)[number]) => string) => a.rows.reduce<Record<string, number>>((m, r) => { const k = f(r); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  console.log(`[stairs-audit] ${zone}: ${a.total} OSM steps ways; ${a.coveredByExteriorStairs} built by the exterior layer (rails added on ${a.rails.length} of their flights); of the other ${a.rows.length}: ${a.built} built here`);
  const rc: Record<string, number> = {};
  for (const r of a.rails) { const k = `${r.railing} [${r.railSource}]`; rc[k] = (rc[k] ?? 0) + 1; }
  console.log('  rails on exterior-layer flights:', rc);
  console.log('  skipped:', count((r) => (r.built ? 'built' : (r as { skip?: string }).skip!.replace(/ (way|relation)\/\d+.*$/, '').replace(/ [\d.]+ m over.*$/, ''))));
  console.log('  railing (built):', count((r) => (r.built ? `${(r as { railing: string }).railing} [${(r as { railSource: string }).railSource}]` : '-')));
  console.log('  flights>1:', a.rows.filter((r) => r.built && (r as { flights: number }).flights > 1).length, ' ramps:', a.rows.filter((r) => r.built && (r as { ramp: string }).ramp).length, ' tactile:', a.rows.filter((r) => r.built && (r as { tactile: boolean }).tactile).length);
  for (const r of a.rows) {
    if (!r.built) { console.log(`  - ${r.id} ${r.name}: SKIP ${(r as { skip?: string }).skip}`); continue; }
    const b = r as Extract<(typeof a.rows)[number], { built: true }>;
    console.log(`  + ${b.id} ${b.name} L=${b.length} rise=${b.rise} steps=${b.steps} (${b.riser}/${b.tread}) flights=${b.flights} rail=${b.railing}[${b.railSource}] ${b.ramp} ${b.surface}${b.tactile ? ' tactile' : ''} by=${b.orientedBy} defaulted=${b.defaulted.join(',')}`);
  }
  if (out) { writeFileSync(out, JSON.stringify(a, null, 1)); console.log(`wrote ${out}`); }
}
