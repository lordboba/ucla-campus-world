// Raised passage floors: floorAt rejects points outside a floor's padded bounding box before its segment loop. The
// box must never change an answer: compare with the plain segment search over a grid around every exported floor.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PassageFile } from '../../../shared/types.ts';
import { type Floor, floorAt, floorAtS, floorsSurfaceAt, raisedFloors } from '../../src/passages/floor.ts';

const file = JSON.parse(readFileSync(new URL('../../public/world/passages.json', import.meta.url).pathname, 'utf8')) as PassageFile;

/** floorAt as it was before the bounding box (the reference). */
function floorAtLoop(f: Floor, x: number, z: number): number | undefined {
  let best = Infinity, sAt = 0, lat = 0;
  const n = f.pts.length;
  for (let i = 1; i < n; i++) {
    const a = f.pts[i - 1], b = f.pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9, l = Math.sqrt(l2);
    const tMin = i === 1 ? -f.a0 / l : 0, tMax = i === n - 1 ? 1 + f.a1 / l : 1;
    const t = Math.max(tMin, Math.min(tMax, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
    const d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
    if (d < best) { best = d; sAt = f.cum[i - 1] + t * l; lat = d; }
  }
  return lat <= f.hw + 0.05 ? floorAtS(f, sAt) : undefined;
}

describe('floorAt bounding box', () => {
  // every floor in the data, modelled passages included (raisedFloors(.., false)), so the test covers all strips
  const floors = raisedFloors(file.passages, false);

  it('the exported data has raised floors to check', () => {
    expect(floors.length).toBeGreaterThan(0);
  });

  it('gives exactly the old answer on a grid around every floor (inside, on the edge band and well outside)', () => {
    let inside = 0, total = 0;
    for (const f of floors) {
      const xs = f.pts.map((p) => p[0]), zs = f.pts.map((p) => p[1]);
      const reach = f.hw + Math.max(f.a0, f.a1) + 6;
      const x0 = Math.min(...xs) - reach, x1 = Math.max(...xs) + reach, z0 = Math.min(...zs) - reach, z1 = Math.max(...zs) + reach;
      // 0.137 m: not a multiple of anything in the data, so the grid samples the edge band at many offsets
      for (let x = x0; x <= x1; x += 0.137) {
        for (let z = z0; z <= z1; z += 0.137) {
          const want = floorAtLoop(f, x, z), got = floorAt(f, x, z);
          if (got !== want) expect(got, `${f.strip.centre[0]} at ${x}, ${z}`).toBe(want);
          if (want !== undefined) inside++;
          total++;
        }
      }
    }
    expect(inside).toBeGreaterThan(0);
    expect(total - inside).toBeGreaterThan(0);
  });

  it('floorsSurfaceAt agrees with the reference over all floors together', () => {
    const ref = (x: number, z: number, fromY?: number): number | undefined => {
      let best: number | undefined;
      for (const f of floors) {
        const y = floorAtLoop(f, x, z);
        if (y !== undefined && (fromY === undefined || y <= fromY + 0.6) && (best === undefined || y > best)) best = y;
      }
      return best;
    };
    for (const f of floors) {
      for (let k = 0; k <= 20; k++) {
        const p = f.pts[Math.min(f.pts.length - 1, Math.floor((k / 20) * f.pts.length))];
        for (const [ox, oz] of [[0, 0], [f.hw, 0], [0, -f.hw - 0.04], [f.hw + 0.06, 0], [3, 3]]) {
          const x = p[0] + ox, z = p[1] + oz;
          expect(floorsSurfaceAt(floors, x, z)).toBe(ref(x, z));
          expect(floorsSurfaceAt(floors, x, z, f.y0)).toBe(ref(x, z, f.y0));
        }
      }
    }
  });

  it('keeps the edge cases: a one-point strip and NaN / infinite probes behave as before', () => {
    const f = floors[0];
    for (const [x, z] of [[NaN, 0], [0, NaN], [NaN, NaN], [Infinity, 0], [0, -Infinity]]) expect(floorAt(f, x, z)).toBe(floorAtLoop(f, x, z));
    const one: Floor = { ...f, pts: [f.pts[0]], cum: [0], length: 0 };
    expect(floorAt(one, f.pts[0][0] + 500, f.pts[0][1])).toBe(floorAtLoop(one, f.pts[0][0] + 500, f.pts[0][1]));
  });
});
