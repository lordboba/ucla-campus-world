import { describe, expect, it } from 'vitest';
import { PAULEY_BUILDING_ID, PAULEY_TRIANGLE_BUDGET, createPauleyPavilion, pauleyInputFrom, pauleyLayout, pauleyPavilion, pauleySurfaceAt } from '../../src/landmarks/_venue_index.ts';
import { distToRing, pointInRing, ringCentroid } from '../../src/landmarks/_venue_math.ts';
import { QUALITIES, boxInside, building, contractProblems, geometryHash, groupBox, meshCount, pois, solidContaining, ucla } from './_data.ts';

const input = (q = 'desktop' as const) => pauleyInputFrom(ucla.buildings, pois, q);
const b = building(ucla, PAULEY_BUILDING_ID);
const L = pauleyLayout(input());

describe('Pauley Pavilion layout', () => {
  it('reads the real footprint: ~128 x 110 m, axis aligned, 20.4 m to the roof frame', () => {
    expect(L.footprint).toBe(b.footprint);
    expect(L.outer.u1 - L.outer.u0).toBeGreaterThan(120); expect(L.outer.u1 - L.outer.u0).toBeLessThan(135);
    expect(L.outer.v1 - L.outer.v0).toBeGreaterThan(104); expect(L.outer.v1 - L.outer.v0).toBeLessThan(116);
    expect(L.frame.ux).toBeGreaterThan(0.999);
    expect(L.trussY).toBeCloseTo(b.height, 9);
    expect(L.roofY).toBeLessThan(L.trussY); expect(L.crownY).toBeGreaterThan(L.trussY);
    expect(L.box.u0).toBeGreaterThan(L.outer.u0 + 5); expect(L.box.v1).toBeLessThan(L.outer.v1 - 5);
  });

  it('gives clear entrances on the footprint edge, facing outwards, with one main entrance on the north side', () => {
    expect(L.entrances.length).toBeGreaterThanOrEqual(3);
    expect(L.entrances.filter(e => e.main)).toHaveLength(1);
    const c = ringCentroid(b.footprint);
    const main = L.entrances.find(e => e.main)!;
    expect(main.pos[2]).toBeLessThan(c[1] - 40);                      // north = smaller z
    expect(Math.abs(Math.sin(main.facing))).toBeLessThan(0.1); expect(Math.cos(main.facing)).toBeGreaterThan(0.9);   // yaw ~0 = facing north
    for (const e of L.entrances) {
      expect(distToRing(e.pos[0], e.pos[2], b.footprint)).toBeLessThan(0.5);
      const fx = -Math.sin(e.facing), fz = -Math.cos(e.facing);
      expect(pointInRing(e.pos[0] + fx * 3, e.pos[2] + fz * 3, b.footprint)).toBe(false);
      expect(pointInRing(e.pos[0] - fx * 3, e.pos[2] - fz * 3, b.footprint)).toBe(true);
    }
    // every mapped door is represented (the two door pairs at the south corners collapse to one portal each)
    for (const e of b.entrances) expect(Math.min(...L.entrances.map(o => Math.hypot(o.pos[0] - e[0], o.pos[2] - e[1])))).toBeLessThan(9);
  });

  it('surfaceAt returns the two roof levels and nothing outside', () => {
    const c = ringCentroid(b.footprint);
    expect(pauleySurfaceAt(L, c[0], c[1])).toBeCloseTo(L.roofY, 9);
    expect(pauleySurfaceAt(L, -317, 70)).toBeCloseTo(7, 9);            // concourse roof along the west edge
    expect(pauleySurfaceAt(L, -150, 70)).toBeUndefined();
    expect(pauleySurfaceAt(L, -258, 5)).toBeUndefined();
  });
});

