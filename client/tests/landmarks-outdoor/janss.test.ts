import { describe, expect, it } from 'vitest';
import { createJanssSteps, JANSS_POI_ID } from '../../src/landmarks/janssSteps.ts';
import { buildJanssProfile, JANSS_STEP_COUNT } from '../../src/landmarks/_outdoor_janssProfile.ts';
import { apportion } from '../../src/landmarks/_outdoor_util.ts';
import { input, QUALITIES, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('Janss Steps profile (real POI + real terrain)', () => {
  const poi = uclaPois().find((p) => p.id === JANSS_POI_ID)!;
  const hf = uclaTerrain();
  const profile = buildJanssProfile(poi.line!, (x, z) => hf.heightAt(x, z));

  it('uses the real stair line: bottom west, top east, 61.7 m', () => {
    expect(poi.line).toHaveLength(6);
    expect(profile.bottom).toEqual([42.7, -132.2]);
    expect(profile.top).toEqual([104.4, -132.2]);
    expect(profile.length).toBeCloseTo(61.7, 1);
  });

  it('has the sourced step count (87), three flights and two landings', () => {
    expect(JANSS_STEP_COUNT).toBe(87);
    expect(profile.stepCount).toBe(87);
    const flights = profile.sections.filter((s) => s.kind === 'flight');
    const landings = profile.sections.filter((s) => s.kind === 'landing');
    expect(flights).toHaveLength(3);
    expect(landings).toHaveLength(2);
    expect(flights.reduce((a, f) => a + f.steps, 0)).toBe(87);
    for (const f of flights) {
      expect(f.steps).toBeGreaterThan(5);
      expect(f.tread).toBeGreaterThan(0.28);
      expect(f.tread).toBeLessThan(0.75);
    }
  });

  it('every riser is between 0.12 and 0.20 m', () => {
    expect(profile.riser).toBeGreaterThanOrEqual(0.12);
    expect(profile.riser).toBeLessThanOrEqual(0.2);
    // measure the actual risers by walking the centre line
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

  it('total rise matches the terrain height difference within 0.3 m', () => {
    const delta = hf.heightAt(104.4, -132.2) - hf.heightAt(42.7, -132.2);
    expect(delta).toBeGreaterThan(8);
    const rise = profile.surfaceAt(104.4, -132.2)! - hf.heightAt(42.7, -132.2);
    expect(Math.abs(rise - delta)).toBeLessThan(0.3);
    expect(profile.stepCount * profile.riser).toBeCloseTo(delta, 6);
  });

  it('surfaceAt is monotonic non-decreasing bottom -> top along the centre line and across the width', () => {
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
  });

  it('surfaceAt is undefined off the stair and equals the ground at the ends', () => {
    expect(profile.surfaceAt(40, -132.2)).toBeUndefined();
    expect(profile.surfaceAt(110, -132.2)).toBeUndefined();
    expect(profile.surfaceAt(70, -132.2 + 30)).toBeUndefined();
    expect(profile.surfaceAt(104.4, -132.2)).toBeCloseTo(hf.heightAt(104.4, -132.2), 6);
    // first tread is exactly one riser above the bottom
    expect(profile.surfaceAt(42.75, -132.2)! - hf.heightAt(42.7, -132.2)).toBeCloseTo(profile.riser, 6);
  });

  it('landings stay within 1.5 m of the real terrain under them', () => {
    for (const sec of profile.sections.filter((s) => s.kind === 'landing')) {
      const mid = profile.toZone((sec.s0 + sec.s1) / 2, 0);
      expect(Math.abs(sec.y0 - hf.heightAt(mid[0], mid[1]))).toBeLessThan(1.5);
    }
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
  it('apportion() shares steps exactly', () => {
    expect(apportion(87, [5, 4.7, 3.7])).toEqual([32, 31, 24]);
    expect(apportion(10, [0, 0, 0]).reduce((a, b) => a + b, 0)).toBe(10);
    expect(apportion(3, [100, 1, 1])).toEqual([1, 1, 1]);
  });

  for (const q of QUALITIES) {
    it(`builds for ${q} within budget`, () => {
      const m = createJanssSteps(input(q, [JANSS_POI_ID]));
      expect(m.stepCount).toBe(87);
      expect(m.group.children.length).toBeLessThanOrEqual(3); // draw calls
      expect(m.lowGroup.children.length).toBe(1);
      expect(m.triangles).toBeLessThan({ phone: 1800, laptop: 4500, desktop: 7000 }[q]);
      expect(m.grapplePoints.length).toBeGreaterThan(0);
      expect(m.grapplePoints.length).toBeLessThanOrEqual(4);
      expect(m.solids.length).toBeGreaterThan(10);
      // solids never cover the walking surface (walls sit outside the clear width)
      for (const s of m.solids) for (const p of s.ring) expect(Math.abs(m.profile.toLocal(p[0], p[1])[1])).toBeGreaterThanOrEqual(m.profile.width / 2 - 1e-6);
      for (const s of m.solids) expect(s.top).toBeGreaterThan(s.bottom);
      m.dispose();
    });
  }

  it('works without terrain or POI (fallback geometry, nominal rise)', () => {
    const m = createJanssSteps({ quality: 'laptop', buildings: [], pois: [] });
    expect(m.stepCount).toBe(87);
    expect(m.profile.riser).toBeGreaterThan(0.12);
    expect(m.profile.riser).toBeLessThan(0.2);
    m.dispose();
  });
});
