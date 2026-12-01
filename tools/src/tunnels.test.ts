// Tests over the PUBLISHED client/public/world/tunnels.json (+ generator determinism when the OSM tile cache is present).
// Run: cd tools && npx tsx --test src/tunnels.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import type { TunnelFile, XZ, Zone } from '../../shared/types.ts';
import { inRect, lineLength, nearestOnRing, pointInRing } from './osm-geo.ts';
import { RAW_DIR, TUNNEL_FILE, ZONE_FILE, generate, serialize } from './tunnels.ts';
import { buildTunnelFile, depthAt, validateTunnels, type OsmTunnelExtract } from './tunnels-lib.ts';

const zone: Zone = JSON.parse(readFileSync(ZONE_FILE, 'utf8'));
const file: TunnelFile = JSON.parse(readFileSync(TUNNEL_FILE, 'utf8'));
const nodes = new Map(file.nodes.map(n => [n.id, n]));
const buildings = new Map(zone.buildings.map(b => [b.id, b]));
const isXZ = (p: unknown): p is XZ => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && Number.isFinite(v));
const near = (a: XZ, b: XZ, tol = 0.05) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;

test('schema: header, nodes, segments, passages, culverts, stamps', () => {
  assert.equal(file.zone, 'ucla');
  assert.ok(!Number.isNaN(Date.parse(file.generatedAt)));
  assert.match(file.attribution, /OpenStreetMap/);
  assert.ok(file.nodes.length > 0 && file.segments.length > 0);
  for (const n of file.nodes) {
    assert.match(n.id, /^tn\d{3}$/);
    assert.ok(isXZ(n.pos), n.id);
    assert.ok(typeof n.y === 'number' && n.y <= 0 && n.y >= -8, `${n.id} y=${n.y}`);
    assert.ok(['junction', 'access', 'chamber', 'deadend'].includes(n.kind), n.id);
    if (n.kind === 'access') {
      assert.ok(['basement-door', 'hatch', 'stair', 'portal'].includes(n.accessKind!), n.id);
      assert.ok(isXZ(n.surfacePos), `${n.id} surfacePos`);
      assert.ok(n.label && n.label.startsWith('↑ '), `${n.id} label`);
      if (n.accessKind === 'basement-door') assert.ok(n.buildingId, `${n.id} buildingId`);
    } else assert.equal(n.accessKind, undefined, n.id);
    if (n.kind === 'chamber') assert.ok(Array.isArray(n.size) && n.size.length === 3 && n.label, `${n.id} chamber size/label`);
    if (n.kind === 'junction') assert.ok(n.label, `${n.id} junction signage`);
    if (n.accessKind === 'portal') assert.ok(n.osmNodeId && n.y === 0, n.id);
  }
  for (const s of file.segments) {
    assert.ok(Array.isArray(s.points) && s.points.length >= 2 && s.points.every(isXZ), s.id);
    assert.ok(['osm', 'procedural'].includes(s.source), s.id);
    assert.ok(['utility', 'pedestrian', 'underpass', 'service'].includes(s.kind), s.id);
    assert.ok(s.width >= 1.5 && s.width <= 12 && s.height >= 2 && s.height <= 6, s.id);
    assert.ok(Math.abs(s.length - lineLength(s.points)) < 0.11, `${s.id} length`);
    if (s.source === 'osm') { assert.match(s.osmId!, /^way\/\d+$/); assert.equal(s.role, undefined); }
    else { assert.equal(s.osmId, undefined); assert.ok(['trunk', 'lateral', 'spur', 'link'].includes(s.role!), s.id); assert.ok(s.name, s.id); }
  }
  for (const p of file.passages) { assert.match(p.osmId, /^way\/\d+$/); assert.ok(p.points.length >= 2 && p.points.every(isXZ)); assert.ok(p.width > 0 && p.highway); }
  for (const c of file.culverts) { assert.match(c.osmId, /^way\/\d+(#\d+)?$/); assert.ok(c.points.length >= 2 && c.points.every(isXZ)); assert.ok(c.y < 0 && c.waterway); }
});

test('ids are unique', () => {
  assert.equal(nodes.size, file.nodes.length);
  assert.equal(new Set(file.segments.map(s => s.id)).size, file.segments.length);
  assert.equal(new Set(file.stamps.map(s => s.id)).size, file.stamps.length);
  assert.equal(new Set(file.nodes.map(n => n.pos.join(','))).size, file.nodes.length, 'two nodes share a position');
});

test('segments join their end nodes, are not degenerate and stay inside the zone', () => {
  for (const s of file.segments) {
    const a = nodes.get(s.a), b = nodes.get(s.b);
    assert.ok(a && b, `${s.id} end nodes`);
    assert.notEqual(s.a, s.b, `${s.id} is a self loop`);
    assert.ok(near(s.points[0], a.pos), `${s.id} starts at ${s.a}`);
    assert.ok(near(s.points[s.points.length - 1], b.pos), `${s.id} ends at ${s.b}`);
    assert.ok(s.length >= 1, `${s.id} zero length`);
    for (let i = 1; i < s.points.length; i++) assert.ok(!near(s.points[i - 1], s.points[i], 0.01), `${s.id} repeated point`);
    for (const p of s.points) assert.ok(inRect(p, zone.bounds), `${s.id} leaves the zone`);
  }
  for (const n of file.nodes) assert.ok(inRect(n.pos, zone.bounds), n.id);
  for (const l of [...file.passages, ...file.culverts]) for (const p of l.points) assert.ok(inRect(p, zone.bounds), l.osmId);
});

test('graph is connected: every node is reachable from every access', () => {
  const adj = new Map<string, string[]>();
  for (const s of file.segments) { adj.set(s.a, [...(adj.get(s.a) ?? []), s.b]); adj.set(s.b, [...(adj.get(s.b) ?? []), s.a]); }
  const start = file.nodes.find(n => n.kind === 'access')!;
  const seen = new Set([start.id]);
  const queue = [start.id];
  while (queue.length) for (const n of adj.get(queue.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  assert.deepEqual(file.nodes.filter(n => !seen.has(n.id)).map(n => n.id), []);
  for (const n of file.nodes) {
    const deg = (adj.get(n.id) ?? []).length;
    assert.ok(deg >= 1, `${n.id} is isolated`);
    if (n.kind === 'deadend') assert.equal(deg, 1, `${n.id} dead end degree`);
  }
});

test('procedural segments are rectilinear and only meet at nodes; validateTunnels is clean', () => {
  for (const s of file.segments) {
    if (s.source !== 'procedural' || s.name === 'Cross-passage') continue;
    for (let i = 1; i < s.points.length; i++) {
      const a = s.points[i - 1], b = s.points[i];
      assert.ok(Math.abs(a[0] - b[0]) < 1e-6 || Math.abs(a[1] - b[1]) < 1e-6, `${s.id} is not axis-aligned`);
    }
  }
  assert.deepEqual(validateTunnels(file, zone), []);
});

test('building accesses reference ucla.json buildings and sit at their footprint', () => {
  const served = new Set<string>();
  for (const n of file.nodes) {
    if (!n.buildingId) continue;
    const b = buildings.get(n.buildingId);
    assert.ok(b, `${n.id}: unknown building ${n.buildingId}`);
    if (n.kind !== 'access') continue;
    const d = pointInRing(n.pos, b.footprint) ? 0 : nearestOnRing(b.footprint, n.pos).dist;
    assert.ok(d <= 6, `${n.id}: ${d.toFixed(1)} m outside ${b.name}`);
    assert.ok(nearestOnRing(b.footprint, n.surfacePos!).dist <= 6, `${n.id}: surfacePos is not on the footprint of ${b.name}`);
    assert.ok(n.label!.includes(b.name!), `${n.id}: label names the building`);
    assert.ok(!served.has(b.id), `${b.name} has two basement doors`);
    served.add(b.id);
  }
  assert.ok(served.size >= 30, `only ${served.size} buildings served`);
  const names = [...served].map(id => buildings.get(id)!.name!).join(' | ');
  for (const re of [/Royce Hall/, /Powell Library/, /Kerckhoff/, /Ackerman/, /Boelter/, /Math Sciences/, /Bunche/, /Murphy Hall/, /Pauley/, /Center for Health Sciences/]) assert.match(names, re);
  const hill = [...served].filter(id => /sproul|rieber|de neve|covel|dykstra|hedrick/i.test(buildings.get(id)!.name!));
  assert.ok(hill.length >= 2, 'the Hill branch reaches at least two dorms / commons');
});

test('outdoor accesses, chambers, dead ends, depth and cross-sections', () => {
  const outdoor = file.nodes.filter(n => n.accessKind === 'hatch' || n.accessKind === 'stair');
  assert.ok(outdoor.length >= 4 && outdoor.length <= 8, `${outdoor.length} outdoor accesses`);
  for (const n of outdoor) {
    const inside = zone.buildings.find(b => b.kind !== 'part' && pointInRing(n.surfacePos!, b.footprint) && !(b.holes ?? []).some(h => pointInRing(n.surfacePos!, h)));
    assert.equal(inside?.name ?? inside?.id, undefined, `${n.label} comes up inside a building`);
  }
  const chambers = file.nodes.filter(n => n.kind === 'chamber');
  assert.ok(chambers.length >= 2 && chambers.length <= 4);
  assert.ok(file.nodes.filter(n => n.kind === 'deadend').length >= 4);
  for (const n of file.nodes) {
    if (n.osmNodeId) continue;
    assert.ok(n.y <= -3.5 && n.y >= -7.5, `${n.id} depth ${n.y}`);
    if (n.kind !== 'chamber') assert.equal(n.y, depthAt(n.pos), `${n.id} depth is the deterministic depth field`);
  }
  for (const s of file.segments) if (s.source === 'procedural') {
    assert.ok(s.width >= 2.4 && s.width <= 3, s.id);
    assert.equal(s.height, 2.6, s.id);
  }
});

test('disclaimer says plainly that the procedural network is an approximation', () => {
  assert.match(file.disclaimer, /approximation/i);
  assert.match(file.disclaimer, /procedural/i);
  assert.match(file.disclaimer, /not the real/i);
  assert.match(file.disclaimer, /not published/i);
});

test('procedural and OSM parts are both labelled', () => {
  const proc = file.segments.filter(s => s.source === 'procedural');
  assert.ok(proc.length > 0);
  assert.ok(proc.filter(s => s.role === 'trunk').length >= 5);
  // every real segment must be reachable only through data that carries its OSM id
  for (const s of file.segments.filter(x => x.source === 'osm')) assert.ok(nodes.get(s.a)!.osmNodeId && nodes.get(s.b)!.osmNodeId, s.id);
});

test('stamps: 10-14, on existing nodes, distinct spots, named and annotated', () => {
  assert.ok(file.stamps.length >= 10 && file.stamps.length <= 14, `${file.stamps.length} stamps`);
  assert.equal(new Set(file.stamps.map(s => s.nodeId)).size, file.stamps.length);
  assert.equal(new Set(file.stamps.map(s => s.name)).size, file.stamps.length);
  for (const s of file.stamps) { assert.ok(nodes.has(s.nodeId), s.id); assert.ok(s.name.length >= 3 && s.note.length >= 10, s.id); }
  assert.ok(file.stamps.some(s => nodes.get(s.nodeId)!.kind === 'chamber'));
  assert.ok(file.stamps.some(s => nodes.get(s.nodeId)!.kind === 'deadend'));
});

test('builder is a pure function of (zone, OSM extract): same input, identical output', () => {
  // rebuild from the real geometry carried by the published file, without touching the OSM cache
  const empty: OsmTunnelExtract = {
    tunnels: [], passages: file.passages, culverts: file.culverts,
    report: { tagCounts: {}, included: [], excluded: [], passages: 0, passageLength: 0, culverts: [], undergroundBuildings: [] },
  };
  const a = buildTunnelFile(zone, empty, 'T'), b = buildTunnelFile(zone, empty, 'T');
  assert.equal(JSON.stringify(a.file), JSON.stringify(b.file));
  assert.deepEqual(validateTunnels(a.file, zone), []);
  assert.deepEqual(a.stats.warnings, []);
  assert.ok(a.file.segments.every(s => s.source === 'procedural'));
});

const cached = existsSync(RAW_DIR) && readdirSync(RAW_DIR).some(f => f.startsWith('map_-118.4') && f.endsWith('.osm'));
test('generator is deterministic and the published file is up to date', { skip: cached ? false : 'OSM tile cache (data/raw/osm) not present' }, async () => {
  const a = await generate('2000-01-01T00:00:00.000Z');
  const b = await generate('2000-01-01T00:00:00.000Z');
  assert.equal(serialize(a.file), serialize(b.file));
  assert.deepEqual(a.stats.warnings, []);
  // byte-identical to the published file apart from generatedAt (re-run `npm run tunnels` after `npm run osm`)
  assert.equal(serialize({ ...a.file, generatedAt: file.generatedAt }), readFileSync(TUNNEL_FILE, 'utf8'));
  assert.ok(a.osm.report.included.length > 0 === file.segments.some(s => s.source === 'osm'));
});
