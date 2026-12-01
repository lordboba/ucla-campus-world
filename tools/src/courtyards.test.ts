// Courtyards pipeline (courtyards-lib.ts) on synthetic data + the published client/public/world/courtyards.json.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { CourtyardFile, Zone } from '../../shared/types.ts';
import { buildCourtyards, doorOnRing, featureKind, parsePlantsCsv, validateCourtyards } from './courtyards-lib.ts';
import { COURTYARDS_FILE, OVERRIDES_FILE } from './courtyards.ts';
import { emptyData } from './osm-fetch.ts';
import { readZone } from './pois.ts';

const sq = (x: number, z: number, s: number): [number, number][] => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];

test('featureKind maps OSM tags to court features', () => {
  assert.equal(featureKind({ leisure: 'park' }), 'lawn');
  assert.equal(featureKind({ man_made: 'courtyard' }), 'paving');
  assert.equal(featureKind({ amenity: 'fountain' }), 'fountain');
  assert.equal(featureKind({ highway: 'pedestrian', area: 'yes' }), 'paving');
  assert.equal(featureKind({ building: 'yes' }), undefined);
});

test('doorOnRing keeps doors off corners and honours the free-spot test', () => {
  const r = sq(0, 0, 10);
  const p = doorOnRing(r, [0, -3])!;
  assert.ok(p[0] >= 1.5 && p[1] === 0, JSON.stringify(p));
  assert.equal(doorOnRing(r, [0, 0], () => false), null);
});

test('buildCourtyards: holes become courts with a door when nothing else reaches them; cut overrides add the hole', () => {
  const d = emptyData();
  const zone = { origin: { lat: 34, lon: -118 }, buildings: [
    { id: 'way/1', name: 'Hall', kind: 'university', footprint: sq(0, 0, 40), holes: [sq(10, 10, 20)], height: 10, levels: 2, centroid: [20, 20], entrances: [[20, 0]] },
    { id: 'way/2', name: 'Annex', kind: 'university', footprint: sq(100, 0, 40), height: 10, levels: 2, centroid: [120, 20], entrances: [[120, 0]] },
  ] } as unknown as Zone;
  const cs = buildCourtyards({ zoneId: 'ucla', zone, data: d, plants: [], overrides: [
    { id: 'annex-court', kind: 'cut', building: 'way/2', ring: sq(110, 10, 20), source: 'test approximation', approximate: true },
  ] });
  assert.deepEqual(cs.map((c) => [c.id, c.kind]), [['annex-court', 'cut'], ['way/1#hole0', 'hole']]);
  for (const c of cs) {
    assert.equal(c.doors.length, 1, c.id);
    assert.equal(c.groundDefaulted, true);
    assert.equal(c.area, 400);
  }
  assert.equal(zone.buildings[1].holes, undefined, 'input zone untouched');
  assert.deepEqual(validateCourtyards(cs, zone), []);
});

test('parsePlantsCsv handles quoted commas', () => {
  const rows = parsePlantsCsv('species,family,common,lat,lon,location\nA b,F,"Palm, fan",34.1,-118.2,"x, y"\n');
  assert.deepEqual(rows, [{ species: 'A b', family: 'F', common: 'Palm, fan', lat: 34.1, lon: -118.2, location: 'x, y' }]);
});

test('published courtyards.json is valid against the zone files and covers every override', () => {
  const file: CourtyardFile = JSON.parse(readFileSync(COURTYARDS_FILE, 'utf8'));
  const overrides = JSON.parse(readFileSync(OVERRIDES_FILE, 'utf8')).courtyards as { id: string }[];
  const zone = readZone('ucla');
  assert.deepEqual(validateCourtyards(file.courtyards.filter((c) => c.zone === 'ucla'), zone), []);
  for (const o of overrides) assert.ok(file.courtyards.some((c) => c.id === o.id), o.id);
  const ids = file.courtyards.map((c) => c.id);
  assert.deepEqual(ids, [...ids].sort());
});
