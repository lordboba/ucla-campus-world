import { describe, expect, it } from 'vitest';
import { lineClear, pickAnchor } from '../../src/traversal/aim.ts';
import { insidePrismXZ, prismContaining, segmentBlocked, supportAt } from '../../src/traversal/geom.ts';
import { buildAnchorIndex } from '../../src/traversal/world.ts';
import { TRAVERSAL as T, createInput, createState } from '../../src/traversal/types.ts';
import type { Zone } from '../../../shared/types.ts';
import { loadRealWorld, rng } from './helpers.ts';

describe('buildAnchorIndex on a small zone', () => {
  const zone: Zone = {
    id: 'ucla', name: 't', origin: { lat: 0, lon: 0 }, bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }, spawn: [0, 0],
    buildings: [
      { id: 'a', kind: 'yes', footprint: [[0, 0], [0, 20], [30, 20], [30, 0]], height: 15, levels: 4, centroid: [15, 10], entrances: [] },
      { id: 'low', kind: 'yes', footprint: [[50, 0], [50, 10], [60, 10], [60, 0]], height: 3, levels: 1, centroid: [55, 5], entrances: [] },
      { id: 'yard', kind: 'yes', footprint: [[-60, -60], [-60, -20], [-20, -20], [-20, -60]], holes: [[[-50, -50], [-30, -50], [-30, -30], [-50, -30]]], height: 12, levels: 3, centroid: [-40, -40], entrances: [] },
      { id: 'bridge', kind: 'roof', footprint: [[0, 40], [0, 44], [20, 44], [20, 40]], height: 9, minHeight: 6, levels: 1, centroid: [10, 42], entrances: [] },
    ],
    roads: [], paths: [], areas: [], trees: [[70, 70], [15, 10]], busStops: [], attribution: '',
  };
  const world = buildAnchorIndex(zone, { groundAt: () => 2, landmarkPoints: [[80, 40, -80]] });

  it('makes one prism per building, seated on the ground, elevated parts keep their underside', () => {
    expect(world.prisms.length).toBe(4);
    expect(world.prisms[0].top).toBe(17);
    expect(world.prisms[0].bottom).toBeLessThan(0);
    expect(world.prisms[3].bottom).toBe(8);
    expect(world.prisms[3].top).toBe(11);
  });

  it('puts anchors just outside roof corners and along edges, at roof height', () => {
    const a = world.anchors.filter((x) => x.prism === 0);
    expect(a.filter((x) => x.kind === 'corner').length).toBe(4);
    expect(a.filter((x) => x.kind === 'edge').length).toBeGreaterThanOrEqual(4);
    for (const x of a) {
      expect(x.y).toBe(17);
      expect(insidePrismXZ(world.prisms[0], x.x, x.z)).toBe(false);
      const dx = Math.max(0 - x.x, 0, x.x - 30), dz = Math.max(0 - x.z, 0, x.z - 20);
      expect(Math.hypot(dx, dz)).toBeGreaterThan(0.2);
      expect(Math.hypot(dx, dz)).toBeLessThan(0.7);
    }
  });

  it('skips low roofs, covers courtyards, adds tree tops (not inside buildings) and landmark points', () => {
    expect(world.anchors.some((x) => x.prism === 1)).toBe(false);
    const yard = world.anchors.filter((x) => x.prism === 2);
    const inHole = yard.filter((x) => x.x > -50 && x.x < -30 && x.z > -50 && x.z < -30);
    expect(inHole.length).toBeGreaterThanOrEqual(4);
    for (const x of inHole) expect(insidePrismXZ(world.prisms[2], x.x, x.z)).toBe(false);
    const trees = world.anchors.filter((x) => x.kind === 'tree');
    expect(trees.length).toBe(1);
    expect(trees[0].y).toBeCloseTo(9.5, 6);
    expect(world.anchors.filter((x) => x.kind === 'landmark')).toEqual([{ x: 80, y: 40, z: -80, kind: 'landmark', prism: -1 }]);
  });

  it('supportAt / prismContaining / segmentBlocked agree with the geometry', () => {
    expect(supportAt(world, 15, 10, 100)).toBe(17);
    expect(supportAt(world, 15, 10, 10)).toBe(2);      // roof is above maxY: not a support
    expect(supportAt(world, -40, -40, 100)).toBe(2);   // courtyard
    expect(supportAt(world, 10, 42, 100)).toBe(11);
    expect(prismContaining(world, 15, 5, 10, T.HEIGHT, 0)).toBe(0);
    expect(prismContaining(world, 15, 17, 10, T.HEIGHT, 0)).toBe(-1);
    expect(prismContaining(world, 10, 2, 42, T.HEIGHT, 0)).toBe(-1); // under the bridge
    expect(prismContaining(world, 10, 7, 42, T.HEIGHT, 0)).toBe(3);
    expect(segmentBlocked(world, -10, 5, 10, 40, 5, 10)).toBe(true);
    expect(segmentBlocked(world, -10, 20, 10, 40, 20, 10)).toBe(false);
    expect(segmentBlocked(world, 15, 30, 10, 15, 5, 10)).toBe(true);   // straight down through the roof
    expect(segmentBlocked(world, 10, 3, 30, 10, 3, 50)).toBe(false);   // under the bridge
    expect(segmentBlocked(world, 10, 9, 30, 10, 9, 50)).toBe(true);
  });
});

