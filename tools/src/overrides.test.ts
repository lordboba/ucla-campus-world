import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  BUILDING_OVERRIDES_FILE, CLASSROOM_OVERRIDES_FILE, loadBuildingOverrides, loadClassroomOverrides,
  validateBuildingOverrides, validateClassroomOverrides, type BuildingOverridesFile, type ClassroomOverridesFile,
} from './overrides.ts';

const ok = { why: 'a real one-line justification', source: 'https://example.org/page' };

test('building overrides: every row needs an OSM id, a change, a why and a source', () => {
  assert.deepEqual(validateBuildingOverrides({ buildings: { 'way/1': { levels: 3, ...ok }, 'relation/2#1': { name: 'X Hall', ...ok } } }), []);
  const bad = validateBuildingOverrides({
    buildings: {
      'Royce Hall': { levels: 3, ...ok },
      'way/2': { levels: 3, why: '', source: 'x' },
      'way/3': { ...ok },
      'way/4': { levels: 0, ...ok },
      'way/5': { basementLevels: 1.5, ...ok },
    },
  } as BuildingOverridesFile);
  assert.equal(bad.length, 6);
  assert.ok(bad.some((e) => e.startsWith('Royce Hall: not an OSM id')));
  assert.ok(bad.some((e) => e === 'way/2: missing why') && bad.some((e) => e === 'way/2: missing source'));
  assert.ok(bad.some((e) => e === 'way/3: row changes nothing'));
  assert.deepEqual(validateBuildingOverrides({} as BuildingOverridesFile), ['buildings: missing']);
});

test('classroom overrides: on-campus xor off-campus, documented, sane bbox / floors', () => {
  const site = { name: 'Lib', address: '1 Main St', lat: 34.033, lon: -118.314, osmId: 'way/9', bbox: { minLon: -118.316, minLat: 34.031, maxLon: -118.312, maxLat: 34.035 } };
  const good: ClassroomOverridesFile = {
    codes: { 'BIO SCI': { osmId: 'way/1', method: 'm', ...ok }, CLARK: { offCampus: site, method: 'm', ...ok } },
    rooms: [{ code: 'FRANZ', minFloor: 6, osmId: 'way/2', method: 'm', ...ok }],
    expect: { GEFFENHL: { lat: 34.06, lon: -118.44, maxMeters: 100, why: 'a real justification' } },
  };
  assert.deepEqual(validateClassroomOverrides(good), []);
  const bad = validateClassroomOverrides({
    codes: {
      A: { osmId: 'way/1', offCampus: site, method: 'm', ...ok },
      B: { method: 'm', ...ok },
      C: { osmId: 'Some Hall', method: 'm', ...ok },
      D: { offCampus: { ...site, lat: 35 }, method: 'm', ...ok },
      E: { offCampus: { ...site, bbox: { minLon: -119, minLat: 33, maxLon: -118, maxLat: 35 } }, method: 'm', ...ok },
      F: { osmId: 'way/1', method: '', why: 'short', source: '' },
      g: { osmId: 'way/1', method: 'm', ...ok },
    },
    rooms: [{ code: 'X', osmId: 'way/1', method: 'm', ...ok }, { code: 'Y', minFloor: 1.5, osmId: 'way/1', method: 'm', ...ok }],
    expect: { Z: { lat: 0, lon: 0, maxMeters: 0, why: 'a real justification' } },
  });
  for (const needle of ['codes.A: exactly one', 'codes.B: exactly one', 'codes.C: osmId', 'codes.D: offCampus bbox must contain', 'codes.E: offCampus bbox too large',
    'codes.F: missing why', 'codes.F: missing source', 'codes.F: missing method', 'codes.g: code must be upper case', 'rooms[0]: needs minFloor', 'rooms[1]: floors must be integers', 'expect.Z']) {
    assert.ok(bad.some((e) => e.startsWith(needle)), `expected a problem starting with "${needle}" in ${JSON.stringify(bad)}`);
  }
});

test('the committed override tables are valid, documented and small', () => {
  const b = loadBuildingOverrides();
  const c = loadClassroomOverrides();
  assert.ok(Object.keys(b).length >= 1 && Object.keys(b).length <= 15, 'building overrides stay a small table');
  assert.ok(Object.keys(c.codes).length <= 8 && c.rooms.length <= 4, 'classroom overrides stay a small table');
  // the landmark fixes this table exists for
  assert.equal(b['way/422876632'].levels, 3, 'Royce Hall');
  assert.equal(b['way/422876626'].levels, 3, 'Powell Library');
  assert.ok(c.codes.CLARK.offCampus, 'Clark Library is an explicit off-campus placement');
  for (const f of [BUILDING_OVERRIDES_FILE, CLASSROOM_OVERRIDES_FILE]) assert.ok(Array.isArray(JSON.parse(readFileSync(f, 'utf8'))._doc), `${f} documents itself`);
  // sources are URLs on public pages or OSM element ids
  for (const row of [...Object.values(b), ...Object.values(c.codes), ...c.rooms]) assert.match(row.source, /https?:\/\/|OSM (way|node|relation)\//);
});

test('loaders return empty tables when a file is absent', () => {
  assert.deepEqual(loadBuildingOverrides('/nonexistent/building-overrides.json'), {});
  assert.deepEqual(loadClassroomOverrides('/nonexistent/classroom-overrides.json'), { codes: {}, rooms: [], expect: {} });
});
