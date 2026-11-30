import { describe, expect, it } from 'vitest';
import { LOD_UNLOADED, loadPriority, selectLod, type Lod } from '../../src/stream/lod.ts';

const D = [120, 350, 900] as const;

describe('selectLod', () => {
  it('picks the nominal LOD from scratch', () => {
    expect(selectLod(0, LOD_UNLOADED, D)).toBe(0);
    expect(selectLod(119, LOD_UNLOADED, D)).toBe(0);
    expect(selectLod(121, LOD_UNLOADED, D)).toBe(1);
    expect(selectLod(349, LOD_UNLOADED, D)).toBe(1);
    expect(selectLod(351, LOD_UNLOADED, D)).toBe(2);
    expect(selectLod(899, LOD_UNLOADED, D)).toBe(2);
    expect(selectLod(901, LOD_UNLOADED, D)).toBe(LOD_UNLOADED);
  });

  it('refines immediately but coarsens only beyond the hysteresis band', () => {
    expect(selectLod(125, 0, D)).toBe(0);                 // inside the band: stays fine
    expect(selectLod(120 * 1.12 + 4 + 0.1, 0, D)).toBe(1);
    expect(selectLod(119, 1, D)).toBe(0);                 // refine at the nominal threshold
    expect(selectLod(905, 2, D)).toBe(2);
    expect(selectLod(900 * 1.12 + 5, 2, D)).toBe(LOD_UNLOADED);
    expect(selectLod(899, LOD_UNLOADED, D)).toBe(2);
  });

  it('can skip several levels in one step in both directions', () => {
    expect(selectLod(2000, 0, D)).toBe(LOD_UNLOADED);
    expect(selectLod(10, LOD_UNLOADED, D)).toBe(0);
    expect(selectLod(500, 0, D)).toBe(2);
    // far enough for LOD 1's exit band but not LOD 2's: stops at 2
    expect(selectLod(905, 0, D)).toBe(2);
  });

  it('does not flap on a boundary trace', () => {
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
  });

  it('a slow walk out and back changes each LOD exactly once per direction', () => {
    let lod: Lod = LOD_UNLOADED;
    const seq: Lod[] = [];
    const step = (d: number): void => { const n = selectLod(d, lod, D); if (n !== lod) seq.push(n); lod = n; };
    for (let d = 0; d <= 1200; d += 0.5) step(d);
    for (let d = 1200; d >= 0; d -= 0.5) step(d);
    expect(seq).toEqual([0, 1, 2, LOD_UNLOADED, 2, 1, 0]);
  });

  it('the result is stable: applying it twice at the same distance changes nothing', () => {
    for (let d = 0; d < 1300; d += 7) for (const cur of [0, 1, 2, LOD_UNLOADED] as Lod[]) {
      const a = selectLod(d, cur, D);
      expect(selectLod(d, a, D)).toBe(a);
    }
  });

  it('ignores non-finite distances', () => {
    expect(selectLod(NaN, 1, D)).toBe(1);
    expect(selectLod(Infinity, 0, D)).toBe(0);
  });
});

describe('loadPriority', () => {
  it('orders by distance for the same direction', () => {
    expect(loadPriority(100, 1)).toBeLessThan(loadPriority(200, 1));
    expect(loadPriority(100, -1)).toBeLessThan(loadPriority(200, -1));
  });
  it('prefers what is in view over what is behind at the same distance', () => {
    expect(loadPriority(300, 1)).toBeLessThan(loadPriority(300, 0));
    expect(loadPriority(300, 0)).toBeLessThan(loadPriority(300, -1));
  });
  it('never lets something behind the camera but close lose to something far ahead', () => {
    expect(loadPriority(40, -1)).toBeLessThan(loadPriority(60, 1));
    expect(loadPriority(30, -1)).toBe(30);
  });
  it('is monotonic in distance across the near radius and clamps the cosine', () => {
    let prev = -1;
    for (let d = 0; d < 400; d += 3) { const p = loadPriority(d, -0.3); expect(p).toBeGreaterThan(prev); prev = p; }
    expect(loadPriority(200, 5)).toBe(loadPriority(200, 1));
  });
});
