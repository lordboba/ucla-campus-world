import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { XZ } from '../../shared/types.ts';
import { Grid, areaKind, assembleRings, buildZone, validateZone, type ZoneConfig } from './osm-build.ts';
import { parseOsmXml, tileBBox } from './osm-fetch.ts';
import {
  centroid, cleanRing, clipLineToRect, clipRingToRect, deriveHeight, ensureCCW, ensureCW, highwayWidth, isCCW, levelsFromHeight,
  nearestOnRing, parseLength, pointInRing, project, r1, signedArea, simplifyLine, simplifyRing, unproject,
} from './osm-geo.ts';

const origin = { lat: 34.071, lon: -118.444 };
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('projection: origin maps to 0,0; north is -z; east is +x', () => {
  assert.deepEqual(project(origin.lat, origin.lon, origin), [0, 0]);
  const n = project(origin.lat + 0.001, origin.lon, origin);
  near(n[0], 0); near(n[1], -110.54);
  const e = project(origin.lat, origin.lon + 0.001, origin);
  near(e[0], 0.001 * Math.cos((34.071 * Math.PI) / 180) * 111320); near(e[1], 0);
  assert.ok(e[0] > 92 && e[0] < 92.5);
});

test('projection: unproject round-trips', () => {
  const p = project(34.0689, -118.4452, origin);
  const ll = unproject(p, origin);
  near(ll.lat, 34.0689, 1e-9); near(ll.lon, -118.4452, 1e-9);
});

test('r1 rounds to 0.1 m and never yields -0', () => {
  assert.equal(r1(12.34), 12.3);
  assert.equal(r1(-12.36), -12.4);
  assert.ok(Object.is(r1(-0.01), 0));
});

test('ring orientation: signedArea / ensureCCW / ensureCW', () => {
  const ccw: XZ[] = [[0, 0], [10, 0], [10, 5], [0, 5]];
  const cw = ccw.slice().reverse();
  assert.equal(signedArea(ccw), 50);
  assert.equal(signedArea(cw), -50);
  assert.ok(isCCW(ccw)); assert.ok(!isCCW(cw));
  assert.deepEqual(ensureCCW(cw), ccw);
  assert.equal(ensureCCW(ccw), ccw);
  assert.ok(signedArea(ensureCW(ccw)) < 0);
});

