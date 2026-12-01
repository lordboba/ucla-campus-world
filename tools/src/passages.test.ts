// Passages pipeline (passages-lib.ts) on synthetic data + the published client/public/world/passages.json.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { PassageFile, Zone } from '../../shared/types.ts';
import { emptyData } from './osm-fetch.ts';
import { pointInRing } from './osm-geo.ts';
import { buildPassages, clearanceOf, cutBuilding, parseLength, passageKind, runsInside, validatePassages, widthOf } from './passages-lib.ts';
import { PASSAGES_FILE } from './passages.ts';
import { area, bufferLine } from '../../shared/polyclip.ts';
import { readZone } from './pois.ts';

const sq = (x: number, z: number, w: number, h = w): [number, number][] => [[x, z], [x + w, z], [x + w, z + h], [x, z + h]];

test('tags: kind, width (width > lanes > default), clearance (maxheight in feet / metres, capped by the building)', () => {
  assert.equal(passageKind({ highway: 'footway', tunnel: 'building_passage' }), 'passage');
  assert.equal(passageKind({ highway: 'footway', covered: 'colonnade' }), 'covered');
  assert.equal(passageKind({ highway: 'footway', tunnel: 'yes' }), undefined);
  assert.equal(parseLength(`13'10"`)!.toFixed(2), '4.22');
  assert.deepEqual(widthOf({ highway: 'service', width: '5' }, 'passage'), { width: 5, src: 'osm' });
  assert.deepEqual(widthOf({ highway: 'service', lanes: '2' }, 'passage'), { width: 6.6, src: 'lanes' });
  assert.equal(widthOf({ highway: 'footway' }, 'arcade').src, 'default');
  assert.equal(clearanceOf({ highway: 'service', maxheight: `13'10"` }, 20).src, 'osm');
  assert.equal(clearanceOf({ highway: 'footway' }, 3.5).clearance, 2.5);   // never above the building's height - 1 m
});

test('cutBuilding: a passage splits the mass; the piece over it starts at the clearance; area is conserved', () => {
  const b = { footprint: sq(0, 0, 20), height: 12 };
  const strip = bufferLine([[10, -1], [10, 21]], 3) as [number, number][];
  const pieces = cutBuilding(b, [{ strip, clearance: 4 }]);
  const full = pieces.filter((p) => !p.minHeight), over = pieces.filter((p) => p.minHeight);
  assert.equal(full.length, 2);
  assert.equal(over.length, 1);
  assert.equal(over[0].minHeight, 4);
  const A = (ps: typeof pieces) => ps.reduce((s, p) => s + Math.abs(area(p.ring as [number, number][])), 0);
  assert.ok(Math.abs(A(full) - 340) < 0.5 && Math.abs(A(over) - 60) < 0.5, `${A(full)} ${A(over)}`);
  // nothing of the full-height mass is left inside the opening
  for (const p of full) assert.ok(!pointInRing([10, 10], p.ring));
});

test('runsInside: the part of a way inside an outline, extended 1 m', () => {
  const runs = runsInside([[-5, 5], [25, 5]], sq(0, 0, 20));
  assert.equal(runs.length, 1);
  assert.ok(runs[0].enter && runs[0].exit);
  assert.ok(runs[0].pts[0][0] < -0.5 && runs[0].pts[runs[0].pts.length - 1][0] > 20.5);
});

test('buildPassages: a building passage through a synthetic hall, with mouths at both walls', () => {
  const d = emptyData(), origin = { lat: 34, lon: -118 };
  const node = (id: string, x: number, z: number) => d.nodes.set(id, { id, lat: origin.lat - z / 110540, lon: origin.lon + x / (Math.cos((origin.lat * Math.PI) / 180) * 111320) });
  node('1', 10, -5); node('2', 10, 25);
  d.ways.set('9', { id: '9', nodes: ['1', '2'], tags: { highway: 'footway', tunnel: 'building_passage' } });
  const zone = { origin, buildings: [{ id: 'way/1', name: 'Hall', kind: 'university', footprint: sq(0, 0, 20), height: 12, levels: 3, centroid: [10, 10], entrances: [] }] } as unknown as Zone;
  const pb = buildPassages('ucla', d, zone, [], new Set());
  assert.equal(pb.passages.length, 1);
  const p = pb.passages[0];
  assert.equal(p.kind, 'passage');
  assert.equal(p.mouths.length, 2);
  assert.ok(Math.abs(Math.abs(p.mouths[0].out[1]) - 1) < 0.01);
  assert.equal(pb.forms.length, 1);
  assert.deepEqual(validatePassages(pb, zone), []);
});

test('published passages.json: valid against ucla.json; the Strathmore underpass and the audited passages are there', () => {
  const f: PassageFile = JSON.parse(readFileSync(PASSAGES_FILE, 'utf8'));
  const zone = readZone('ucla');
  assert.deepEqual(validatePassages({ ...f, onStructure: f.onStructure }, zone), []);
  const st = f.passages.find((p) => p.id === 'override/strathmore-place')!;
  assert.equal(st.kind, 'underpass');
  assert.ok(st.approximate);
  assert.ok(f.extraBuildings.some((b) => b.id === 'synthetic/strathmore-place-deck' && (b.minHeight ?? 0) >= 4));
  assert.ok(f.restoredWays.some((r) => r.line.id === 'way/24783494'));
  for (const id of ['way/1065595804', 'way/229938449', 'way/231693971']) assert.ok(f.passages.some((p) => p.id === id), id);
  assert.ok(f.onStructure.includes('way/810515192'));
});

test('raised floor: a passage above the sagging ground inside its building gets a floor from the ground outside its mouths', async () => {
  const { mouthFloors } = await import('./passages-lib.ts');
  // ground: plaza at 13 m outside x < 0 and x > 20, a pit down to 8 m inside (0..20)
  const lidar = { heightAt: (x: number) => (x < 0 || x > 20 ? 13 : 8) };
  const P: [number, number][] = [[-1, 0], [21, 0]];
  const outside = (q: [number, number]) => q[0] < 0 || q[0] > 20;
  assert.deepEqual(mouthFloors(P, outside, lidar), [13, 13]);
  // a dead end inside the building takes the other end's floor
  assert.deepEqual(mouthFloors([[-1, 0], [10, 0]], outside, lidar), [13, 13]);
});

test('published: the Geology passage (playtest) has a raised floor at plaza level and its soffit above it', () => {
  const f: PassageFile = JSON.parse(readFileSync(PASSAGES_FILE, 'utf8'));
  const p = f.passages.find((x) => x.id === 'way/231647232')!;
  for (const s of p.strips!) { assert.ok(s.floor && s.floor[0] > 12.5 && s.floor[1] > 12.5, JSON.stringify(s.floor)); }
  const form = f.forms.find((x) => x.buildingId === 'relation/6287595')!;
  assert.ok(form.pieces.some((q) => q.height !== undefined), 'fill under the raised floor');
});
