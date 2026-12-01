// Tests of the points-of-interest layer over the PUBLISHED files (client/public/world/pois.json,
// data/osm-named-audit.json) plus unit tests of the pure helpers in pois-lib.ts.
// The "every named OSM feature is represented" check recomputes the audit live from data/raw/osm when that
// (gitignored) cache is present, and otherwise falls back to the committed audit file.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Poi, PoiFile, Zone } from '../../shared/types.ts';
import { ZONES } from './osm.ts';
import { lineLength } from './osm-geo.ts';
import {
  EXCLUSION_REASONS, LANDMARKS, SYNTHETIC_POIS, auditNamed, buildPois, chainWays, classifyPoi, compareIds, countAudit,
  loadCachedOsm, notAtGround, pickTags, refineByName, validatePois, type AuditEntry,
} from './pois-lib.ts';
import { AUDIT_FILE, POIS_FILE, RAW_DIR, readZone } from './pois.ts';

const file: PoiFile = JSON.parse(readFileSync(POIS_FILE, 'utf8'));
const audit = JSON.parse(readFileSync(AUDIT_FILE, 'utf8')) as {
  totals: ReturnType<typeof countAudit>; unrepresented: AuditEntry[]; entries: AuditEntry[]; mergedFrom: Record<string, string[]>;
  landmarks: { slug: string; poiIds: string[] }[]; missingLandmarks: string[]; exclusionReasons: Record<string, string>;
};
const zones: Record<string, Zone> = Object.fromEntries(ZONES.map(z => [z.id, readZone(z.id)]));
const pois = file.pois;
const byId = new Map(pois.map(p => [p.id, p]));

// ---------------------------------------------------------------- pure helpers

test('classifyPoi: kinds by tag, statues split from artworks, steps are linear', () => {
  assert.deepEqual(classifyPoi({ tourism: 'artwork', artwork_type: 'statue' }, 'node'), { kind: 'statue' });
  assert.deepEqual(classifyPoi({ tourism: 'artwork', artwork_type: 'sculpture' }, 'node'), { kind: 'artwork' });
  assert.deepEqual(classifyPoi({ highway: 'steps' }, 'way'), { kind: 'stairs', linear: true });
  assert.equal(classifyPoi({ amenity: 'fountain', natural: 'water' }, 'way')?.kind, 'fountain');
  assert.equal(classifyPoi({ leisure: 'swimming_pool' }, 'way')?.kind, 'pool');
  assert.deepEqual(classifyPoi({ shop: 'books' }, 'node'), { kind: 'shop', sub: 'books' });
  assert.deepEqual(classifyPoi({ barrier: 'retaining_wall' }, 'way'), { kind: 'wall', sub: 'retaining_wall', linear: true });
  assert.equal(classifyPoi({ highway: 'footway', bridge: 'yes' }, 'way')?.kind, 'bridge');
  assert.equal(classifyPoi({ highway: 'pedestrian', area: 'yes' }, 'way')?.kind, 'plaza');
  assert.equal(classifyPoi({ building: 'university' }, 'way'), undefined);
  assert.equal(classifyPoi({ highway: 'residential' }, 'way'), undefined);
});

test('refineByName: open spaces are filed by what they are called', () => {
  assert.equal(refineByName({ kind: 'park' }, 'Wilson Plaza').kind, 'plaza');
  assert.equal(refineByName({ kind: 'park' }, 'Dickson Court North').kind, 'court');
  assert.equal(refineByName({ kind: 'park' }, 'Murphy Sculpture Garden').kind, 'garden');
  assert.equal(refineByName({ kind: 'park' }, 'Brookside Park').kind, 'park');
  assert.equal(refineByName({ kind: 'pitch' }, 'Nell and John Wooden Court').kind, 'pitch');
});

test('pickTags: whitelist only, props stay bare, numeric entities decoded', () => {
  assert.deepEqual(pickTags({ artist_name: 'Auguste Rodin', source: 'x', name: 'Walking Man' }, 'statue'), { artist_name: 'Auguste Rodin' });
  assert.equal(pickTags({ backrest: 'yes', material: 'wood' }, 'bench'), undefined);
  assert.deepEqual(pickTags({ capacity: '12', operator: 'UCLA' }, 'bicycle_parking'), { capacity: '12' });
  assert.equal(pickTags({ inscription: 'A&#10;B' }, 'memorial')?.inscription, 'A\nB');
});

test('notAtGround mirrors the zone builder (tunnels, negative layers, non-zero levels)', () => {
  assert.ok(notAtGround({ tunnel: 'yes' }));
  assert.ok(notAtGround({ layer: '-1' }));
  assert.ok(notAtGround({ level: '2' }));
  assert.ok(!notAtGround({ tunnel: 'building_passage' }));
  assert.ok(!notAtGround({ level: '0;1' }));
});