test('cleanRing drops closing point, duplicates and spikes', () => {
  assert.deepEqual(cleanRing([[0, 0], [0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]), [[0, 0], [4, 0], [4, 4], [0, 4]]);
  assert.deepEqual(cleanRing([[0, 0], [4, 0], [8, 0], [4, 0], [4, 4], [0, 4]]), [[0, 0], [4, 0], [4, 4], [0, 4]]);
});

test('centroid, pointInRing, nearestOnRing', () => {
  const sq: XZ[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.deepEqual(centroid(sq), [5, 5]);
  assert.ok(pointInRing([5, 5], sq)); assert.ok(!pointInRing([15, 5], sq));
  const n = nearestOnRing(sq, [5, -3]);
  assert.deepEqual(n.point, [5, 0]); assert.equal(n.dist, 3); assert.equal(n.edge, 0);
});

test('simplify keeps shape within tolerance', () => {
  const line: XZ[] = [[0, 0], [5, 0.1], [10, 0], [10, 10]];
  assert.deepEqual(simplifyLine(line, 0.3), [[0, 0], [10, 0], [10, 10]]);
  assert.deepEqual(simplifyLine(line, 0.05), line);
  const ring: XZ[] = [[0, 0], [5, 0.05], [10, 0], [10, 5], [10, 10], [5, 10.1], [0, 10], [0.1, 5]];
  const s = simplifyRing(ring, 0.3);
  assert.equal(s.length, 4);
  near(Math.abs(signedArea(s)), 100, 1e-9);
});

test('clipping to the zone rectangle', () => {
  const rect = { minX: 0, maxX: 10, minZ: 0, maxZ: 10 };
  assert.deepEqual(clipLineToRect([[-5, 5], [5, 5], [15, 5]], rect), [[[0, 5], [5, 5], [10, 5]]]);
  assert.deepEqual(clipLineToRect([[-5, 5], [5, 5], [5, 20], [8, 20], [8, 5]], rect), [[[0, 5], [5, 5], [5, 10]], [[8, 10], [8, 5]]]);
  assert.deepEqual(clipLineToRect([[20, 20], [30, 30]], rect), []);
  const clipped = clipRingToRect([[-5, 2], [5, 2], [5, 8], [-5, 8]], rect);
  near(Math.abs(signedArea(clipped)), 30, 1e-9);
});

test('parseLength understands metres and feet', () => {
  assert.equal(parseLength('12'), 12);
  assert.equal(parseLength('12.5 m'), 12.5);
  near(parseLength('40 ft')!, 12.192, 1e-9);
  near(parseLength("10'6\"")!, 3.2004, 1e-9);
  assert.equal(parseLength('tall'), undefined);
  assert.equal(parseLength(undefined), undefined);
});

test('height derivation: height tag > levels*3.6+1 > default by kind; levels >= 1', () => {
  assert.deepEqual(deriveHeight({ height: '25', 'building:levels': '6' }, 'university'), { height: 25, levels: 6, levelsSource: 'osm' });
  assert.deepEqual(deriveHeight({ 'building:levels': '4' }, 'university'), { height: 15.4, levels: 4, levelsSource: 'osm' });
  assert.deepEqual(deriveHeight({ height: '30 ft' }, 'yes'), { height: 9.1, levels: 2, levelsSource: 'height' });
  assert.deepEqual(deriveHeight({}, 'dormitory'), { height: 18, levels: 5, levelsSource: 'default' });
  assert.deepEqual(deriveHeight({}, 'shed'), { height: 3, levels: 1, levelsSource: 'default' });
  assert.deepEqual(deriveHeight({}, 'some_unknown_kind'), { height: 10, levels: 3, levelsSource: 'default' });
  assert.deepEqual(deriveHeight({ 'building:levels': '0' }, 'roof'), { height: 4, levels: 1, levelsSource: 'default' });
  assert.deepEqual(deriveHeight({ height: '2' }, 'yes'), { height: 2, levels: 1, levelsSource: 'height' });
  assert.deepEqual(deriveHeight({ height: 'bogus', 'building:levels': '2.5' }, 'house'), { height: 10, levels: 3, levelsSource: 'osm' });
});

test('levels from a bare height tag: 4.0 m per storey, never the 10 storeys the old 3.6 m rule gave Royce and Powell', () => {
  assert.equal(levelsFromHeight(35.6), 9);  // Royce Hall towers: still wrong -> data/building-overrides.json says 3
  assert.equal(levelsFromHeight(38.8), 9);  // Powell Library tower
  assert.equal(levelsFromHeight(50), 12);   // Bunche Hall: registrar rooms go up to floor 11
  assert.equal(levelsFromHeight(26.1), 6);  // Public Affairs: rooms up to floor 6
  assert.equal(levelsFromHeight(15.1), 4);  // Canyon Point: a room on floor 4
  assert.equal(levelsFromHeight(6), 1);
  assert.equal(levelsFromHeight(0.4), 1);
  assert.deepEqual(deriveHeight({ height: '35.6' }, 'university'), { height: 35.6, levels: 9, levelsSource: 'height' });
  // a tagged storey count always wins over the height
  assert.deepEqual(deriveHeight({ height: '51.4', 'building:levels': '14' }, 'university'), { height: 51.4, levels: 14, levelsSource: 'osm' });
});

test('height derivation: building:part min height', () => {
  assert.deepEqual(deriveHeight({ height: '20', min_height: '12' }, 'part'), { height: 20, levels: 2, minHeight: 12, levelsSource: 'height' });
  assert.deepEqual(deriveHeight({ 'building:levels': '2', 'building:min_level': '3' }, 'part'), { height: 19, levels: 2, minHeight: 10.8, levelsSource: 'osm' });
  assert.deepEqual(deriveHeight({ height: '5', min_height: '8' }, 'part'), { height: 11, levels: 1, minHeight: 8, levelsSource: 'height' });
});

test('highway widths', () => {
  assert.equal(highwayWidth({ highway: 'footway' }), 2.5);
  assert.equal(highwayWidth({ highway: 'footway', footway: 'sidewalk' }), 2);
  assert.equal(highwayWidth({ highway: 'secondary', lanes: '4' }), 13.2);
  assert.equal(highwayWidth({ highway: 'residential', width: '20 ft' }), 6.1);
  assert.equal(highwayWidth({ highway: 'service', service: 'driveway' }), 3.5);
});

test('areaKind classification', () => {
  assert.equal(areaKind({ leisure: 'park' }), 'grass');
  assert.equal(areaKind({ natural: 'water' }), 'water');
  assert.equal(areaKind({ amenity: 'parking' }), 'parking');
  assert.equal(areaKind({ amenity: 'parking', parking: 'underground' }), undefined);
  assert.equal(areaKind({ amenity: 'parking', building: 'parking' }), undefined);
  assert.equal(areaKind({ highway: 'pedestrian', area: 'yes' }), 'plaza');
  assert.equal(areaKind({ leisure: 'track' }), 'track');
  assert.equal(areaKind({ golf: 'bunker' }), 'sand');
  assert.equal(areaKind({ natural: 'wood' }), 'forest');
  assert.equal(areaKind({ shop: 'bakery' }), undefined);
});

test('assembleRings joins split multipolygon members', () => {
  const { rings, incomplete } = assembleRings([['a', 'b', 'c'], ['e', 'd', 'c'], ['e', 'a']]);
  assert.equal(incomplete, false);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 5);
  assert.deepEqual(new Set(rings[0]), new Set(['a', 'b', 'c', 'd', 'e']));
  assert.equal(assembleRings([['a', 'b', 'c']]).incomplete, true);
});

test('tileBBox covers the bbox without gaps', () => {
  const tiles = tileBBox({ minLon: -118.456, minLat: 34.06, maxLon: -118.437, maxLat: 34.079 }, 0.005);
  assert.equal(tiles.length, 16);
  assert.equal(Math.min(...tiles.map(t => t.minLon)), -118.456);
  assert.equal(Math.max(...tiles.map(t => t.maxLat)), 34.079);
  for (const t of tiles) assert.ok(t.maxLon - t.minLon <= 0.005 + 1e-9 && t.maxLat - t.minLat <= 0.005 + 1e-9);
});

test('Grid.nearestDist equals the brute-force minimum over query() for the same rectangle', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const grid = new Grid(25);
  for (let i = 0; i < 400; i++) grid.add([rnd() * 600 - 300, rnd() * 600 - 300]);
  assert.equal(new Grid(25).nearestDist([0, 0], -100, 100, -100, 100), Infinity);
  for (let i = 0; i < 300; i++) {
    // rectangles of every size, some empty, some far from the points; p inside, on the edge of and outside the rectangle
    const x = rnd() * 900 - 450, z = rnd() * 900 - 450, w = rnd() * 250, h = rnd() * 250;
    const p: XZ = [x + rnd() * (w + 60) - 30, z + rnd() * (h + 60) - 30];
    let want = Infinity;
    for (const q of grid.query(x, x + w, z, z + h)) want = Math.min(want, Math.hypot(q[0] - p[0], q[1] - p[1]));
    assert.equal(grid.nearestDist(p, x, x + w, z, z + h), want);
  }
});

