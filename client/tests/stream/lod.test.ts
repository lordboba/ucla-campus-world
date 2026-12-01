import { describe, expect, it } from 'vitest';
import { LOD_UNLOADED, loadPriority, selectLod, type Lod } from '../../src/stream/lod.ts';

const D = [120, 350, 900] as const;
type Dist = readonly [number, number, number];

describe('selectLod', () => {
  it('picks the nominal LOD, refines at once, coarsens only beyond the hysteresis band, skips levels and ignores non-finite distances', () => {
    const U = LOD_UNLOADED;
    // [distance, current, expected]
    const cases: [number, Lod, Lod][] = [
      [0, U, 0], [119, U, 0], [121, U, 1], [349, U, 1], [351, U, 2], [899, U, 2], [901, U, U], [-5, U, 0],
      [125, 0, 0],                       // inside the band: stays fine
      [120 * 1.12 + 4 + 0.1, 0, 1],
      [119, 1, 0],                       // refine at the nominal threshold
      [905, 2, 2], [900 * 1.12 + 5, 2, U],
      [2000, 0, U], [10, U, 0], [500, 0, 2],
      [905, 0, 2],                       // far enough for LOD 1's exit band but not LOD 2's: stops at 2
      [1e12, 0, U],
      [NaN, 1, 1], [Infinity, 0, 0],
    ];
    for (const [d, cur, want] of cases) expect(selectLod(d, cur, D), `d=${d} cur=${cur}`).toBe(want);
  });

  it('is total and idempotent for any distance, current LOD and degenerate thresholds', () => {
    for (const d of [-5, 0, 119.999, 120, 1e12, Infinity, NaN]) {
      for (const cur of [-1, 0, 1, 2] as Lod[]) {
        for (const dist of [D, [0, 0, 0], [900, 350, 120], [NaN, 10, 20], [Infinity, Infinity, Infinity]] as Dist[]) {
          const r = selectLod(d, cur, dist);
          expect([-1, 0, 1, 2]).toContain(r);
          if (Number.isFinite(d)) expect(selectLod(d, r, dist)).toBe(r);
        }
      }
    }
  });

  it('does not flap on a jittery boundary trace; a slow walk out and back changes each LOD once per direction', () => {
    for (const boundary of D) {
      let lod: Lod = LOD_UNLOADED;
      let changes = 0;
      // jitter of +-3 m around the boundary for 400 frames
      for (let f = 0; f < 400; f++) {
        const d = boundary + Math.sin(f * 1.7) * 3 + Math.cos(f * 0.31) * 0.5;
        const next = selectLod(d, lod, D);
        if (next !== lod) changes++;
        lod = next;
      }
      expect(changes).toBeLessThanOrEqual(2); // the initial load, and at most one refinement
    }
    // a slow walk out and back changes each LOD exactly once per direction
    let lod: Lod = LOD_UNLOADED;
    const seq: Lod[] = [];
    const step = (d: number): void => { const n = selectLod(d, lod, D); if (n !== lod) seq.push(n); lod = n; };
    for (let d = 0; d <= 1200; d += 0.5) step(d);
    for (let d = 1200; d >= 0; d -= 0.5) step(d);
    expect(seq).toEqual([0, 1, 2, LOD_UNLOADED, 2, 1, 0]);
  });
});

describe('loadPriority', () => {
  it('orders by distance, prefers in-view, never lets close-behind lose to far-ahead, clamps the cosine', () => {
    // each pair: first must load before second
    const before: [[number, number], [number, number]][] = [
      [[100, 1], [200, 1]], [[100, -1], [200, -1]],   // distance within one direction
      [[300, 1], [300, 0]], [[300, 0], [300, -1]],    // in view beats behind
      [[40, -1], [60, 1]],                            // close behind beats far ahead
    ];
    for (const [a, b] of before) expect(loadPriority(...a)).toBeLessThan(loadPriority(...b));
    expect(loadPriority(30, -1)).toBe(30);
    let prev = -1;
    for (let d = 0; d < 400; d += 3) { const p = loadPriority(d, -0.3); expect(p).toBeGreaterThan(prev); prev = p; }
    expect(loadPriority(200, 5)).toBe(loadPriority(200, 1));
  });
});