test('chainWays joins flights and landings end to end and reports reversed members', () => {
  const { nodes, reversed } = chainWays([{ id: '1', nodes: ['c', 'd'] }, { id: '2', nodes: ['c', 'b'] }, { id: '3', nodes: ['a', 'b'] }, { id: '4', nodes: ['x', 'y'] }]);
  assert.deepEqual(nodes, ['a', 'b', 'c', 'd']);
  assert.equal(reversed.get('1'), false);
  assert.equal(reversed.get('2'), true);
  assert.equal(reversed.get('3'), false);
  assert.ok(!reversed.has('4')); // does not touch the chain
});

test('compareIds: type, then numeric id', () => {
  assert.deepEqual(['way/10', 'node/9', 'way/9', 'synthetic/a', 'relation/3', 'node/10'].sort(compareIds), ['node/9', 'node/10', 'relation/3', 'synthetic/a', 'way/9', 'way/10']);
});

// ---------------------------------------------------------------- published pois.json

test('pois.json: schema, unique sorted ids, rounded points inside the zone bounds, buildingId refs', () => {
  assert.ok(file.generatedAt && !Number.isNaN(Date.parse(file.generatedAt)));
  assert.match(file.attribution, /OpenStreetMap/);
  assert.ok(pois.length > 500, `only ${pois.length} POIs`);
  // margin 0.1 m: geometry is clipped to the unrounded bounds and then rounded to 0.1 m like the bounds themselves
  const problems = validatePois(pois, zones, 0.1);
  assert.deepEqual(problems.slice(0, 20), []);
  for (const z of ZONES) assert.ok(pois.some(p => p.zone === z.id), `no POIs in zone ${z.id}`);
});

test('pois.json: props are compact (no empty tags, no stray fields)', () => {
  const allowed = new Set(['id', 'kind', 'sub', 'name', 'zone', 'pos', 'ring', 'line', 'buildingId', 'tags', 'mergedFrom', 'landmark', 'approximate']);
  for (const p of pois) for (const k of Object.keys(p)) assert.ok(allowed.has(k), `${p.id}: unexpected field ${k}`);
  const benches = pois.filter(p => p.kind === 'bench' && !p.line && !p.ring);
  assert.ok(benches.length > 20);
  const bare = benches.filter(p => Object.keys(p).filter(k => k !== 'buildingId').join() === 'id,kind,zone,pos');
  assert.ok(bare.length >= 0.9 * benches.length, `only ${bare.length}/${benches.length} bench nodes are bare id/kind/zone/pos`);
  for (const p of benches) for (const k of Object.keys(p.tags ?? {})) assert.ok(['capacity', 'level', 'height', 'covered'].includes(k), `${p.id}: prop tag ${k}`);
});

test('Janss Steps: one merged stairs POI with a line running bottom (west) to top (east)', () => {
  const janss = pois.filter(p => p.name === 'Janss Steps');
  assert.equal(janss.length, 1);
  const j = janss[0];
  assert.equal(j.kind, 'stairs');
  assert.equal(j.zone, 'ucla');
  assert.ok(j.landmark);
  assert.ok(j.line && j.line.length >= 2);
  const len = lineLength(j.line!);
  assert.ok(len > 40 && len < 120, `length ${len}`);
  assert.ok((j.mergedFrom?.length ?? 0) >= 3, 'flights + landings merged');
  assert.ok(j.mergedFrom!.includes(j.id));
  assert.equal(j.tags?.incline, 'up');
  assert.ok(j.line![0][0] < j.line![j.line!.length - 1][0], 'uphill is east, towards Royce/Powell');
});

test('stairs: every one has a line; fountains, statues and the sculpture garden exist', () => {
  const stairs = pois.filter(p => p.kind === 'stairs');
  assert.ok(stairs.length > 100);
  assert.ok(stairs.every(p => p.line && p.line.length >= 2 && !p.ring));
  assert.ok(stairs.some(p => p.tags?.step_count));
  const fountains = pois.filter(p => p.kind === 'fountain');
  assert.ok(fountains.length >= 1);
  assert.ok(fountains.some(p => p.name === 'Inverted Fountain' && p.ring));
  const garden = pois.find(p => p.zone === 'ucla' && /murphy sculpture garden/i.test(p.name ?? ''));
  assert.ok(garden?.ring);
  assert.ok(pois.filter(p => p.zone === 'ucla' && (p.kind === 'artwork' || p.kind === 'statue') && p.tags?.artist_name).length >= 10);
});

test('landmarks: every table entry resolves to a POI or a documented synthetic override', () => {
  for (const lm of LANDMARKS) {
    const hits = pois.filter(p => p.zone === lm.zone && p.landmark && p.name && lm.match.test(p.name) && lm.kinds.includes(p.kind));
    assert.ok(hits.length >= 1, `landmark ${lm.slug} has no POI: add a SYNTHETIC_POIS override`);
    for (const h of hits.filter(p => p.id.startsWith('synthetic/'))) {
      const s = SYNTHETIC_POIS.find(x => `synthetic/${x.slug}` === h.id);
      assert.ok(s && s.justification && s.source, `${h.id}: undocumented synthetic POI`);
      assert.equal(!!h.approximate, s.approximate);
    }
  }
  for (const p of pois) {
    if (p.landmark) assert.ok(LANDMARKS.some(lm => lm.zone === p.zone && lm.match.test(p.name ?? '')), `${p.id} flagged landmark without a table entry`);
    if (p.id.startsWith('synthetic/')) assert.ok(SYNTHETIC_POIS.some(s => `synthetic/${s.slug}` === p.id), `${p.id} not in SYNTHETIC_POIS`);
  }
  assert.deepEqual(audit.missingLandmarks, []);
});