test('entrances: doorsteps of different buildings keep their distance (doors across an alley are staggered)', () => {
  const ll = (x: number, z: number) => { const p = unproject([x, z], origin); return `lat="${p.lat}" lon="${p.lon}"`; };
  // A (0..20 x 0..10) and B (0..20 x 13.2..23.2) face each other across a 3.2 m alley; the only footpath is a
  // short piece in the middle of the alley, so both buildings would pick x = 10; door spacing must push the
  // second door at least 2.3 m along its wall.
  const xml = `<?xml version="1.0"?><osm version="0.6">
    <node id="1" ${ll(0, 0)}/><node id="2" ${ll(0, 10)}/><node id="3" ${ll(20, 10)}/><node id="4" ${ll(20, 0)}/>
    <node id="5" ${ll(0, 13.2)}/><node id="6" ${ll(0, 23.2)}/><node id="7" ${ll(20, 23.2)}/><node id="8" ${ll(20, 13.2)}/>
    <node id="9" ${ll(9.5, 11.6)}/><node id="10" ${ll(10.5, 11.6)}/>
    <way id="100"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="building" v="yes"/></way>
    <way id="101"><nd ref="5"/><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="5"/><tag k="building" v="yes"/></way>
    <way id="102"><nd ref="9"/><nd ref="10"/><tag k="highway" v="footway"/></way>
  </osm>`;
  const cfg: ZoneConfig = {
    id: 'ucla', name: 'Test', origin, spawnNames: [], spawnHint: origin,
    bbox: { minLon: origin.lon - 0.002, maxLon: origin.lon + 0.002, minLat: origin.lat - 0.002, maxLat: origin.lat + 0.002 },
  };
  const { zone } = buildZone(cfg, parseOsmXml(xml));
  assert.deepEqual(validateZone(zone), []);
  const [a, b] = ['way/100', 'way/101'].map(id => zone.buildings.find(o => o.id === id)!.entrances);
  assert.deepEqual(a, [[10, 10]], 'first building: the alley wall point nearest the footpath');
  assert.equal(b.length, 1);
  assert.equal(b[0][1], 13.2, 'second building: still on its alley wall');
  assert.ok(Math.abs(b[0][0] - 10) >= 2.3, `door ${b[0]} is moved along the wall, away from the doorstep already taken`);
});

