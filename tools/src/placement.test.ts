// Placement: unit tests for the floor / door / coverage logic, plus the COVERAGE TEST over the published
// client/public/world/classrooms.json + ucla.json: it fails if any classroom has no building, a building id
// that is neither in the zone nor a declared off-campus site, a floor outside the building, or no door.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Building, Classroom, ClassroomFile, Zone } from '../../shared/types.ts';
import { deriveFloor } from './classrooms-lib.ts';
import { parseOsmXml } from './osm-fetch.ts';
import { unproject } from './osm-geo.ts';
import { loadBuildingOverrides, loadClassroomOverrides } from './overrides.ts';
import {
  applyFloorEvidence, assignBuildingCodes, assignDoors, buildingOf, checkPlacement, floorRange, floorsByBuilding, isEnterable, metresBetween, orderBuilding,
} from './placement-lib.ts';
import { pointInRing } from './osm-geo.ts';
import { CODE_MERGE, ROOM_MERGE } from './classrooms-lib.ts';
import { offCampusSiteFromOsm } from './placement-offcampus.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORLD = resolve(ROOT, 'client/public/world');

const building = (id: string, extra: Partial<Building> = {}): Building => ({
  id, kind: 'university', footprint: [[0, 0], [0, 10], [10, 10], [10, 0]], height: 10, levels: 3, centroid: [5, 5], entrances: [[5, 0]], ...extra,
});
const room = (code: string, r: string, extra: Partial<Classroom> = {}): Classroom => ({
  id: `${code}-${r}`, buildingCode: code, buildingName: code, room: r, floor: deriveFloor(r, code), features: [], photos: [], generalAssignment: false, ...extra,
});

test('floorRange: floors 1..levels plus basement levels 0, -1, ...', () => {
  assert.deepEqual(floorRange({ levels: 3 }), { min: 1, max: 3 });
  assert.deepEqual(floorRange({ levels: 8, basementLevels: 3 }), { min: -2, max: 8 });
});

test('floor evidence: estimated levels are raised, basements added, tagged/overridden levels are never touched', () => {
  const est = building('way/1', { levels: 2, levelsSource: 'default', height: 10 });
  const tall = building('way/2', { levels: 5, levelsSource: 'height', height: 20 });
  const tagged = building('way/3', { levels: 8, levelsSource: 'osm', height: 29.8 });
  const overridden = building('way/4', { levels: 3, levelsSource: 'override', height: 35.6 });
  const fine = building('way/5', { levels: 6, levelsSource: 'osm' });
  const unused = building('way/6', { levels: 1, levelsSource: 'default' });
  const all = [est, tall, tagged, overridden, fine, unused];
  const floors = new Map([['way/1', [1, 4, 6]], ['way/2', [-2, 0, 7]], ['way/3', [1, 9]], ['way/4', [0, 4]], ['way/5', [1, 6]]]);
  const res = applyFloorEvidence(all, floors);
  assert.equal(est.levels, 6); assert.equal(est.levelsSource, 'rooms'); assert.equal(est.height, 22.6, 'default height grows with the storeys');
  assert.equal(tall.levels, 7); assert.equal(tall.levelsSource, 'rooms'); assert.equal(tall.height, 20, 'a tagged height is kept');
  assert.equal(tall.basementLevels, 3, 'C level = floor -2');
  assert.equal(tagged.levels, 8); assert.equal(tagged.levelsSource, 'osm');
  assert.equal(overridden.levels, 3); assert.equal(overridden.basementLevels, 1, 'basements are still evidence-based');
  assert.equal(fine.basementLevels, undefined); assert.equal(unused.levels, 1);
  assert.equal(res.conflicts.length, 2);
  assert.match(res.conflicts[0], /way\/3.*floor 9.*levels=8.*building:levels/);
  assert.match(res.conflicts[1], /way\/4.*floor 4.*building-overrides/);
  assert.deepEqual(res.changes.map((c) => c.id), ['way/1', 'way/2', 'way/4']);
  assert.deepEqual(res.changes[0].levels, { from: 2, to: 6, source: 'default' });
  // idempotent
  const again = applyFloorEvidence(all, floors);
  assert.deepEqual(again.changes, []); assert.equal(again.conflicts.length, 2);
  assert.equal(est.levels, 6); assert.equal(est.height, 22.6);
});

