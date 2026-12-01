import { describe, expect, it } from 'vitest';
import type { XZ } from '../../../shared/types.ts';
import { bakeGroundAO } from '../../src/materials/ao.ts';
import { facadeAttributes, footprintWallSegments } from '../../src/materials/facade.ts';

function walls(ring: XZ[], height = 10) {
  const b = { id: 'way/9', kind: 'yes', footprint: ring, height, levels: 3 };
  return facadeAttributes(b, footprintWallSegments(b));
}
const SQUARE: XZ[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
// L shape: the corner at (5, 5) is concave
const ELL: XZ[] = [[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]];

describe('bakeGroundAO', () => {
  it('decays exponentially with height above a constant or sampled ground; up-facing surfaces are exempt', () => {
    const pos = new Float32Array([0, 0, 0, 0, 2.5, 0, 0, 5, 0]), nrm = new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]);
    const ao = bakeGroundAO(pos, nrm, { cornerStrength: 0, groundStrength: 0.5, groundFalloff: 2.5 });
    expect(ao[0]).toBeCloseTo(0.5, 6);
    expect(ao[1]).toBeCloseTo(1 - 0.5 / Math.E, 6);
    expect(ao[2]).toBeCloseTo(1 - 0.5 / (Math.E * Math.E), 6);
    const raised = bakeGroundAO(pos, nrm, { cornerStrength: 0, groundStrength: 0.5, groundFalloff: 2.5, groundY: 2.5 });
    expect(raised[1]).toBeCloseTo(0.5, 6);
    const fn = bakeGroundAO(pos, nrm, { cornerStrength: 0, groundStrength: 0.5, groundFalloff: 2.5, groundY: () => 5 });
    expect(fn[2]).toBeCloseTo(0.5, 6);
    // full strength at ground level is fully dark
    expect(bakeGroundAO([0, 0, 0], [1, 0, 0], { groundStrength: 1, cornerStrength: 0 })[0]).toBe(0);
    // roofs (up-facing) are not darkened by the ground term
    const roof = bakeGroundAO(new Float32Array([0, 0.1, 0, 1, 0.1, 0, 0, 0.1, 1]), new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]));
    for (const v of roof) expect(v).toBe(1);
  });

  it('darkens concave (inner) corners only', () => {
    const box = walls(SQUARE);
    const aoBox = bakeGroundAO(box.position, box.normal, { indices: box.index, groundStrength: 0 });
    for (const v of aoBox) expect(v).toBe(1);               // a convex box has no inner corners

    const ell = walls(ELL);
    const ao = bakeGroundAO(ell.position, ell.normal, { indices: ell.index, groundStrength: 0, cornerStrength: 0.3 });
    let dark = 0;
    for (let v = 0; v < ell.count; v++) {
      const atInner = Math.abs(ell.position[v * 3] - 5) < 1e-6 && Math.abs(ell.position[v * 3 + 2] - 5) < 1e-6;
      if (atInner) { expect(ao[v]).toBeCloseTo(0.7, 6); dark++; } else expect(ao[v]).toBe(1);
    }
    expect(dark).toBe(4);                                   // two walls meet there, bottom + top vertex each
  });

  it('works for either winding, without indices (triangle soup), and combines both terms', () => {
    const ell = walls([...ELL].reverse());
    const pos: number[] = [], nrm: number[] = [];
    for (const i of ell.index) { pos.push(ell.position[i * 3], ell.position[i * 3 + 1], ell.position[i * 3 + 2]); nrm.push(ell.normal[i * 3], ell.normal[i * 3 + 1], ell.normal[i * 3 + 2]); }
    const ao = bakeGroundAO(pos, nrm, { groundStrength: 0.4, cornerStrength: 0.3 });
    let minV = 1;
    for (let v = 0; v < ao.length; v++) {
      expect(ao[v]).toBeGreaterThan(0); expect(ao[v]).toBeLessThanOrEqual(1);
      const inner = Math.abs(pos[v * 3] - 5) < 1e-6 && Math.abs(pos[v * 3 + 2] - 5) < 1e-6;
      if (inner && pos[v * 3 + 1] === 0) expect(ao[v]).toBeCloseTo(0.6 * 0.7, 6);
      minV = Math.min(minV, ao[v]);
    }
    expect(minV).toBeCloseTo(0.42, 6);
    // a reused output array is returned and gives the same result as a fresh one
    const out = new Float32Array(ell.count).fill(123);
    const fresh = bakeGroundAO(ell.position, ell.normal, { indices: ell.index });
    expect(bakeGroundAO(ell.position, ell.normal, { indices: ell.index, out })).toBe(out);
    expect(Array.from(out)).toEqual(Array.from(fresh));
  });

  it('bad indices, NaN vertices, short normals and silly strengths never produce NaN or values outside [0, 1]', () => {
    expect(bakeGroundAO([], []).length).toBe(0);
    const pos = [0, 0, 0, 1, 0, 0, 1, 3, 0, NaN, 1, 1, 0, Infinity, 0, 0, -50, 0];
    const nrm = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1];
    for (const [opts, n] of [
      [{ indices: [0, 1, 2, 3, 4, 99, -1, 0, 1] }, nrm], [{ groundStrength: 7, cornerStrength: 9 }, nrm], [{ groundFalloff: 0 }, nrm],
      [{ groundY: () => NaN }, nrm], [{}, [0, 0, 1]],
    ] as const) {
      const ao = bakeGroundAO(pos, n, opts);
      expect(ao.length).toBe(6);
      for (const v of ao) { expect(Number.isFinite(v), JSON.stringify(opts)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    }
  });
});