test('end to end: tiny synthetic OSM extract -> valid Zone', () => {
  const ll = (x: number, z: number) => { const p = unproject([x, z], origin); return `lat="${p.lat}" lon="${p.lon}"`; };
  const xml = `<?xml version="1.0"?><osm version="0.6">
    <node id="1" ${ll(0, 0)}/><node id="2" ${ll(0, 20)}/><node id="3" ${ll(30, 20)}/><node id="4" ${ll(30, 0)}/>
    <node id="5" ${ll(15, 0)}><tag k="entrance" v="main"/></node>
    <node id="10" ${ll(50, 0)}/><node id="11" ${ll(50, 20)}/><node id="12" ${ll(70, 20)}/><node id="13" ${ll(70, 0)}/>
    <node id="20" ${ll(-50, 30)}/><node id="21" ${ll(60, 30.1)}/><node id="22" ${ll(5000, 30)}/>
    <node id="30" ${ll(40, 40)}><tag k="natural" v="tree"/></node>
    <node id="31" ${ll(60, 34)}><tag k="highway" v="bus_stop"/><tag k="name" v="Test &amp; Stop"/></node>
    <way id="100"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="5"/><nd ref="1"/>
      <tag k="building" v="university"/><tag k="name" v="Test Hall"/><tag k="building:levels" v="3"/><tag k="short_name" v="TH;TESTH"/></way>
    <way id="101"><nd ref="10"/><nd ref="13"/><nd ref="12"/><nd ref="11"/><nd ref="10"/><tag k="building" v="yes"/></way>
    <way id="102"><nd ref="20"/><nd ref="21"/><nd ref="22"/><tag k="highway" v="footway"/></way>
    <relation id="7"><member type="node" ref="31" role="platform"/><tag k="type" v="route"/><tag k="route" v="bus"/><tag k="ref" v="U1"/><tag k="network" v="BruinBus"/></relation>
  </osm>`;
  const cfg: ZoneConfig = {
    id: 'ucla', name: 'Test', origin, spawnNames: [/^test hall$/i], spawnHint: origin,
    bbox: { minLon: origin.lon - 0.002, maxLon: origin.lon + 0.002, minLat: origin.lat - 0.002, maxLat: origin.lat + 0.002 },
  };
  const { zone, index } = buildZone(cfg, parseOsmXml(xml));
  assert.deepEqual(validateZone(zone), []);
  assert.equal(zone.buildings.length, 2);
  const hall = zone.buildings.find(b => b.id === 'way/100')!;
  assert.equal(hall.name, 'Test Hall');
  assert.equal(hall.height, 11.8); assert.equal(hall.levels, 3);
  assert.ok(signedArea(hall.footprint) > 0);
  assert.equal(hall.footprint.length, 4, 'collinear entrance node is simplified away');
  assert.deepEqual(hall.entrances, [[15, 0]]);
  const other = zone.buildings.find(b => b.id === 'way/101')!;
  assert.ok(signedArea(other.footprint) > 0, 'clockwise input is flipped');
  assert.equal(other.entrances.length, 1);
  assert.equal(other.entrances[0][1], 20, 'entrance synthesized on the edge nearest the footpath (south side)');
  assert.ok(other.entrances[0][0] >= 50 && other.entrances[0][0] <= 70);
  assert.equal(zone.paths.length, 1);
  assert.equal(zone.paths[0].points.length, 2, 'path simplified and clipped at the zone bounds');
  assert.equal(zone.paths[0].points[1][0], zone.bounds.maxX);
  assert.deepEqual(zone.trees, [[40, 40]]);
  assert.deepEqual(zone.busStops, [{ id: 'node/31', name: 'Test & Stop', pos: [60, 34], routes: ['BruinBus U1'] }]);
  assert.deepEqual(index, [{ id: 'way/100', name: 'Test Hall', altNames: ['TH', 'TESTH'], centroid: [15, 10], levels: 3, height: 11.8, levelsSource: 'osm' }]);
  assert.equal(hall.levelsSource, 'osm');
  assert.equal(other.levelsSource, 'default');
  assert.ok(!zone.buildings.some(b => pointInRing(zone.spawn, b.footprint)), 'spawn is outside buildings');
});