describe('real ucla.json', () => {
  const { zone, world, terrain } = loadRealWorld();

  it('loads the real zone and terrain', () => {
    expect(zone.buildings.length).toBeGreaterThan(1000);
    expect(terrain).not.toBeNull();
    expect(world.prisms.length).toBe(zone.buildings.length);
  });

  it('derives thousands of usable anchors; none buried in a solid, all finite and inside the zone', () => {
    expect(world.anchors.length).toBeGreaterThan(5000);
    const b = zone.bounds;
    let buried = 0;
    for (const a of world.anchors) {
      expect(Number.isFinite(a.x + a.y + a.z)).toBe(true);
      expect(a.x).toBeGreaterThan(b.minX - 1); expect(a.x).toBeLessThan(b.maxX + 1);
      expect(a.z).toBeGreaterThan(b.minZ - 1); expect(a.z).toBeLessThan(b.maxZ + 1);
      if (world.insideSolid(a.x, a.y - 0.5, a.z, a.prism)) buried++;
      if (a.kind !== 'landmark') expect(a.y - world.groundAt(a.x, a.z)).toBeGreaterThan(4);
    }
    expect(buried).toBe(0);
    const kinds = new Set(world.anchors.map((a) => a.kind));
    expect(kinds.has('corner') && kinds.has('edge') && kinds.has('tree')).toBe(true);
  });

  it('landmark buildings have roof anchors (Royce Hall, Powell Library, Pauley Pavilion)', () => {
    for (const name of ['Royce Hall', 'Powell Library', 'Edwin W. Pauley Pavilion']) {
      const i = zone.buildings.findIndex((x) => x.name === name);
      expect(i).toBeGreaterThanOrEqual(0);
      const pi = world.prisms.findIndex((p) => p.ref === i);
      expect(world.anchors.filter((a) => a.prism === pi).length).toBeGreaterThan(6);
    }
  });

  it('the spatial queries match brute force', () => {
    const r = rng(11), b = zone.bounds, out: number[] = [];
    for (let k = 0; k < 200; k++) {
      const x = b.minX + r() * (b.maxX - b.minX), z = b.minZ + r() * (b.maxZ - b.minZ), w = r() * 60, h = r() * 60;
      const n = world.queryPrisms(x, z, x + w, z + h, out);
      const got = new Set(out.slice(0, n));
      expect(got.size).toBe(n);
      const want = world.prisms.map((p, i) => (p.minX <= x + w && p.maxX >= x && p.minZ <= z + h && p.maxZ >= z ? i : -1)).filter((i) => i >= 0);
      expect([...got].sort((p, q) => p - q)).toEqual(want);
      const m = world.queryAnchors(x, z, w, out);
      const wantA = world.anchors.filter((a) => Math.abs(a.x - x) <= w && Math.abs(a.z - z) <= w).length;
      expect(m).toBe(wantA);
    }
  });

  it('aim-assist: from the quad in front of Royce it picks an anchor ahead and above with a clear line', () => {
    const royce = zone.buildings.find((x) => x.name === 'Royce Hall')!;
    const x = royce.centroid[0], z = royce.centroid[1] + 55;
    const s = createState(x, world.groundAt(x, z), z);
    const inp = createInput(); inp.camYaw = 0; inp.moveY = 1; // facing north towards Royce
    const id = pickAnchor(s, inp, world);
    expect(id).toBeGreaterThanOrEqual(0);
    const a = world.anchors[id];
    expect(a.z).toBeLessThan(z);                       // ahead (north)
    expect(a.y - (s.y + T.HAND)).toBeGreaterThanOrEqual(T.MIN_ANCHOR_RISE);
    expect(Math.hypot(a.x - s.x, a.y - s.y - T.HAND, a.z - s.z)).toBeLessThanOrEqual(T.RANGE);
    expect(lineClear(world, s.x, s.y + T.HAND, s.z, a.x, a.y, a.z)).toBe(true);
    // facing the other way never returns something behind the player
    inp.camYaw = Math.PI;
    const back = pickAnchor(s, inp, world);
    if (back >= 0) expect(world.anchors[back].z).toBeGreaterThan(z - 12);
  });
});