test('doors: one slot per classroom per building floor, natural room order, entrance 0', () => {
  const b1 = building('way/1', { levels: 4, entrances: [[5, 0], [0, 5]] });
  const noEntrance = building('way/2', { entrances: [] });
  const byId = new Map([[b1.id, b1], [noEntrance.id, noEntrance]]);
  const rooms = [room('X', '1100', { osmBuildingId: 'way/1' }), room('X', '120', { osmBuildingId: 'way/1' }), room('X', '1020', { osmBuildingId: 'way/1' }),
    room('X', '3400', { osmBuildingId: 'way/1' }), room('Y', '1050B', { osmBuildingId: 'way/1' }), room('Z', '100', { osmBuildingId: 'way/2' }), room('Q', '100')];
  assignDoors(rooms, (c) => buildingOf(c, byId, {}));
  const door = (id: string) => rooms.find((c) => c.id === id)!.door;
  assert.deepEqual(door('X-120'), { entrance: 0, slot: 0, slots: 4 });   // floor 1: 120, 1020, 1050B, 1100
  assert.deepEqual(door('X-1020'), { entrance: 0, slot: 1, slots: 4 });
  assert.deepEqual(door('Y-1050B'), { entrance: 0, slot: 2, slots: 4 }); // another code in the same building shares the floor
  assert.deepEqual(door('X-1100'), { entrance: 0, slot: 3, slots: 4 });
  assert.deepEqual(door('X-3400'), { entrance: 0, slot: 0, slots: 1 });
  assert.equal(door('Z-100'), undefined, 'a building without entrance cannot give a door');
  assert.equal(door('Q-100'), undefined, 'an unplaced room has no door');
});

test('orderBuilding: canonical key order, nothing lost', () => {
  const b = { roofShape: 'flat', entrances: [[5, 0]], basementLevels: 1, code: 'X', levels: 3, id: 'way/1', extra: 1, kind: 'yes', footprint: [], height: 9, centroid: [0, 0], name: 'N' } as unknown as Building;
  const o = orderBuilding(b);
  assert.deepEqual(Object.keys(o), ['id', 'name', 'code', 'kind', 'footprint', 'height', 'levels', 'basementLevels', 'centroid', 'entrances', 'roofShape', 'extra']);
  assert.deepEqual(o, b);
});

test('building codes: the code with most rooms wins, stale codes are removed', () => {
  const a = building('way/1'), b = building('way/2', { code: 'OLD' });
  assert.equal(assignBuildingCodes([a, b], [room('ENTRPNR', 'C301', { osmBuildingId: 'way/1' }), room('ENTRPNR', 'C303', { osmBuildingId: 'way/1' }), room('KORN', 'C314', { osmBuildingId: 'way/1' })]), 1);
  assert.equal(a.code, 'ENTRPNR'); assert.equal(b.code, undefined);
});