test('index evidence beyond names: named building:parts, POI nodes, addresses; documented overrides', () => {
  const ll = (x: number, z: number) => { const p = unproject([x, z], origin); return `lat="${p.lat}" lon="${p.lon}"`; };
  const sq = (id: number, x: number, z: number, w: number, d: number) =>
    `<node id="${id}" ${ll(x, z)}/><node id="${id + 1}" ${ll(x, z + d)}/><node id="${id + 2}" ${ll(x + w, z + d)}/><node id="${id + 3}" ${ll(x + w, z)}/>`;
  const ring = (id: number) => `<nd ref="${id}"/><nd ref="${id + 1}"/><nd ref="${id + 2}"/><nd ref="${id + 3}"/><nd ref="${id}"/>`;
  const xml = `<?xml version="1.0"?><osm version="0.6">
    ${sq(10, 0, 0, 40, 40)}${sq(20, 5, 5, 20, 20)}${sq(30, 100, 0, 60, 60)}${sq(40, 200, 0, 30, 30)}${sq(50, 300, 0, 30, 30)}
    <node id="60" ${ll(110, 10)}><tag k="office" v="research"/><tag k="name" v="Slichter Hall"/></node>
    <node id="61" ${ll(150, 50)}><tag k="office" v="research"/><tag k="name" v="Geology"/></node>
    <node id="62" ${ll(120, 30)}><tag k="amenity" v="cafe"/><tag k="name" v="Some Cafe"/></node>
    <node id="63" ${ll(215, 15)}><tag k="department" v="music"/><tag k="name" v="School of Music"/></node>
    <way id="1">${ring(10)}<tag k="building" v="yes"/><tag k="name" v="Parking 5"/></way>
    <way id="2">${ring(20)}<tag k="building:part" v="university"/><tag k="name" v="Marion Anderson Hall"/></way>
    <way id="3">${ring(30)}<tag k="building" v="yes"/><tag k="height" v="27.4"/></way>
    <way id="4">${ring(40)}<tag k="building" v="university"/><tag k="name" v="Rosenfeld Hall"/><tag k="height" v="35.6"/>
      <tag k="addr:housenumber" v="700"/><tag k="addr:street" v="Westwood Plaza"/></way>
    <way id="5">${ring(50)}<tag k="building" v="university"/><tag k="name" v="Tagged Hall"/><tag k="building:levels" v="8"/></way>
  </osm>`;
  const cfg: ZoneConfig = {
    id: 'ucla', name: 'Test', origin, spawnNames: [], spawnHint: origin,
    bbox: { minLon: origin.lon - 0.005, maxLon: origin.lon + 0.005, minLat: origin.lat - 0.002, maxLat: origin.lat + 0.002 },
  };
  const { zone, index, stats } = buildZone(cfg, parseOsmXml(xml), {
    buildingOverrides: {
      'way/4': { levels: 3, why: 'towers, not storeys', source: 'test' },
      'way/5': { levels: 9, basementLevels: 1, name: 'Renamed Hall', why: 'rooms on floor 9', source: 'test' },
      'way/999': { levels: 2, why: 'unknown id', source: 'test' },
    },
  });
  assert.deepEqual(validateZone(zone), []);
  const b = (id: string) => zone.buildings.find(x => x.id === id)!;
  // a named part keeps its identity (name, an index entry flagged as part) but, like every building:part, has no
  // door: the index names the outline that contains it, which is where its rooms are placed
  assert.equal(b('way/2').kind, 'part');
  assert.equal(b('way/2').name, 'Marion Anderson Hall');
  assert.equal(b('way/2').entrances.length, 0);
  assert.equal(b('way/1').entrances.length, 1);
  assert.equal(stats.namedParts, 1);
  // an unnamed footprint takes the names of the research POI nodes inside it (sorted), not the cafe's
  assert.equal(b('way/3').name, 'Geology / Slichter Hall');
  assert.deepEqual(stats.poiNamedBuildings, ['way/3']);
  assert.equal(b('way/3').levels, 7); assert.equal(b('way/3').levelsSource, 'height');
  // overrides: levels (height tag kept), basement, rename; unknown ids are reported
  assert.equal(b('way/4').levels, 3); assert.equal(b('way/4').levelsSource, 'override'); assert.equal(b('way/4').height, 35.6);
  assert.equal(b('way/5').levels, 9); assert.equal(b('way/5').basementLevels, 1); assert.equal(b('way/5').name, 'Renamed Hall');
  assert.deepEqual(stats.overridesApplied.sort(), ['way/4', 'way/5']);
  assert.deepEqual(stats.overridesUnused, ['way/999']);
  const ix = (id: string) => index.find(e => e.id === id)!;
  assert.deepEqual(index.map(e => e.id), ['way/1', 'way/2', 'way/3', 'way/4', 'way/5']);
  assert.equal(ix('way/2').part, true);
  assert.equal(ix('way/2').partOf, 'way/1');
  assert.deepEqual(ix('way/1').altNames, [], 'the part name is separate evidence, not an alias of the outline');
  assert.deepEqual(ix('way/3').poiNames, ['Geology', 'Slichter Hall']);
  assert.deepEqual(ix('way/4').poiNames, ['School of Music']);
  assert.deepEqual(ix('way/4').addr, ['700 Westwood Plaza']);
  assert.equal(ix('way/4').levels, 3);
  assert.deepEqual(ix('way/5').altNames, ['Tagged Hall'], 'the OSM name stays matchable after a rename');
  assert.equal(ix('way/5').basementLevels, 1);
});

