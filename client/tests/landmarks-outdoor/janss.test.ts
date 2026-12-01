import { describe, expect, it } from 'vitest';
import { createJanssSteps, JANSS_POI_ID } from '../../src/landmarks/janssSteps.ts';
import { buildJanssProfile } from '../../src/landmarks/_outdoor_janssProfile.ts';
import { input, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('Janss Steps profile (real POI + real terrain)', () => {
  const poi = uclaPois().find((p) => p.id === JANSS_POI_ID)!;
  const hf = uclaTerrain();
  const profile = buildJanssProfile(poi.line!, (x, z) => hf.heightAt(x, z));

  it('uses the real stair line (bottom west, top east, 61.7 m) with the sourced 87 steps in three flights and two landings', () => {
    expect(poi.line).toHaveLength(6);
    expect(profile.bottom).toEqual([42.7, -132.2]);
    expect(profile.top).toEqual([104.4, -132.2]);
    expect(profile.length).toBeCloseTo(61.7, 1);
    expect(profile.stepCount).toBe(87);
    const flights = profile.sections.filter((s) => s.kind === 'flight');
    expect(flights).toHaveLength(3);
    expect(profile.sections.filter((s) => s.kind === 'landing')).toHaveLength(2);
    expect(flights.reduce((a, f) => a + f.steps, 0)).toBe(87);
    for (const f of flights) {
      expect(f.steps).toBeGreaterThan(5);
      expect(f.tread).toBeGreaterThan(0.28);
      expect(f.tread).toBeLessThan(0.75);
    }
  });

  it('every riser is between 0.12 and 0.20 m', () => {
    let prev = profile.heightAtS(-0.01), risers = 0;
    for (let s = 0; s <= profile.length + 0.005; s += 0.01) {
      const h = profile.heightAtS(s);
      if (h !== prev) {
        expect(h - prev).toBeGreaterThanOrEqual(0.12 - 1e-6);
        expect(h - prev).toBeLessThanOrEqual(0.2 + 1e-6);
        risers++;
      }
      prev = h;
    }
    expect(risers).toBe(87);
  });

  it('follows the real terrain: total rise within 0.3 m of the height difference, landings within 1.5 m', () => {
    const delta = hf.heightAt(104.4, -132.2) - hf.heightAt(42.7, -132.2);
    expect(delta).toBeGreaterThan(8);
    const rise = profile.surfaceAt(104.4, -132.2)! - hf.heightAt(42.7, -132.2);
    expect(Math.abs(rise - delta)).toBeLessThan(0.3);
    expect(profile.stepCount * profile.riser).toBeCloseTo(delta, 6);
    for (const sec of profile.sections.filter((s) => s.kind === 'landing')) {
      const mid = profile.toZone((sec.s0 + sec.s1) / 2, 0);
      expect(Math.abs(sec.y0 - hf.heightAt(mid[0], mid[1]))).toBeLessThan(1.5);
    }
  });

  it('surfaceAt is monotonic bottom -> top across the width, undefined off the stair and meets the ground at the ends', () => {
    for (const t of [0, -8, 8, 10.9]) {
      let prev = -Infinity;
      for (let s = 0; s <= profile.length; s += 0.05) {
        const p = profile.toZone(s, t);
        const h = profile.surfaceAt(p[0], p[1]);
        expect(h).toBeDefined();
        expect(h!).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = h!;
      }
    }
    expect(profile.surfaceAt(40, -132.2)).toBeUndefined();
    expect(profile.surfaceAt(110, -132.2)).toBeUndefined();
    expect(profile.surfaceAt(70, -132.2 + 30)).toBeUndefined();
    expect(profile.surfaceAt(104.4, -132.2)).toBeCloseTo(hf.heightAt(104.4, -132.2), 6);
    // first tread is exactly one riser above the bottom
    expect(profile.surfaceAt(42.75, -132.2)! - hf.heightAt(42.7, -132.2)).toBeCloseTo(profile.riser, 6);
  });

  it('carveGround keeps the terrain below the steps and leaves far terrain alone', () => {
    for (let s = 0.5; s < profile.length; s += 1.7) for (const t of [-10, 0, 10]) {
      const p = profile.toZone(s, t);
      expect(profile.carveGround(p[0], p[1], hf.heightAt(p[0], p[1]))).toBeLessThanOrEqual(profile.surfaceAt(p[0], p[1])! + 1e-6);
    }
    expect(profile.carveGround(70, -132.2 - 40, 5)).toBe(5);
  });
});

describe('Janss Steps model', () => {
  it('collision solids never cover the walking surface (walls sit outside the clear width)', () => {
    const m = createJanssSteps(input('laptop', [JANSS_POI_ID]));
    expect(m.stepCount).toBe(87);
    expect(m.solids.length).toBeGreaterThan(10);
    expect(m.grapplePoints.length).toBeGreaterThan(0);
    for (const s of m.solids) for (const p of s.ring) expect(Math.abs(m.profile.toLocal(p[0], p[1])[1])).toBeGreaterThanOrEqual(m.profile.width / 2 - 1e-6);
    m.dispose();
  });
});
