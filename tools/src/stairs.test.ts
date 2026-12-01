// Tests of the stairs pipeline (stairs-lib.ts) and the published client/public/world/stairs.json.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { StairFile, Zone } from '../../shared/types.ts';
import { emptyData } from './osm-fetch.ts';
import { ZONES } from './osm.ts';
import { readZone } from './pois.ts';
import { COVERAGE_KEYS, buildStairs, containingBuilding, pickStairTags, stairCoverage, validateStairs } from './stairs-lib.ts';
import { STAIRS_FILE } from './stairs-paths.ts';

test('pickStairTags keeps stair keys verbatim and nothing else', () => {
  assert.deepEqual(pickStairTags({ highway: 'steps', handrail: 'yes', 'handrail:left': 'no', step_count: '12', name: 'X', 'ramp:bicycle': 'yes', foo: 'bar' }),
    { handrail: 'yes', 'handrail:left': 'no', 'ramp:bicycle': 'yes', step_count: '12' });
});

test('buildStairs: lines, connections, chains, containing building; no invented tags', () => {
  const d = emptyData();
  const origin = { lat: 34, lon: -118 };
  const node = (id: string, dx: number, dz: number) => d.nodes.set(id, { id, lat: origin.lat - dz / 110540, lon: origin.lon + dx / (Math.cos((origin.lat * Math.PI) / 180) * 111320) });
  node('1', 0, 0); node('2', 10, 0); node('3', 20, 0); node('4', 25, 5); node('5', 30, 30); node('6', 32, 30);
  d.ways.set('10', { id: '10', nodes: ['1', '2'], tags: { highway: 'steps', handrail: 'yes' } });
  d.ways.set('11', { id: '11', nodes: ['2', '3'], tags: { highway: 'steps' } });
  d.ways.set('12', { id: '12', nodes: ['3', '4'], tags: { highway: 'footway' } });
  d.ways.set('13', { id: '13', nodes: ['5', '6'], tags: { highway: 'steps', incline: 'up' } });
  const zone = { origin, bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    buildings: [{ id: 'way/99', kind: 'university', footprint: [[28, 28], [35, 28], [35, 33], [28, 33]], height: 10, levels: 2, centroid: [31, 30], entrances: [] }] } as unknown as Zone;
  const s = buildStairs('ucla', d, zone);
  assert.deepEqual(s.map(x => x.id), ['way/10', 'way/11', 'way/13']);
  const [a, b, c] = s;
  assert.deepEqual(a.tags, { handrail: 'yes' });
  assert.deepEqual(b.tags, {});
  assert.equal(a.length, 10);
  assert.deepEqual(a.connects, [0, 1]);
  assert.deepEqual(b.connects, [1, 1]);
  assert.equal(a.chain, 'way/10'); assert.equal(b.chain, 'way/10'); assert.equal(c.chain, undefined);
  assert.equal(c.buildingId, 'way/99');
  assert.equal(a.buildingId, undefined);
  const cov = stairCoverage(s);
  assert.equal(cov.total, 3); assert.equal(cov.handrail, 1); assert.equal(cov.incline, 1);
  for (const k of COVERAGE_KEYS) assert.equal(typeof cov[k], 'number');
  assert.deepEqual(validateStairs(s, zone), []);
});

test('containingBuilding ignores parts and lines mostly outside', () => {
  const b = { id: 'way/1', kind: 'part', footprint: [[0, 0], [10, 0], [10, 10], [0, 10]] } as any;
  assert.equal(containingBuilding([[1, 1], [5, 5]], [b]), undefined);
  assert.equal(containingBuilding([[1, 1], [5, 5]], [{ ...b, kind: 'yes' }]), 'way/1');
  assert.equal(containingBuilding([[-20, 1], [5, 1]], [{ ...b, kind: 'yes' }]), undefined);
});

test('published stairs.json: valid, sorted, coverage matches the entries', () => {
  const file: StairFile = JSON.parse(readFileSync(STAIRS_FILE, 'utf8'));
  assert.ok(file.attribution.includes('OpenStreetMap'));
  const ids = file.stairs.map(s => Number(s.id.slice(4)));
  for (const cfg of ZONES) {
    const zone = readZone(cfg.id);
    const mine = file.stairs.filter(s => s.zone === cfg.id);
    assert.deepEqual(validateStairs(mine, zone), [], cfg.id);
    if (file.coverage[cfg.id]) assert.deepEqual(file.coverage[cfg.id], stairCoverage(mine), cfg.id);
  }
  assert.ok(file.stairs.filter(s => s.zone === 'ucla').length > 250);
  for (let i = 1; i < ids.length; i++) if (file.stairs[i].zone === file.stairs[i - 1].zone) assert.ok(ids[i] > ids[i - 1], `sorted at ${i}`);
  // tags are OSM's only: every value present is a string, and no default value has been written in
  for (const s of file.stairs) for (const v of Object.values(s.tags)) assert.equal(typeof v, 'string');
});