test('override ignoreOsmHeight: a documented-wrong height tag is dropped (levels row, kind default, or building:levels)', () => {
  const origin = { lat: 34.071, lon: -118.444 };
  const ll = (x: number, z: number) => { const p = unproject([x, z], origin); return `lat="${p.lat}" lon="${p.lon}"`; };
  const sq = (id: number, x: number) => [[0, 0], [0, 30], [30, 30], [30, 0]].map(([dx, dz], i) => `<node id="${id + i}" ${ll(x + dx, dz)}/>`).join('');
  const ring = (id: number) => `<nd ref="${id}"/><nd ref="${id + 1}"/><nd ref="${id + 2}"/><nd ref="${id + 3}"/><nd ref="${id}"/>`;
  const xml = `<?xml version="1.0"?><osm version="0.6">${sq(10, 0)}${sq(20, 50)}${sq(30, 100)}${sq(40, 150)}
    <way id="1">${ring(10)}<tag k="building" v="university"/><tag k="name" v="Life Sciences"/><tag k="height" v="67.1"/></way>
    <way id="2">${ring(20)}<tag k="building" v="yes"/><tag k="name" v="Clinic"/><tag k="height" v="68.3"/></way>
    <way id="3">${ring(30)}<tag k="building" v="dormitory"/><tag k="name" v="Tagged"/><tag k="height" v="60"/><tag k="building:levels" v="4"/></way>
    <way id="4">${ring(40)}<tag k="building" v="university"/><tag k="name" v="Kept"/><tag k="height" v="67.1"/></way>
  </osm>`;
  const cfg: ZoneConfig = {
    id: 'ucla', name: 'Test', origin, spawnNames: [], spawnHint: origin,
    bbox: { minLon: origin.lon - 0.005, maxLon: origin.lon + 0.005, minLat: origin.lat - 0.002, maxLat: origin.lat + 0.002 },
  };
  const ok = { why: 'height is not credible', source: 'test fixture' };
  const { zone } = buildZone(cfg, parseOsmXml(xml), {
    buildingOverrides: { 'way/1': { levels: 5, ignoreOsmHeight: true, ...ok }, 'way/2': { ignoreOsmHeight: true, ...ok }, 'way/3': { ignoreOsmHeight: true, ...ok } },
  });
  const b = (id: string) => zone.buildings.find(x => x.id === id)!;
  assert.deepEqual([b('way/1').height, b('way/1').levels, b('way/1').levelsSource], [19, 5, 'override']);   // 5 * 3.6 + 1
  assert.deepEqual([b('way/2').height, b('way/2').levels, b('way/2').levelsSource], [10, 3, 'default']);    // kind default
  assert.deepEqual([b('way/3').height, b('way/3').levels, b('way/3').levelsSource], [15.4, 4, 'osm']);      // 4 * 3.6 + 1
  assert.deepEqual([b('way/4').height, b('way/4').levels, b('way/4').levelsSource], [67.1, 17, 'height']);  // untouched without a row
});

