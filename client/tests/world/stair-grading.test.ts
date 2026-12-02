// world/stairs.ts gradeTerrainForStairs: a stair stays one climb (landings join its flights, a snap on one side of a
// landing snaps the other side too) and an outer end meets the ground it leads onto (synthetic terrain).
import { describe, expect, it } from 'vitest';
import { gradeTerrainForStairs, type StairsFile } from '../../src/world/stairs.ts';

/** A 1 m terrain grid over x 0..40, z -10..10 with height h(x) and its bilinear sampler. */
function terrain(h: (x: number) => number) {
  const g = { x0: 0, z0: -10, cell: 1, nx: 41, nz: 21 };
  const hs = new Float32Array(g.nx * g.nz);
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) hs[j * g.nx + i] = h(i);
  const at = (x: number, z: number): number => {
    const fx = Math.min(g.nx - 1.001, Math.max(0, x - g.x0)), fz = Math.min(g.nz - 1.001, Math.max(0, z - g.z0));
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * g.nx + i;
    return (hs[k] * (1 - tx) + hs[k + 1] * tx) * (1 - tz) + (hs[k + g.nx] * (1 - tx) + hs[k + g.nx + 1] * tx) * tz;
  };
  return { g, hs, at };
}

describe('gradeTerrainForStairs', () => {
  it('a landing takes the heights of the flights it joins, and a snap on one side of it snaps the other', () => {
    // ground climbing 0 -> 6 m between x 10 and 30; the second flight's fit is 2 m too low
    const t = terrain((x) => Math.min(6, Math.max(0, (x - 10) * 0.3)));
    const file = { stairs: [{ id: 's', flights: [
      { line: [[10, 0], [18, 0]], bottomY: 0, topY: 2.4, steps: 16, width: 3 },
      { line: [[21, 0], [29, 0]], bottomY: 1.3, topY: 3.7, steps: 16, width: 3 },
    ], landings: [{ after: 0, from: [18, 0], to: [21, 0], y0: 2.4, y1: 3.3 }] }] } as unknown as StairsFile;
    gradeTerrainForStairs(file, t.hs, t.g, t.at);
    const [f0, f1] = file.stairs[0].flights, l = file.stairs[0].landings![0];
    expect(f1.bottomY).toBeCloseTo(3.3, 1); // snapped to the ground (its fit was 2 m off)
    expect(f0.topY).toBeCloseTo(2.4, 1);    // the lower side was already on the ground there
    expect([l.y0, l.y1]).toEqual([f0.topY, f1.bottomY]);
  });
  it('an outer end meets the ground beyond it, unless that would make a flight steeper than any stair', () => {
    // the ground as sampled after grading (on the 3 m lidar grid the grading cannot always bend it to a flight's
    // end): a bank 0.9 m above the top of a flight, just past it
    const t = terrain(() => 0), bank = (x: number): number => (x < 20 ? 0 : 1.9);
    const file = { stairs: [{ id: 's', flights: [{ line: [[15, 0], [19.5, 0]], bottomY: 0, topY: 1, steps: 7, width: 2 }] }] } as unknown as StairsFile;
    gradeTerrainForStairs(file, t.hs, t.g, (x) => bank(x));
    expect(file.stairs[0].flights[0].topY).toBeCloseTo(1.9, 5);
    // a 1 m long flight ending under a building 1.5 m higher: left as it is (it would climb 1.5 m in 1 m)
    const steep = { stairs: [{ id: 's', flights: [{ line: [[18.5, 0], [19.5, 0]], bottomY: 0, topY: 0.3, steps: 2, width: 2 }] }] } as unknown as StairsFile;
    gradeTerrainForStairs(steep, t.hs, t.g, (x) => (x < 20 ? 0 : 1.5));
    expect(steep.stairs[0].flights[0].topY).toBeCloseTo(0.3, 5);
  });
});