// ---------------------------------------------------------------- named-feature audit

test('audit file: internally consistent, nothing unrepresented, every exclusion documented', () => {
  const c = countAudit(audit.entries);
  assert.deepEqual(audit.totals, c);
  assert.equal(c.named, c.represented + c.excluded + c.unrepresented);
  assert.deepEqual(audit.unrepresented, []);
  assert.equal(c.unrepresented, 0);
  for (const e of audit.entries) {
    if (e.excluded) assert.ok(EXCLUSION_REASONS[e.excluded] && audit.exclusionReasons[e.excluded], `${e.id}: undocumented exclusion ${e.excluded}`);
    else assert.ok(e.rep?.length, `${e.id} "${e.name}" neither represented nor excluded`);
  }
  // exclusions stay tight: far fewer than the represented features
  assert.ok(c.excluded < 0.15 * c.named, `${c.excluded} of ${c.named} named elements excluded`);
});

test('audit file: representation claims hold against the published files', () => {
  for (const e of audit.entries) {
    if (!e.rep) continue;
    const z = zones[e.zone];
    const has = (list: { id: string }[], id: string) => list.some(x => x.id === id || x.id.startsWith(id + '#'));
    const target = e.via ?? e.id;
    for (const r of e.rep) {
      if (r === 'poi') {
        const p = byId.get(e.via && !byId.has(e.id) ? e.via : e.id);
        assert.ok(p && (p.id === e.id || p.mergedFrom?.includes(e.id)), `${e.id} "${e.name}": POI missing`);
      } else if (r === 'building') assert.ok(has(z.buildings, e.id) || has(z.buildings, target), `${e.id} "${e.name}": building missing`);
      else if (r === 'road') assert.ok(has(z.roads, e.id), `${e.id} "${e.name}": road missing`);
      else if (r === 'path') assert.ok(has(z.paths, e.id), `${e.id} "${e.name}": path missing`);
      else if (r === 'area') assert.ok(has(z.areas, e.id) || has(z.areas, target), `${e.id} "${e.name}": area missing`);
      else if (r === 'busStop') assert.ok(z.busStops.some(s => s.id === e.id || s.id === target), `${e.id} "${e.name}": bus stop missing`);
      else assert.fail(`${e.id}: unknown representation ${r}`);
    }
  }
  for (const [id, members] of Object.entries(audit.mergedFrom)) assert.deepEqual(byId.get(id)?.mergedFrom, members);
});

test('live: every named OSM element in the cached raw data is represented or explicitly excluded', t => {
  const loaded = ZONES.map(cfg => ({ cfg, data: loadCachedOsm(cfg, RAW_DIR) }));
  if (loaded.some(l => !l.data)) {
    t.skip(`raw OSM cache (${RAW_DIR}) absent or incomplete: relying on data/osm-named-audit.json (unrepresented: ${audit.unrepresented.length})`);
    assert.deepEqual(audit.unrepresented, []);
    return;
  }
  const live: AuditEntry[] = [];
  for (const { cfg, data } of loaded) live.push(...auditNamed(cfg, data!, zones[cfg.id], pois.filter(p => p.zone === cfg.id)));
  const missing = live.filter(e => !e.excluded && !e.rep?.length);
  assert.deepEqual(missing.map(e => `${e.zone} ${e.id} "${e.name}" (${e.cls})`), [], 'named OSM features missing from the game data: re-run `npm run pois`');
  for (const e of live) if (e.excluded) assert.ok(EXCLUSION_REASONS[e.excluded], `${e.id}: undocumented exclusion`);
  // the audit file was written from the same raw data
  assert.equal(live.length, audit.totals.named, 'data/osm-named-audit.json is stale: re-run `npm run pois`');
});

test('live: the builder is deterministic and matches the published pois.json', t => {
  const loaded = ZONES.map(cfg => ({ cfg, data: loadCachedOsm(cfg, RAW_DIR) }));
  if (loaded.some(l => !l.data)) { t.skip('raw OSM cache absent'); return; }
  const rebuilt: Poi[] = [];
  for (const { cfg, data } of loaded) rebuilt.push(...buildPois(cfg, data!, zones[cfg.id]).pois);
  rebuilt.sort((a, b) => compareIds(a.id, b.id));
  assert.equal(rebuilt.length, pois.length, 'pois.json is stale: re-run `npm run pois`');
  assert.deepEqual(JSON.parse(JSON.stringify(rebuilt)), pois, 'pois.json is stale: re-run `npm run pois`');
});

test('cache presence is detected without touching the network', () => {
  assert.equal(loadCachedOsm(ZONES[0], '/nonexistent/osm-cache'), undefined);
  assert.equal(typeof existsSync(RAW_DIR), 'boolean');
});
