import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyData } from './osm-fetch.ts';
import { buildCrossings, buildIntersections, buildSigns, roadIndex, roadWidthOf } from './traffic-lib.ts';

const origin = { lat: 34, lon: -118 };
function world() {
  const d = emptyData();
  const node = (id: string, x: number, z: number, tags?: Record<string, string>) => d.nodes.set(id, { id, lat: origin.lat - z / 110540, lon: origin.lon + x / (Math.cos((origin.lat * Math.PI) / 180) * 111320), ...(tags ? { tags } : {}) });
  // a + junction at (0,0): A runs west-east, B north-south; signal nodes 8 m before the junction on three legs
  node('c', 0, 0); node('w', -60, 0); node('e', 60, 0); node('n', 0, -60); node('s', 0, 60);
  node('sw', -8, 0, { highway: 'traffic_signals', 'traffic_signals:direction': 'forward' });
  node('se', 8, 0, { highway: 'traffic_signals' }); node('sn', 0, -8, { highway: 'traffic_signals' });
  node('x', 20, 0, { highway: 'crossing', crossing: 'traffic_signals', 'crossing:markings': 'zebra' });
  node('st', 0, 40, { highway: 'stop', direction: 'backward' });
  d.ways.set('1', { id: '1', nodes: ['w', 'sw', 'c', 'se', 'x', 'e'], tags: { highway: 'secondary', name: 'A', lanes: '2' } });
  d.ways.set('2', { id: '2', nodes: ['n', 'sn', 'c', 'st', 's'], tags: { highway: 'residential', name: 'B' } });
  return d;
}

test('signal nodes around one junction become one intersection with four approaches', () => {
  const d = world(), ri = roadIndex(d, origin);
  const ints = buildIntersections('ucla', d, ri, () => true);
  assert.equal(ints.length, 1);
  assert.ok(Math.hypot(ints[0].center[0], ints[0].center[1]) < 0.5);
  assert.equal(ints[0].approaches.length, 4);
  assert.deepEqual(ints[0].approaches.map((a) => a.name).sort(), ['A', 'A', 'B', 'B']);
  const xs = buildCrossings('ucla', d, ri, () => true, ints);
  assert.equal(xs.length, 1);
  assert.equal(xs[0].intersectionId, ints[0].id);
  assert.ok(Math.abs(Math.abs(xs[0].roadDir[0]) - 1) < 0.01);
  // stop direction=backward on way 2 (drawn north -> south): it addresses traffic driving north, arriving from the south
  const [st] = buildSigns('ucla', d, ri, () => true);
  assert.deepEqual(st.faces, [[0, 1]]);
});

test('road width: width tag > lanes > class default', () => {
  assert.equal(roadWidthOf({ highway: 'primary', width: '12' }), 12);
  assert.equal(roadWidthOf({ highway: 'primary', lanes: '2', oneway: 'yes' }), 6.8);
  assert.equal(roadWidthOf({ highway: 'service' }), 5);
});