test('checkPlacement reports every kind of unplaced classroom', () => {
  const zone = [building('way/1', { levels: 3, basementLevels: 1 }), building('way/2', { entrances: [] }), building('way/3', { kind: 'part', minHeight: 0 }), building('way/4', { minHeight: 25.2 })];
  const site = { id: 'offcampus/CLARK', code: 'CLARK', name: 'Clark', address: '2520 Cimarron St', lat: 34.03, lon: -118.31, building: building('way/9', { levels: 2, basementLevels: 2 }), sourceUrl: 'https://example.org', note: 'n' };
  const good = [room('A', '100', { osmBuildingId: 'way/1' }), room('A', 'A20', { osmBuildingId: 'way/1' }), room('CLARK', 'B10', { offCampusId: 'offcampus/CLARK' })];
  const file = (classrooms: Classroom[]): ClassroomFile => ({ generatedAt: '', sources: [], classrooms, offCampus: [site] });
  assignDoors(good, (c) => buildingOf(c, new Map(zone.map((b) => [b.id, b])), { offCampus: [site] }));
  const ok = checkPlacement(file(good), zone);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.stats, {
    classrooms: 3, placed: 3, unplaced: 0, onCampus: 2, offCampus: 1, withBuilding: 3, withFloorInRange: 3, withDoor: 3,
    buildingCodes: 2, buildingCodesPlaced: 2, distinctBuildings: 2, offCampusSites: 1, coveragePercent: 100,
  });
  const door = { entrance: 0, slot: 0, slots: 1 };
  const cases: [string, Classroom, RegExp][] = [
    ['no building', room('B', '100', { door }), /no building \(code B\)/],
    ['id not in zone', room('B', '100', { osmBuildingId: 'way/404', door }), /way\/404 is not a building of the zone/],
    ['undeclared off-campus', room('B', '100', { offCampusId: 'offcampus/NOPE', door }), /not a declared off-campus site/],
    ['both references', room('B', '100', { osmBuildingId: 'way/1', offCampusId: 'offcampus/CLARK', door }), /both osmBuildingId and offCampusId/],
    ['floor above', room('B', '4100', { osmBuildingId: 'way/1', door }), /floor 4 outside way\/1 range 0\.\.3/],
    ['floor below', room('B', 'B100', { osmBuildingId: 'way/1', door }), /floor -1 outside way\/1 range 0\.\.3/],
    ['no door', room('B', '200', { osmBuildingId: 'way/1' }), /no door/],
    ['bad entrance index', room('B', '200', { osmBuildingId: 'way/1', door: { entrance: 3, slot: 0, slots: 1 } }), /invalid door/],
    ['slot out of range', room('B', '200', { osmBuildingId: 'way/1', door: { entrance: 0, slot: 2, slots: 2 } }), /invalid door/],
    ['wrong slot count', room('B', '200', { osmBuildingId: 'way/1', door: { entrance: 0, slot: 0, slots: 5 } }), /door\.slots 5 != 1/],
    ['building without entrance', room('B', '100', { osmBuildingId: 'way/2', door }), /has no entrance/],
    ['building:part (never enterable in the game)', room('B', '100', { osmBuildingId: 'way/3', door }), /way\/3 is not enterable \(building:part\)/],
    ['elevated outline', room('B', '100', { osmBuildingId: 'way/4', door }), /way\/4 is not enterable \(min height 25\.2 m\)/],
  ];
  for (const [label, c, re] of cases) {
    const res = checkPlacement(file([...good, c]), zone);
    assert.ok(res.problems.some((p) => re.test(p)), `${label}: ${JSON.stringify(res.problems)}`);
    assert.deepEqual(res.unplacedIds, [c.id], label);
    assert.equal(res.stats.placed, 3, label); assert.equal(res.stats.unplaced, 1, label);
    assert.ok(res.stats.coveragePercent < 100, label);
  }
  // two rooms claiming the same slot
  const dup = checkPlacement(file([...good, room('B', '110', { osmBuildingId: 'way/1', door: { entrance: 0, slot: 0, slots: 2 } })]), zone);
  assert.ok(dup.problems.some((p) => /slot 0 used twice/.test(p)));
  // an off-campus site whose building is also a zone building is a contradiction
  assert.ok(checkPlacement({ ...file(good), offCampus: [{ ...site, building: building('way/1') }] }, zone).problems.some((p) => /also in the zone/.test(p)));
});

test('off-campus site: real OSM footprint in a local frame around the published coordinates', () => {
  const o = { lat: 34.03303, lon: -118.31426 };
  const ll = (x: number, z: number) => { const p = unproject([x, z], o); return `lat="${p.lat}" lon="${p.lon}"`; };
  const xml = `<osm version="0.6"><node id="1" ${ll(-10, -8)}/><node id="2" ${ll(-10, 8)}/><node id="3" ${ll(10, 8)}/><node id="4" ${ll(10, -8)}/>
    <node id="5" ${ll(-40, 20)}/><node id="6" ${ll(40, 20)}/>
    <way id="77"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="building" v="yes"/><tag k="height" v="9.7"/></way>
    <way id="78"><nd ref="5"/><nd ref="6"/><tag k="highway" v="footway"/></way></osm>`;
  const row = {
    offCampus: { name: 'Test Library', address: '1 Test St', ...o, osmId: 'way/77', bbox: { minLon: o.lon - 0.002, minLat: o.lat - 0.002, maxLon: o.lon + 0.002, maxLat: o.lat + 0.002 } },
    method: 'off-campus', why: 'outside the zone', source: 'https://example.org/lib (address); OSM way/77',
  };
  const s = offCampusSiteFromOsm('TEST', row, parseOsmXml(xml));
  assert.equal(s.id, 'offcampus/TEST'); assert.equal(s.building.id, 'way/77'); assert.equal(s.building.name, 'Test Library');
  assert.equal(s.sourceUrl, 'https://example.org/lib');
  assert.deepEqual(s.building.centroid, [0, 0]);
  assert.equal(s.building.levels, 2); assert.equal(s.building.entrances.length, 1);
  assert.equal(s.building.entrances[0][1], 8, 'entrance on the side facing the footpath');
  assert.throws(() => offCampusSiteFromOsm('TEST', { ...row, offCampus: { ...row.offCampus, osmId: 'way/404' } }, parseOsmXml(xml)), /not a building/);
});

