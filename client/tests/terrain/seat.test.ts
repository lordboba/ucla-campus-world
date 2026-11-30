import { describe, expect, it } from 'vitest';
import { buildPlinth, computeBuildingGround, seatBuilding } from '../../src/terrain/index.ts';
import { syntheticHeightfield, uclaTerrain, uclaZone } from './helpers.ts';

/** Ground range under a footprint outline, sampled every 0.5 m (finer than the table's cellSize spacing). */
function outlineRange(ring: ReadonlyArray<readonly [number, number]>, groundAt: (x: number, z: number) => number): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
    for (let k = 0; k < n; k++) {
      const y = groundAt(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
      if (y < min) min = y;
      if (y > max) max = y;
    }
  }
  return { min, max };
}

describe('seatBuilding', () => {
  const table = { a: { y: 2, yMax: 5 }, flat: { y: 1, yMax: 1 } };

  it('seats the floor on the highest ground and hangs the plinth below the lowest', () => {
    const s = seatBuilding(table, 'a');
    expect(s).toEqual({ baseY: 5, plinthHeight: 3.5, exposed: 3, buried: 0, groundMin: 2, groundMax: 5, found: true });
    expect(seatBuilding(table, 'flat')).toMatchObject({ baseY: 1, plinthHeight: 0.5, exposed: 0, buried: 0 });
  });

  it('supports dig-in policies', () => {
    expect(seatBuilding(table, 'a', { bias: 0 })).toMatchObject({ baseY: 2, exposed: 0, buried: 3, plinthHeight: 0.5 });
    expect(seatBuilding(table, 'a', { bias: 0.5, embed: 0 })).toMatchObject({ baseY: 3.5, exposed: 1.5, buried: 1.5, plinthHeight: 1.5 });
    expect(seatBuilding(table, 'a', { maxPlinth: 1 })).toMatchObject({ baseY: 3, exposed: 1, buried: 2, plinthHeight: 1.5 });
    expect(seatBuilding(table, 'a', { bias: 7 }).baseY).toBe(5);
  });

  it('falls back for unknown ids and missing tables', () => {
    expect(seatBuilding(table, 'nope')).toMatchObject({ baseY: 0, plinthHeight: 0.5, found: false });
    expect(seatBuilding(null, 'a')).toMatchObject({ baseY: 0, found: false });
    expect(seatBuilding({}, 'x', { fallback: { y: 3, yMax: 4 } })).toMatchObject({ baseY: 4, exposed: 1, found: false });
  });

  it('real UCLA data: every building has an entry, and its plinth spans the whole slope across the footprint', () => {
    const { buildingGround, groundAt } = uclaTerrain();
    const zone = uclaZone();
    expect(zone.buildings.length).toBeGreaterThan(1000);
    let sloped = 0, worstFloat = -Infinity, worstBury = -Infinity;
    for (const b of zone.buildings) {
      const seat = seatBuilding(buildingGround, b.id);
      expect(seat.found).toBe(true);
      const g = outlineRange(b.footprint, groundAt);
      const slopeAcross = g.max - g.min;
      // plinth height >= the height difference of the ground across the footprint
      expect(seat.plinthHeight).toBeGreaterThanOrEqual(slopeAcross);
      // nothing floats: the plinth bottom is below the lowest ground on the outline ...
      const bottom = seat.baseY - seat.plinthHeight;
      worstFloat = Math.max(worstFloat, bottom - g.min);
      expect(bottom).toBeLessThan(g.min);
      // ... and nothing is buried: the floor is not below the highest ground on the outline
      // by more than a couple of decimetres (the table samples the outline every <= 2.5 m and is rounded to
      // centimetres; this test samples every 0.5 m and so finds slightly higher points between the table's)
      worstBury = Math.max(worstBury, g.max - seat.baseY);
      expect(g.max - seat.baseY).toBeLessThan(0.25);
      if (slopeAcross > 1) sloped++;
    }
    expect(sloped).toBeGreaterThan(300);      // UCLA is hilly: hundreds of buildings span more than a metre of relief
    expect(worstFloat).toBeLessThan(-0.3);   // embed 0.5 m minus what finer sampling finds below the table minimum
    expect(worstBury).toBeLessThan(0.25);
  });

  it('computeBuildingGround reproduces the published table', () => {
    const { buildingGround, heightfield } = uclaTerrain();
    let worst = 0;
    for (const b of uclaZone().buildings) {
      const g = computeBuildingGround(b.footprint, heightfield, b.centroid);
      const t = buildingGround[b.id];
      worst = Math.max(worst, Math.abs(g.y - t.y), Math.abs(g.yMax - t.yMax));
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('computeBuildingGround on a ramp', () => {
    const ramp = syntheticHeightfield((x) => 0.5 * x);
    const g = computeBuildingGround([[-10, -5], [10, -5], [10, 5], [-10, 5]], ramp);
    expect(g.y).toBeCloseTo(-5, 1);
    expect(g.yMax).toBeCloseTo(5, 1);
    expect(computeBuildingGround([], ramp)).toEqual({ y: 0, yMax: 0 });
  });
});

describe('buildPlinth', () => {
  const square: Array<[number, number]> = [[0, 0], [10, 0], [10, 6], [0, 6]];

  function check(ring: Array<[number, number]>, holes?: Array<Array<[number, number]>>): void {
    const m = buildPlinth(ring, 5, 3.5, { holes });
    const rings = [ring, ...(holes ?? [])];
    const segs = rings.reduce((s, r) => s + r.length, 0);
    expect(m.positions.length / 3).toBe(segs * 4);
    expect(m.indices.length).toBe(segs * 6);
    const p = m.positions;
    for (let v = 0; v < p.length / 3; v++) expect([5, 1.5]).toContain(p[v * 3 + 1]);
    for (let i = 0; i < m.indices.length; i += 3) {
      const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const len = Math.hypot(nx, ny, nz);
      // the winding agrees with the stored normal, which is horizontal
      expect(ny).toBeCloseTo(0, 6);
      expect(nx / len).toBeCloseTo(m.normals[a], 5);
      expect(nz / len).toBeCloseTo(m.normals[a + 2], 5);
      // outward: stepping along the normal from the wall midpoint leaves the footprint (or enters the courtyard)
      const mx = (p[a] + p[b] + p[c]) / 3 + m.normals[a] * 0.05, mz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3 + m.normals[a + 2] * 0.05;
      const inside = (r: Array<[number, number]>): boolean => {
        let inn = false;
        for (let k = 0, j = r.length - 1; k < r.length; j = k++) {
          if ((r[k][1] > mz) !== (r[j][1] > mz) && mx < ((r[j][0] - r[k][0]) * (mz - r[k][1])) / (r[j][1] - r[k][1]) + r[k][0]) inn = !inn;
        }
        return inn;
      };
      const solid = inside(ring) && !(holes ?? []).some(inside);
      expect(solid).toBe(false);
    }
  }

  it('faces outwards for both windings', () => {
    check(square);
    check(square.slice().reverse());
  });

  it('walls courtyards too', () => {
    check([[0, 0], [20, 0], [20, 20], [0, 20]], [[[5, 5], [15, 5], [15, 15], [5, 15]]]);
    check([[0, 0], [20, 0], [20, 20], [0, 20]], [[[5, 5], [5, 15], [15, 15], [15, 5]]]);
  });

  it('uv runs along the wall and down; outset pushes the wall out; zero height gives nothing', () => {
    const m = buildPlinth(square, 0, 2, { uvScale: 2, outset: 0.1 });
    expect(m.uvs[2]).toBeCloseTo(5, 6);          // first wall is 10 m long
    expect(m.uvs[5]).toBeCloseTo(1, 6);          // 2 m down
    let minX = Infinity, maxX = -Infinity;
    for (let v = 0; v < m.positions.length / 3; v++) { minX = Math.min(minX, m.positions[v * 3]); maxX = Math.max(maxX, m.positions[v * 3]); }
    expect(minX).toBeCloseTo(-0.1, 6);
    expect(maxX).toBeCloseTo(10.1, 6);
    expect(buildPlinth(square, 0, 0).indices.length).toBe(0);
    expect(buildPlinth([[0, 0], [1, 1]], 0, 2).indices.length).toBe(0);
    // repeated points are skipped without leaving garbage
    const dup = buildPlinth([[0, 0], [10, 0], [10, 0], [10, 6], [0, 6]], 0, 2);
    expect(dup.indices.length).toBe(4 * 6);
    expect(dup.positions.length / 3).toBe(16);
  });
});
