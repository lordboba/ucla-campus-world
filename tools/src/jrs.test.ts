// Zone 'jrs' (Jackie Robinson Stadium), its site description (jrs-site.json), the soft bounds of zone 'ucla'
// and the Westwood theater overrides.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { XZ, Zone } from '../../shared/types.ts';
import { JRS_PITCH_ID, JRS_SITE_FILES, JRS_STADIUM_ID, buildJrsSite, deriveBaseballSite } from './jrs-site.ts';
import { buildZone, validateZone } from './osm-build.ts';
import { parseOsmXml } from './osm-fetch.ts';
import { pointInRing, unproject } from './osm-geo.ts';
import { ZONES } from './osm.ts';
import { loadBuildingOverrides, validateBuildingOverrides } from './overrides.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORLD = join(ROOT, 'client/public/world');
const readZone = (id: string): Zone => JSON.parse(readFileSync(join(WORLD, `${id}.json`), 'utf8'));
const near = (a: number, b: number, eps: number, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} !~ ${b}`);

test('zone list: ucla, rosebowl and the small jrs zone', () => {
  assert.deepEqual(ZONES.map(z => z.id), ['ucla', 'rosebowl', 'jrs']);
  const cfg = ZONES.find(z => z.id === 'jrs')!;
  assert.equal(cfg.name, 'Jackie Robinson Stadium');
  assert.equal(cfg.fallbackStop?.name, 'Jackie Robinson Stadium (Game Day Shuttle)');
  const w = (cfg.bbox.maxLon - cfg.bbox.minLon) * Math.cos((cfg.origin.lat * Math.PI) / 180) * 111320, h = (cfg.bbox.maxLat - cfg.bbox.minLat) * 110540;
  assert.ok(w > 400 && w < 500 && h > 400 && h < 500, `the jrs box stays tight: ${w.toFixed(0)} x ${h.toFixed(0)} m`);
  assert.deepEqual(ZONES.find(z => z.id === 'ucla')!.softBounds, { maxZ: 1000 });
});

test('deriveBaseballSite: home plate, facing and centre field of a synthetic diamond', () => {
  // home at (10, 20), centre field towards the north-east (bearing 45 deg), 100 m foul lines along +x and -z,
  // the corner behind the plate cut off like mappers draw it
  const ring: XZ[] = [[13, 20], [110, 20], [95, -40], [70, -65], [10, -80], [10, 17]];
  const g = deriveBaseballSite(ring);
  near(g.home[0], 10, 1e-9); near(g.home[1], 20, 1e-9);
  near(g.bearingDeg, 45, 1e-9);
  near(g.facingRad, -Math.PI / 4, 1e-9, 'three.js yaw: 0 = north, -PI/4 = north-east');
  near(g.foulLineAngleDeg, 90, 1e-9);
  near(g.foulLineLeft, 100, 1e-9); near(g.foulLineRight, 100, 1e-9);
  assert.deepEqual(g.foulPoleLeft, [10, -80]);   // third-base line runs north
  assert.deepEqual(g.foulPoleRight, [110, 20]);  // first-base line runs east
  // the axis leaves the polygon on the outfield edge (95,-40)-(70,-65), where x - 10 == 20 - z
  near(g.centerField[0] - 10, 20 - g.centerField[1], 1e-9);
  near(g.centerFieldDistance, Math.hypot(g.centerField[0] - 10, g.centerField[1] - 20), 1e-9);
  assert.ok(g.centerFieldDistance > 100 && g.centerFieldDistance < 125);
  // the same diamond listed clockwise gives the same answer
  const h = deriveBaseballSite([...ring].reverse());
  near(h.home[0], 10, 1e-9); near(h.facingRad, g.facingRad, 1e-9); assert.deepEqual(h.foulPoleLeft, [10, -80]);
  assert.throws(() => deriveBaseballSite([[0, 0], [10, 0], [10, 10], [0, 10]]), /foul lines/);
});

test('a leisure=stadium outline takes a per-zone override row; soft bounds are copied and validated', () => {
  const origin = { lat: 34.0592, lon: -118.4593 };
  const ll = (x: number, z: number) => { const p = unproject([x, z], origin); return `lat="${p.lat}" lon="${p.lon}"`; };
  const xml = `<?xml version="1.0"?><osm version="0.6">
    <node id="1" ${ll(-60, -60)}/><node id="2" ${ll(-60, 60)}/><node id="3" ${ll(60, 60)}/><node id="4" ${ll(60, -60)}/>
    <node id="5" ${ll(-50, -50)}/><node id="6" ${ll(-50, 30)}/><node id="7" ${ll(50, 30)}/><node id="8" ${ll(50, -50)}/>
    <way id="100"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="leisure" v="stadium"/><tag k="name" v="Test Park"/></way>
    <way id="101"><nd ref="5"/><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="5"/><tag k="leisure" v="pitch"/><tag k="sport" v="baseball"/></way>
  </osm>`;
  const cfg = {
    id: 'jrs' as const, name: 'Test', origin, spawnNames: [], spawnHint: unproject([0, 80], origin),
    bbox: { minLon: origin.lon - 0.002, maxLon: origin.lon + 0.002, minLat: origin.lat - 0.002, maxLat: origin.lat + 0.002 },
    fallbackStop: { id: 'synthetic/test', name: 'Test (Game Day Shuttle)', at: unproject([0, 90], origin), radius: 350, routes: [] },
    softBounds: { maxZ: 150 },
  };
  const plain = buildZone(cfg, parseOsmXml(xml)).zone;
  assert.deepEqual(validateZone(plain), []);
  assert.deepEqual(plain.softBounds, { maxZ: 150 });
  const park = plain.buildings.find(b => b.id === 'way/100')!;
  assert.equal(park.kind, 'stadium'); assert.equal(park.name, 'Test Park'); assert.equal(park.holes?.length, 1);
  assert.deepEqual(plain.busStops.map(s => s.id), ['synthetic/test']);
  const low = buildZone(cfg, parseOsmXml(xml), { buildingOverrides: { 'way/100': { levels: 1, why: 'x'.repeat(12), source: 'OSM way/100' } } }).zone.buildings[0];
  assert.equal(low.levels, 1); assert.equal(low.height, 4.6); assert.equal(low.levelsSource, 'override');
  assert.deepEqual(validateZone({ ...plain, softBounds: { maxZ: 9999 } }), ['softBounds outside bounds']);
  assert.deepEqual(validateZone({ ...plain, softBounds: { maxZ: plain.spawn[1] - 1 } }), ['spawn outside softBounds']);
});

test('building overrides: rows are per zone (default ucla); the theater and stadium rows are documented', () => {
  const ucla = loadBuildingOverrides(), jrs = loadBuildingOverrides(undefined, 'jrs');
  assert.deepEqual(Object.keys(jrs), [JRS_STADIUM_ID]);
  assert.ok(!(JRS_STADIUM_ID in ucla));
  assert.deepEqual(loadBuildingOverrides(undefined, 'rosebowl'), {});
  assert.equal(ucla['way/425181752'].name, 'Fox Westwood Village Theater'); assert.equal(ucla['way/425181752'].levels, 2);
  assert.equal(ucla['way/425181743'].name, 'Bruin Theater'); assert.equal(ucla['way/425181743'].levels, 2);
  assert.deepEqual(validateBuildingOverrides({ buildings: { 'way/1': { zone: 'mars' as never, levels: 1, why: 'x'.repeat(12), source: 'y'.repeat(12) } } }), ['way/1: unknown zone']);
});

const published = existsSync(join(WORLD, 'jrs.json')) && existsSync(join(WORLD, 'ucla.json'));

test('published ucla.json: Fox and Bruin theaters are named, 2 levels; the soft southern boundary is z = 1000', { skip: !published && 'world files not generated' }, () => {
  const z = readZone('ucla');
  const fox = z.buildings.find(b => b.id === 'way/425181752')!, bruin = z.buildings.find(b => b.id === 'way/425181743')!;
  assert.equal(fox.name, 'Fox Westwood Village Theater'); assert.equal(fox.levels, 2); assert.equal(fox.levelsSource, 'override');
  assert.equal(fox.height, 45.1, 'the tower height is kept');
  assert.equal(bruin.name, 'Bruin Theater'); assert.equal(bruin.levels, 2); assert.equal(bruin.height, 9.9);
  assert.deepEqual(z.softBounds, { maxZ: 1000 });
  assert.ok(z.softBounds!.maxZ! < z.bounds.maxZ);
  for (const b of [fox, bruin]) {
    assert.ok(Math.max(...b.footprint.map(p => p[1])) < 1000, `${b.name} lies inside the soft boundary`);
    assert.ok(b.entrances.length >= 1 && b.entrances.every(e => e[1] < 1000));
  }
  assert.ok(z.spawn[1] < 1000);
  // Weyburn Avenue in front of the theaters (the block between x = -370 and x = 100) runs north of the line;
  // only its far ends, which bend south towards Wilshire, cross it
  const weyburn = z.roads.filter(r => r.name === 'Weyburn Avenue').flatMap(r => r.points).filter(p => p[0] > -370 && p[0] < 100);
  assert.ok(weyburn.length > 4 && weyburn.every(p => p[1] < 1000), 'Weyburn Avenue at the theaters is inside the soft boundary');
});

test('published jrs.json: a small valid zone around the ballpark', { skip: !published && 'world files not generated' }, () => {
  const z = readZone('jrs');
  assert.deepEqual(validateZone(z), []);
  assert.equal(z.id, 'jrs'); assert.equal(z.name, 'Jackie Robinson Stadium');
  const w = z.bounds.maxX - z.bounds.minX, h = z.bounds.maxZ - z.bounds.minZ;
  assert.ok(w > 400 && w < 500 && h > 400 && h < 500, `${w} x ${h} m`);
  const stadium = z.buildings.find(b => b.id === JRS_STADIUM_ID)!;
  assert.equal(stadium.name, 'Jackie Robinson Stadium'); assert.equal(stadium.kind, 'stadium');
  assert.equal(stadium.levels, 1); assert.ok(stadium.height < 6, 'a low ballpark, not a 22 m bowl');
  assert.ok(pointInRing([0, 0], stadium.footprint), 'the origin is at the stadium');
  const pitch = z.areas.find(a => a.id === JRS_PITCH_ID)!;
  assert.equal(pitch.kind, 'pitch'); assert.equal(pitch.name, 'Steele Field');
  assert.ok(z.buildings.some(b => b.kind === 'grandstand'));
  // spawn: on open ground outside every building, beside the parking lot, a short walk from the grandstand
  assert.ok(!z.buildings.some(b => b.kind !== 'part' && pointInRing(z.spawn, b.footprint)), 'spawn is outside buildings');
  assert.ok(!pointInRing(z.spawn, pitch.ring), 'spawn is not on the field');
  const lot = z.areas.find(a => a.kind === 'parking' && a.name === 'Lot 15')!;
  assert.ok(lot, 'Lot 15 is in the zone');
  // exactly one bus stop: the synthetic game-day shuttle, in the parking lot next to the spawn
  assert.deepEqual(z.busStops.map(s => [s.id, s.name]), [['synthetic/jrs-shuttle', 'Jackie Robinson Stadium (Game Day Shuttle)']]);
  const stop = z.busStops[0].pos;
  assert.ok(pointInRing(stop, lot.ring), 'the shuttle stop stands in Lot 15');
  assert.ok(!z.buildings.some(b => pointInRing(stop, b.footprint)));
  const d = Math.hypot(stop[0] - z.spawn[0], stop[1] - z.spawn[1]);
  assert.ok(d > 10 && d < 80, `stop is ${d.toFixed(0)} m from the spawn`);
  assert.ok(z.roads.some(r => r.name === 'Constitution Avenue' && r.points.some(p => Math.hypot(p[0] - stop[0], p[1] - stop[1]) < 25)), 'the stop is beside Constitution Avenue');
});

test('published jrs-site.json: derived from the pitch polygon, both copies identical, conventions of the client landmark', { skip: !published && 'world files not generated' }, () => {
  const z = readZone('jrs');
  const [a, b] = JRS_SITE_FILES.map(f => readFileSync(f, 'utf8'));
  assert.equal(a, b, 'data/jrs-site.json and world/jrs-site.json are the same file');
  const site = JSON.parse(a);
  assert.deepEqual(site, JSON.parse(JSON.stringify(buildJrsSite(z))), 'jrs-site.json is stale: re-run `npm run jrs-site`');
  assert.equal(site.facing, site.facingRad);
  assert.equal(site.approximate, true);
  assert.deepEqual(site.osmIds, { stadium: 'way/232920641', pitch: 'way/232920643', grandstand: 'relation/6335719' });
  const stadium = z.buildings.find(q => q.id === JRS_STADIUM_ID)!;
  assert.deepEqual(site.footprint, stadium.footprint);
  assert.ok(pointInRing(site.home, stadium.footprint), 'home plate is inside the stadium grounds');
  assert.ok(pointInRing(site.centerField, stadium.footprint) || site.centerFieldDistanceM > 100);
  // a real diamond: 90 degrees between the foul lines, ~330 ft lines, ~395 ft to centre
  near(site.foulLineAngleDeg, 90, 2, 'foul line angle');
  near(site.foulLineLeftM, 100.6, 4, 'left line'); near(site.foulLineRightM, 100.6, 4, 'right line');
  near(site.centerFieldDistanceM, 120.4, 5, 'centre field');
  // facing is a three.js yaw: the unit vector (-sin, -cos) points from home to centre field (roughly north here)
  const dx = site.centerField[0] - site.home[0], dz = site.centerField[1] - site.home[1], l = Math.hypot(dx, dz);
  near(-Math.sin(site.facing), dx / l, 0.01); near(-Math.cos(site.facing), dz / l, 0.01);
  assert.ok(site.bearingDeg > 0 && site.bearingDeg < 25, `bearing ${site.bearingDeg}`);
  // the grandstand is behind home plate
  const stand = z.buildings.find(q => q.kind === 'grandstand')!;
  const behind = (stand.centroid[0] - site.home[0]) * dx + (stand.centroid[1] - site.home[1]) * dz;
  assert.ok(behind < 0, 'grandstand lies behind the plate');
});