// ---------------------------------------------------------------- published files

const zoneFile = resolve(WORLD, 'ucla.json'), classroomFile = resolve(WORLD, 'classrooms.json');
const published = existsSync(zoneFile) && existsSync(classroomFile);
const load = () => ({
  zone: JSON.parse(readFileSync(zoneFile, 'utf8')) as Zone,
  file: JSON.parse(readFileSync(classroomFile, 'utf8')) as ClassroomFile,
});

test('COVERAGE (published files): every classroom has a building, a floor that exists in it, and a door', { skip: !published && 'world files not generated' }, () => {
  const { zone, file } = load();
  const res = checkPlacement(file, zone.buildings);
  assert.deepEqual(res.problems.slice(0, 25), [], `${res.problems.length} placement problems, ${res.unplacedIds.length} classrooms unplaced`);
  assert.equal(res.stats.unplaced, 0);
  assert.equal(res.stats.placed, file.classrooms.length);
  assert.equal(res.stats.coveragePercent, 100);
  assert.ok(file.classrooms.length >= 1000, 'the room list did not collapse');
  assert.equal(res.stats.buildingCodesPlaced, res.stats.buildingCodes);

  // spelled out once more, independently of checkPlacement
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  const sites = new Map((file.offCampus ?? []).map((s) => [s.id, s.building]));
  for (const c of file.classrooms) {
    const b = c.osmBuildingId ? byId.get(c.osmBuildingId) : sites.get(c.offCampusId ?? '');
    assert.ok(b, `${c.id}: no resolvable building`);
    assert.ok(c.floor <= b.levels, `${c.id}: floor ${c.floor} > ${b.levels} levels of ${b.id}`);
    assert.ok(c.floor >= 1 - (b.basementLevels ?? 0), `${c.id}: floor ${c.floor} below the lowest level of ${b.id}`);
    assert.ok(b.entrances.length >= 1, `${c.id}: ${b.id} has no entrance`);
    assert.ok(c.door && b.entrances[c.door.entrance], `${c.id}: no door`);
    assert.equal(c.floor, deriveFloor(c.room, c.buildingCode), `${c.id}: floor is the documented function of the room number`);
  }
});

test('published files: the report repeats the exact coverage numbers', { skip: !published && 'world files not generated' }, () => {
  const { zone, file } = load();
  const reportFile = resolve(ROOT, 'data/classrooms-report.json');
  if (!existsSync(reportFile)) return;
  const report = JSON.parse(readFileSync(reportFile, 'utf8'));
  assert.deepEqual(report.coverage, checkPlacement(file, zone.buildings).stats);
  assert.deepEqual(report.match.problems, []);
  assert.deepEqual(report.match.unmatchedCodes, []);
});

