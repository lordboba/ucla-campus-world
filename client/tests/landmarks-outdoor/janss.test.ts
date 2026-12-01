import { describe, expect, it } from 'vitest';
import { createJanssSteps, JANSS_POI_ID } from '../../src/landmarks/janssSteps.ts';
import { buildJanssProfile } from '../../src/landmarks/_outdoor_janssProfile.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { contractIsFinite, fakePoi, input, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('Janss Steps profile (real POI + real terrain)', () => {
  const poi = uclaPois().find((p) => p.id === JANSS_POI_ID)!;
  const hf = uclaTerrain();
  const profile = buildJanssProfile(poi.line!, (x, z) => hf.heightAt(x, z));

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

describe('Janss Steps: side walls against the real CollisionGrid', () => {
  const m = createJanssSteps(input('laptop', [JANSS_POI_ID]));
  const p = m.profile;
  const grid = new CollisionGrid();
  m.solids.forEach((s, i) => grid.add(s.ring, s.holes, s.bottom, s.top, i));

  it('a walker on any step cannot push through either side wall', () => {
    const half = p.width / 2, r = 0.35;
    let checked = 0;
    for (let s = 0.2; s < p.length; s += 0.2) for (const side of [-1, 1]) {
      // standing on the step, centre pushed 0.3 m into the wall strip
      const z = p.toZone(s, side * (half + 0.3));
      const pos = { x: z[0], z: z[1] };
      grid.resolveCircle(pos, r, p.heightAtS(s));
      const [ls, lt] = p.toLocal(pos.x, pos.z);
      // being pushed out past the bottom / top END of the wall is fine; ending up in or beyond the wall is not
      if (ls > -r && ls < p.length + r) expect(Math.abs(lt), `s=${s.toFixed(1)} side=${side}`).toBeLessThanOrEqual(half - r + 0.02);
      else expect(ls < 0 ? s : p.length - s).toBeLessThan(1.5);
      checked++;
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('with carveGround applied, walking on or off the stair anywhere across its width never needs a step above 0.35 m', () => {
    const hf = uclaTerrain();
    const ground = (x: number, z: number): number => m.surfaceAt!(x, z) ?? m.carveGround(x, z, hf.heightAt(x, z));
    for (const t of [-10.5, -6, 0, 6, 10.5]) {
      let prev = ground(...p.toZone(-8, t));
      for (let s = -8; s <= p.length + 8; s += 0.1) {
        const h = ground(...p.toZone(s, t));
        expect(Math.abs(h - prev), `s=${s.toFixed(1)} t=${t}`).toBeLessThanOrEqual(0.35);
        prev = h;
      }
    }
  });
});

describe('Janss Steps: unusable published data', () => {
  it('a collapsed POI line or non-finite terrain falls back to the built-in geometry with a finite nominal rise', () => {
    const bad = createJanssSteps({ quality: 'phone', buildings: [], pois: [fakePoi(JANSS_POI_ID, { kind: 'stairs', line: [[5, 5], [5, 5]] })] });
    expect(bad.profile.length).toBeCloseTo(61.7, 1);
    expect(bad.profile.riser).toBeGreaterThan(0.12);
    expect(bad.profile.riser).toBeLessThan(0.2);
    contractIsFinite(bad);
    bad.dispose();
    const m = createJanssSteps({ quality: 'phone', buildings: [], pois: [], groundAt: (x: number) => (x > 70 ? NaN : x * 0.2) });
    contractIsFinite(m);
    expect(Number.isFinite(m.surfaceAt!(70, -132.2)!)).toBe(true);
    expect(Number.isFinite(m.carveGround(70, -120, 3))).toBe(true);
    m.dispose();
  });
});