describe('Pauley Pavilion model', () => {
  it('stays within budget on every preset', () => {
    for (const q of QUALITIES) {
      const m = createPauleyPavilion(pauleyInputFrom(ucla.buildings, pois, q));
      expect(m.stats.triangles, q).toBeLessThanOrEqual(PAULEY_TRIANGLE_BUDGET[q]);
      expect(m.stats.triangles, q).toBeGreaterThan(900);
      expect(m.stats.lowTriangles, q).toBeLessThanOrEqual(300);
      expect(meshCount(m), q).toBeLessThanOrEqual(6);
      expect(contractProblems(m), q).toEqual([]);
      m.dispose();
    }
    expect(PAULEY_TRIANGLE_BUDGET.desktop).toBeLessThanOrEqual(20000);
  });

  it('is deterministic, hugs the footprint and blocks the whole building', () => {
    const a = createPauleyPavilion(input()), c = pauleyPavilion(input());
    expect(geometryHash(a)).toBe(geometryHash(c));
    expect(a.replaces).toEqual([PAULEY_BUILDING_ID]);
    expect(a.entrances).toEqual(L.entrances);
    // portals, steps and the plaza flag poles in front of the main entrance reach ~14 m out
    expect(boxInside(a, b.footprint, 16)).toBe(true);
    const box = groupBox(a);
    expect(box.max.y).toBeCloseTo(L.crownY + 0.2, 0);                  // arched trusses crown the building
    expect(box.min.y).toBeGreaterThanOrEqual(0);
    // concourse prism on the whole footprint + arena-box prism above it; both roofs stay free to stand on
    expect(a.solids).toHaveLength(2);
    expect(a.solids[0].ring).toEqual(b.footprint);
    expect(a.solids[0].bottom).toBe(0); expect(a.solids[0].top).toBe(7);
    expect(a.solids[1].bottom).toBe(7); expect(a.solids[1].top).toBe(a.layout.roofY);
    for (const g of a.grapplePoints) {
      const s = a.surfaceAt!(g[0], g[2]);
      // nobody who lands on a roof next to a grapple point is inside a solid
      if (s !== undefined) expect(solidContaining(a.solids, g[0], s, g[2]), `grapple ${g}`).toBeUndefined();
    }
    const cen = ringCentroid(b.footprint);
    expect(solidContaining(a.solids, cen[0], 1, cen[1])).toBeDefined();                 // cannot walk through the arena
    expect(solidContaining(a.solids, cen[0], 10, cen[1])).toBeDefined();                // ... nor fly through the box
    expect(solidContaining(a.solids, cen[0], a.layout.roofY, cen[1])).toBeUndefined();  // but can stand on its roof
    expect(pointInRing(a.plaque.pos[0], a.plaque.pos[2], b.footprint)).toBe(false);
    expect(distToRing(a.plaque.pos[0], a.plaque.pos[2], b.footprint)).toBeLessThan(15);
    expect(a.grapplePoints.some(g => g[1] > L.trussY)).toBe(true);
    a.update?.(0.016, 1);
    a.dispose(); c.dispose(); c.dispose();
  });

  it('builds a default arena without data', () => {
    const m = createPauleyPavilion({ quality: 'phone', buildings: [], pois: [] });
    expect(contractProblems(m)).toEqual([]);
    expect(m.entrances.length).toBeGreaterThanOrEqual(1);
    expect(m.surfaceAt!(0, 0)).toBeCloseTo(m.layout.roofY, 9);
    m.dispose();
  });
});

describe('pauley: gameplay data does not depend on the quality preset', () => {
  it('solids, plaque and surfaceAt agree between phone, laptop and desktop', () => {
    const ms = QUALITIES.map(q => createPauleyPavilion(pauleyInputFrom(ucla.buildings, pois, q)));
    const ref = ms[2];
    const box = groupBox(ref);
    for (const m of ms) {
      expect(JSON.stringify(m.solids)).toBe(JSON.stringify(ref.solids));
      expect(m.plaque).toEqual(ref.plaque);
      expect(m.lodDistance).toBe(ref.lodDistance);
      for (let x = box.min.x - 5; x <= box.max.x + 5; x += 9.7) for (let z = box.min.z - 5; z <= box.max.z + 5; z += 9.7) expect(m.surfaceAt!(x, z)).toBe(ref.surfaceAt!(x, z));
    }
    for (const m of ms) m.dispose();
  });
});