test('published files: overrides resolve, position expectations hold, landmark levels are sane', { skip: !published && 'world files not generated' }, () => {
  const { zone, file } = load();
  const byId = new Map(zone.buildings.map((b) => [b.id, b]));
  const ov = loadClassroomOverrides();
  const bOv = loadBuildingOverrides();
  const placedIn = (code: string) => [...new Set(file.classrooms.filter((c) => c.buildingCode === code).map((c) => c.osmBuildingId ?? c.offCampusId))];

  for (const [id, o] of Object.entries(bOv)) {
    const b = byId.get(id);
    assert.ok(b, `building override ${id} is not in the zone`);
    if (o.levels != null) { assert.equal(b.levels, o.levels, id); assert.equal(b.levelsSource, 'override', id); }
    if (o.name) assert.equal(b.name, o.name, id);
    if (o.minHeight === 0) assert.equal(b.minHeight ?? 0, 0, id);
  }
  for (const [code, o] of Object.entries(ov.codes)) {
    if (o.osmId) { assert.ok(byId.has(o.osmId), `codes.${code}`); assert.deepEqual(placedIn(code), [o.osmId], code); }
    else {
      const site = file.offCampus?.find((s) => s.code === code);
      assert.ok(site, `off-campus site for ${code}`);
      assert.deepEqual(placedIn(code), [site.id]);
      assert.equal(site.building.id, o.offCampus!.osmId);
      assert.ok(!byId.has(site.building.id));
      // the footprint really is at the published coordinates
      assert.ok(Math.hypot(site.building.centroid[0], site.building.centroid[1]) < 30, `${code}: footprint centroid is ${site.building.centroid} m from the published point`);
      assert.ok(metresBetween(site, zone.origin) > 2000, `${code} is far outside the zone`);
    }
  }
  for (const r of ov.rooms) assert.ok(file.classrooms.some((c) => c.buildingCode === r.code && c.osmBuildingId === r.osmId), `room rule for ${r.code} is used`);
  for (const [code, e] of Object.entries(ov.expect)) {
    const ids = placedIn(code);
    assert.equal(ids.length, 1, `${code} placed in exactly one building`);
    const b = byId.get(ids[0]!)!;
    if (e.osmId) assert.equal(b.id, e.osmId, code);
    const d = metresBetween(unproject(b.centroid, zone.origin), e);
    assert.ok(d <= e.maxMeters, `${code}: ${b.id} is ${Math.round(d)} m from the reference point`);
  }

  const named = (n: string) => zone.buildings.filter((b) => b.name === n && b.kind !== 'part');
  assert.equal(named('Royce Hall')[0].levels, 3);
  assert.equal(named('Powell Library')[0].levels, 3);
  // nothing in the zone is taller in storeys than its height allows (2.4 m per storey is already absurd)
  for (const b of zone.buildings) if (b.levelsSource === 'height') assert.ok(b.levels <= Math.max(1, b.height / 2.4), `${b.id} ${b.name}: ${b.levels} levels in ${b.height} m`);
  // every building that hosts classrooms is enterable and carries a registrar code
  for (const id of new Set(file.classrooms.map((c) => c.osmBuildingId).filter(Boolean) as string[])) {
    const b = byId.get(id)!;
    assert.ok(b.entrances.length >= 1 && b.name && b.code, `${id}`);
    assert.ok(isEnterable(b), `${id} ${b.name}: classrooms in a building the game cannot enter (part / elevated / no door)`);
    assert.ok(/^(way|relation)\/\d+(#\d+)?$/.test(b.id), 'stable OSM id');
  }
  // no code is left to a client-side stand-in building: every on-campus code has an enterable building of its own
  for (const code of ['CARNESL', 'CNSI', 'ANDERSON']) assert.ok(placedIn(code).length === 1 && isEnterable(byId.get(placedIn(code)[0]!)!), code);
  // CNSI: its own outline, grounded by a documented override (OSM maps it as an elevated block above Parking 9)
  assert.deepEqual(placedIn('CNSI'), ['relation/13007994']);
  assert.equal(byId.get('relation/13007994')!.minHeight ?? 0, 0);
  // the three buildings the old pipeline got wrong
  // ANDERSON = "Marion Anderson Hall", a named building:part standing on the Parking 5 outline: a part has no
  // door, so the rooms are placed in the outline that contains it
  const mah = zone.buildings.find((b) => b.kind === 'part' && b.name === 'Marion Anderson Hall')!;
  const andersonHost = byId.get(placedIn('ANDERSON')[0]!)!;
  assert.equal(andersonHost.name, 'Parking 5');
  assert.ok(mah && pointInRing(mah.centroid, andersonHost.footprint), 'Marion Anderson Hall lies inside the outline its rooms are placed in');
  // duplicate registrar listings are merged, not placed twice: OHRC = BIO SCI, KORN C314 = ENTRPNR C314, FRANZ 8581 = PRITZKER 8581
  for (const code of Object.keys(CODE_MERGE)) assert.deepEqual(placedIn(code), [], `${code} is a merged code`);
  for (const id of Object.keys(ROOM_MERGE)) assert.ok(!file.classrooms.some((c) => c.id === id), `${id} is a merged listing`);
  assert.deepEqual(placedIn('BIO SCI').map((id) => byId.get(id!)!.name), ['Orthopaedic Hospital Research Center']);
  assert.equal(byId.get(file.classrooms.find((c) => c.id === 'ENTRPNR-C314')!.osmBuildingId!)!.name, 'Entrepreneurs Hall');
  assert.equal(byId.get(file.classrooms.find((c) => c.id === 'PRITZKER-8581')!.osmBuildingId!)!.name, 'Pritzker Hall');
  assert.equal(new Set(file.classrooms.map((c) => c.id)).size, file.classrooms.length, 'classroom ids are unique');
  assert.deepEqual(placedIn('GEFFENHL'), ['relation/12978307']);
  assert.deepEqual(floorsByBuilding(file.classrooms, file).get('way/428582353'), [-1], 'Clark B10');
});