test('implausibly low tagged heights fall back to the kind default (parts keep theirs)', () => {
  assert.deepEqual(deriveHeight({ height: '0.4' }, 'parking'), { height: 12, levels: 3, levelsSource: 'default' });
  assert.deepEqual(deriveHeight({ height: '1.9' }, 'house'), { height: 7, levels: 2, levelsSource: 'default' });
  assert.deepEqual(deriveHeight({ height: '0.4', 'building:levels': '4' }, 'yes'), { height: 15.4, levels: 4, levelsSource: 'osm' });
  assert.deepEqual(deriveHeight({ height: '1.5' }, 'part'), { height: 1.5, levels: 1, levelsSource: 'height' });
});

test('entrances: blocked OSM doors are dropped, doors are synthesized on a walkable wall, enclosed outlines get none; names from parts/departments', () => {
  const ll = (x: number, z: number) => { const p = unproject([x, z], origin); return `lat="${p.lat}" lon="${p.lon}"`; };
  // A (0..30 x 0..20) and B (30..60 x 0..20) share the wall x=30; node 5 is an entrance ON that shared wall.
  // A footpath runs inside B, right next to the shared wall, so the old "nearest footpath" rule put A's door there.
  // C (10..14 x 8..12) lies entirely inside A. D is unnamed and holds a department node; a named part sits in B.
  const xml = `<?xml version="1.0"?><osm version="0.6">
    <node id="1" ${ll(0, 0)}/><node id="2" ${ll(0, 20)}/><node id="3" ${ll(30, 20)}/><node id="4" ${ll(30, 0)}/>
    <node id="5" ${ll(30, 10)}><tag k="entrance" v="yes"/></node>
    <node id="6" ${ll(60, 0)}/><node id="7" ${ll(60, 20)}/>
    <node id="10" ${ll(10, 8)}/><node id="11" ${ll(10, 12)}/><node id="12" ${ll(14, 12)}/><node id="13" ${ll(14, 8)}/>
    <node id="20" ${ll(32, 6)}/><node id="21" ${ll(32, 14)}/>
    <node id="22" ${ll(-40, -6)}/><node id="23" ${ll(100, -6)}/>
    <node id="30" ${ll(0, 60)}/><node id="31" ${ll(0, 80)}/><node id="32" ${ll(20, 80)}/><node id="33" ${ll(20, 60)}/>
    <node id="34" ${ll(10, 70)}><tag k="office" v="research"/><tag k="name" v="Geology"/></node>
    <node id="35" ${ll(12, 72)}><tag k="office" v="research"/><tag k="name" v="Hall B"/></node>
    <node id="40" ${ll(40, 5)}/><node id="41" ${ll(40, 15)}/><node id="42" ${ll(50, 15)}/><node id="43" ${ll(50, 5)}/>
    <way id="100"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="5"/><nd ref="4"/><nd ref="1"/><tag k="building" v="university"/><tag k="name" v="Hall A"/></way>
    <way id="101"><nd ref="4"/><nd ref="5"/><nd ref="3"/><nd ref="7"/><nd ref="6"/><nd ref="4"/><tag k="building" v="university"/><tag k="name" v="Hall B"/>
      <tag k="addr:housenumber" v="700"/><tag k="addr:street" v="Westwood Plaza"/></way>
    <way id="102"><nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="13"/><nd ref="10"/><tag k="building" v="yes"/></way>
    <way id="103"><nd ref="20"/><nd ref="21"/><tag k="highway" v="footway"/></way>
    <way id="104"><nd ref="22"/><nd ref="23"/><tag k="highway" v="footway"/></way>
    <way id="105"><nd ref="30"/><nd ref="31"/><nd ref="32"/><nd ref="33"/><nd ref="30"/><tag k="building" v="yes"/></way>
    <way id="106"><nd ref="40"/><nd ref="41"/><nd ref="42"/><nd ref="43"/><nd ref="40"/><tag k="building:part" v="yes"/><tag k="name" v="Convocation Hall"/><tag k="min_height" v="6"/><tag k="height" v="12"/></way>
  </osm>`;
  const cfg: ZoneConfig = {
    id: 'ucla', name: 'Test', origin, spawnNames: [], spawnHint: origin,
    bbox: { minLon: origin.lon - 0.002, maxLon: origin.lon + 0.002, minLat: origin.lat - 0.002, maxLat: origin.lat + 0.002 },
  };
  const { zone, index, stats } = buildZone(cfg, parseOsmXml(xml));
  assert.deepEqual(validateZone(zone), []);
  const by = (id: string) => zone.buildings.find(b => b.id === id)!;
  assert.equal(stats.blockedOsmEntrances, 2, 'the shared-wall entrance node is unusable for both buildings');
  assert.deepEqual(stats.noEntrance, ['way/102']);
  assert.deepEqual(by('way/102').entrances, []);
  for (const id of ['way/100', 'way/101', 'way/105']) {
    const b = by(id);
    assert.equal(b.entrances.length, 1, id);
    const e = b.entrances[0];
    assert.ok(nearestOnRing(b.footprint, e).dist < 0.2);
    // the doorstep (1.2 m out) is outside every other outline
    const c = b.centroid, d = Math.hypot(e[0] - c[0], e[1] - c[1]);
    const out: [number, number] = [e[0] + ((e[0] - c[0]) / d) * 1.5, e[1] + ((e[1] - c[1]) / d) * 1.5];
    assert.ok(!zone.buildings.some(o => o.kind !== 'part' && pointInRing(out, o.footprint)), `${id} door ${e} opens into a building`);
  }
  assert.equal(by('way/100').entrances[0][1], 0, 'Hall A: door on the north wall facing the outdoor footpath, not on the shared wall');
  assert.notEqual(by('way/100').entrances[0][0], 30);
  // names
  assert.equal(by('way/105').name, 'Geology', 'unnamed outline named after its department node (a name of another building is skipped)');
  assert.deepEqual(stats.namedFromPois, ['way/105 "Geology"']);
  const ix = (id: string) => index.find(e => e.id === id)!;
  // the named part inside Hall B is indexed as a part of that outline (rooms matched by its name go to Hall B)
  assert.deepEqual(ix('way/101').altNames, []);
  assert.deepEqual({ name: ix('way/106').name, part: ix('way/106').part, partOf: ix('way/106').partOf }, { name: 'Convocation Hall', part: true, partOf: 'way/101' });
  assert.deepEqual(by('way/106').entrances, [], 'parts never get a door');
  assert.deepEqual(ix('way/101').addr, ['700 Westwood Plaza']);
  assert.deepEqual(ix('way/105').poiNames, ['Geology', 'Hall B']);
  assert.equal(ix('way/105').name, 'Geology');
});
