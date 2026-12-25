import { describe, expect, it } from 'vitest';
import type { XZ } from '../../shared/types.ts';
import { pointInPolygon } from '../src/core/math.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import { entranceFrame } from '../src/world/entrances.ts';
import { appendRibbon } from '../src/world/ribbon.ts';
import { makeFixtureZone } from '../src/dev/fixtures.ts';

const box = (x0: number, z0: number, x1: number, z1: number): XZ[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const R = 0.4;

describe('CollisionGrid.resolveCircle', () => {
  const grid = new CollisionGrid(16);
  grid.add(box(0, 0, 40, 30), undefined, 0, 12, 7);

  it('leaves a free circle alone', () => {
    const p = { x: -5, z: 5 };
    expect(grid.resolveCircle(p, R, 0)).toBe(false);
    expect(p).toEqual({ x: -5, z: 5 });
  });
  it('pushes a touching circle out to exactly one radius', () => {
    const p = { x: -0.1, z: 15 };
    expect(grid.resolveCircle(p, R, 0)).toBe(true);
    expect(p.x).toBeCloseTo(-R, 2); expect(p.z).toBeCloseTo(15, 5);
  });
  it('pushes a point inside out through the nearest edge', () => {
    const p = { x: 38, z: 15 };
    grid.resolveCircle(p, R, 0);
    expect(p.x).toBeCloseTo(40 + R, 2);
    const deep = { x: 20, z: 14 };
    grid.resolveCircle(deep, R, 0);
    expect(deep.z).toBeCloseTo(-R, 2);
    expect(grid.polyAt(deep.x, deep.z)).toBe(-1);
  });
  it('slides along a wall and never ends inside when walking into it', () => {
    const p = { x: -3, z: 10 };
    for (let i = 0; i < 200; i++) { p.x += 0.25; p.z += 0.05; grid.resolveCircle(p, R, 0); expect(p.x).toBeLessThanOrEqual(-R + 1e-2); }
    expect(p.z).toBeCloseTo(20, 5);
  });
  it('respects height: above the roof or below a raised part is free', () => {
    expect(grid.resolveCircle({ x: 20, z: 15 }, R, 12.5)).toBe(false);
    const g2 = new CollisionGrid();
    g2.add(box(0, 0, 10, 10), undefined, 5, 9, 0); // bridge 5 m up
    expect(g2.resolveCircle({ x: 5, z: 5 }, R, 0)).toBe(false);
    expect(g2.resolveCircle({ x: 5, z: 5 }, R, 4)).toBe(true);
  });
  it('treats holes as open courtyards', () => {
    const g = new CollisionGrid();
    g.add(box(0, 0, 30, 30), [box(10, 10, 20, 20).reverse() as XZ[]], 0, 10, 1);
    const p = { x: 15, z: 15 };
    expect(g.resolveCircle(p, R, 0)).toBe(false);
    const q = { x: 10.1, z: 15 }; // in the courtyard, touching its wall
    g.resolveCircle(q, R, 0);
    expect(q.x).toBeCloseTo(10 + R, 2);
    expect(g.polyAt(5, 5)).toBe(1);
    expect(g.polyAt(15, 15)).toBe(-1);
  });
  it('handles a concave corner between two buildings', () => {
    const g = new CollisionGrid();
    g.add(box(0, 0, 10, 10), undefined, 0, 10, 0);
    g.add(box(10, -10, 20, 0.5), undefined, 0, 10, 1);
    const p = { x: 10.2, z: 0.6 };
    g.resolveCircle(p, R, 0);
    expect(g.polyAt(p.x, p.z)).toBe(-1);
    expect(p.x).toBeGreaterThanOrEqual(10 + R - 1e-2);
    expect(p.z).toBeGreaterThanOrEqual(0.5 + R - 1e-2);
  });
  it('works for buildings spanning many grid cells and negative coordinates', () => {
    const g = new CollisionGrid(16);
    g.add(box(-200, -120, -50, -20), undefined, 0, 20, 3);
    expect(g.polyAt(-125, -70)).toBe(3);
    const p = { x: -125, z: -20.1 };
    g.resolveCircle(p, R, 0);
    expect(p.z).toBeCloseTo(-20 + R, 2);
  });
});

describe('CollisionGrid.segmentCast', () => {
  const grid = new CollisionGrid(16);
  grid.add(box(0, 0, 40, 30), undefined, 0, 12, 0);
  it('returns the hit fraction, or 1 when clear', () => {
    expect(grid.segmentCast(-10, 15, 10, 15, 1.5, 1.5)).toBeCloseTo(0.5);
    expect(grid.segmentCast(-10, 15, -2, 15, 1.5, 1.5)).toBe(1);
  });
  it('skips solids with the ignored ref', () => {
    expect(grid.segmentCast(-10, 15, 10, 15, 1.5, 1.5, 0)).toBe(1);
    expect(grid.segmentCast(-10, 15, 10, 15, 1.5, 1.5, 7)).toBeCloseTo(0.5);
  });
  it('lets the ray pass above the roof', () => {
    expect(grid.segmentCast(-10, 15, 10, 15, 20, 20)).toBe(1);
    expect(grid.segmentCast(-10, 15, 10, 15, 1.5, 30)).toBe(1); // crosses the wall line at y≈15.75
  });
  it('lets the ray pass under a raised part and still hits it at its own height', () => {
    const g = new CollisionGrid();
    g.add(box(0, 0, 10, 10), undefined, 5, 9, 0); // bridge 5 m up
    expect(g.segmentCast(-5, 5, 15, 5, 1.5, 1.5)).toBe(1);
    expect(g.segmentCast(-5, 5, 15, 5, 7, 7)).toBeCloseTo(0.25);
    expect(g.segmentCast(-5, 5, 15, 5, 1.5, 21.5)).toBeCloseTo(0.25); // rising ray enters the bridge side at y = 6.5
    expect(g.segmentCast(-5, 5, 15, 5, 1.5, 9.5)).toBeCloseTo(0.75); // misses the near side (y = 3.5), hits the far one from inside (y = 7.5)
  });
  it('hits a long thin wall from rays that only clip one end of its bounding box', () => {
    const g = new CollisionGrid(64);
    g.add(box(0, 0, 40, 2), undefined, 0, 4, 0); // 40 m long in x, 2 m deep in z
    expect(g.segmentCast(30, -5, 30, 1, 1.5, 1.5)).toBeCloseTo(5 / 6); // along z, far down the wall
    expect(g.segmentCast(-5, 1, 0.5, 1, 1.5, 1.5)).toBeCloseTo(5 / 5.5); // along x, ends just inside the near end
    expect(g.segmentCast(41, -5, 41, 1, 1.5, 1.5)).toBe(1); // just past the far end
  });
});

describe('entranceFrame', () => {
  it('snaps to the wall and points outwards regardless of winding', () => {
    for (const fp of [box(0, 0, 20, 10), box(0, 0, 20, 10).reverse() as XZ[]]) {
      const f = entranceFrame({ footprint: fp }, [10, 10.3]);
      expect(f.x).toBeCloseTo(10); expect(f.z).toBeCloseTo(10);
      expect(f.nx).toBeCloseTo(0); expect(f.nz).toBeCloseTo(1);
      expect(pointInPolygon(f.x + f.nx, f.z + f.nz, fp)).toBe(false);
    }
  });
  it('courtyard entrances face into the courtyard', () => {
    const f = entranceFrame({ footprint: box(0, 0, 30, 30), holes: [box(10, 10, 20, 20)] }, [10, 15]);
    expect(f.nx).toBeCloseTo(1); expect(f.nz).toBeCloseTo(0);
  });
});

describe('appendRibbon', () => {
  it('builds two triangles per segment with the requested width', () => {
    const out: number[] = [];
    expect(appendRibbon([[0, 0], [10, 0]], 4, out)).toBe(6);
    expect(out.length).toBe(12);
    const zs = out.filter((_, i) => i % 2 === 1);
    expect(Math.min(...zs)).toBeCloseTo(-2); expect(Math.max(...zs)).toBeCloseTo(2);
  });
  it('mitres corners without spikes and ignores degenerate input', () => {
    const out: number[] = [];
    expect(appendRibbon([[0, 0], [10, 0], [10, 10]], 2, out)).toBe(12);
    for (const v of out) expect(Math.abs(v)).toBeLessThan(12);
    expect(appendRibbon([[1, 1]], 2, [])).toBe(0);
    const hairpin: number[] = [];
    appendRibbon([[0, 0], [10, 0], [0, 0.01]], 2, hairpin);
    for (const v of hairpin) { expect(Number.isFinite(v)).toBe(true); expect(Math.abs(v)).toBeLessThan(14); }
  });
});

describe('fixture zone', () => {
  it('is a valid Zone whose entrances lie on footprints and whose spawn is free', () => {
    for (const id of ['ucla', 'rosebowl'] as const) {
      const z = makeFixtureZone(id);
      expect(z.id).toBe(id);
      expect(z.buildings.length).toBeGreaterThan(5);
      const grid = new CollisionGrid();
      z.buildings.forEach((b, i) => {
        expect(b.entrances.length).toBeGreaterThan(0);
        expect(b.levels).toBeGreaterThanOrEqual(1);
        grid.add(b.footprint, b.holes, 0, b.height, i);
      });
      expect(grid.polyAt(z.spawn[0], z.spawn[1])).toBe(-1);
      expect(z.attribution).toContain('OpenStreetMap');
    }
  });
});

describe('CollisionGrid.blocked', () => {
  it('gives the same answer as resolveCircle everywhere: inside, touching, in a hole, above and below', () => {
    const g = new CollisionGrid(16);
    g.add([[0, 0], [20, 0], [20, 20], [0, 20]], [[[5, 5], [15, 5], [15, 15], [5, 15]]], 0, 4, 1);
    g.add([[24, 3], [40, 9], [31, 26]], undefined, 2, 9, 2);
    let hits = 0, n = 0;
    for (const r of [0.01, 0.4, 1.5]) for (const y of [-3, 0, 1, 3.9, 4, 8, 9]) {
      for (let x = -3; x <= 43; x += 0.37) for (let z = -3; z <= 29; z += 0.37) {
        const want = g.resolveCircle({ x, z }, r, y);
        if (g.blocked(x, z, r, y) !== want) expect.fail(`x ${x} z ${z} r ${r} y ${y}: resolveCircle says ${want}`);
        n++; if (want) hits++;
      }
    }
    expect(hits).toBeGreaterThan(1000);
    expect(n - hits).toBeGreaterThan(1000);
  });
});
