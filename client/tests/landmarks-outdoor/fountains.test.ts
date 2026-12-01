import { describe, expect, it } from 'vitest';
import { createInvertedFountain } from '../../src/landmarks/invertedFountain.ts';
import { createShapiroFountain } from '../../src/landmarks/shapiroFountain.ts';
import { createBruinBear } from '../../src/landmarks/bruinBear.ts';
import { createWaterMaterial } from '../../src/landmarks/_outdoor_water.ts';
import { INVERTED_POI_ID, invertedFountainGeom, SHAPIRO_POI_ID, shapiroFountainGeom, usableFountainRing } from '../../src/landmarks/_outdoor_fountainGeom.ts';
import { pointInRing } from '../../src/landmarks/_outdoor_util.ts';
import { contractIsFinite, fakePoi, input, uclaPois, uclaTerrain } from './_fixtures.ts';

describe('Inverted Fountain', () => {
  const poi = uclaPois().find((p) => p.id === INVERTED_POI_ID)!;
  const g = invertedFountainGeom(poi.ring!);

  it('never traps the player: seated on the ground, walkable everywhere inside, no solids', () => {
    const m = createInvertedFountain(input('laptop', [INVERTED_POI_ID]));
    expect(m.solids).toHaveLength(0);
    const hf = uclaTerrain();
    for (const p of poi.ring!) expect(m.baseY).toBeGreaterThanOrEqual(hf.heightAt(p[0], p[1]) - 1e-6);
    for (let r = 0; r <= g.rOuter; r += 0.25) {
      const h = m.surfaceAt!(g.cx + r, g.cz);
      expect(h).toBeDefined();
      expect(h!).toBeGreaterThanOrEqual(m.baseY + g.bowlLip - 1e-9);
      expect(h!).toBeLessThanOrEqual(m.baseY + g.rimHeight + 1e-9);
    }
    expect(m.surfaceAt!(g.cx + g.rOuter + 0.5, g.cz)).toBeUndefined();
    m.dispose();
  });
});

describe('Shapiro Fountain', () => {
  const poi = uclaPois().find((p) => p.id === SHAPIRO_POI_ID)!;
  const g = shapiroFountainGeom(poi.ring!);

  it('finds the round basin, the wall and the bay in the POI ring; the basin outline stays clear of the wall and inside the ring', () => {
    expect(g.arcPoints.length).toBeGreaterThanOrEqual(7);
    for (const p of g.arcPoints) expect(Math.abs(Math.hypot(p[0] - g.basin.cx, p[1] - g.basin.cz) - g.basin.r)).toBeLessThan(0.4);
    expect(Math.hypot(g.basin.cx - poi.pos[0], g.basin.cz - poi.pos[1])).toBeLessThan(1.5);
    expect(g.basin.r).toBeGreaterThan(4);
    expect(g.basin.r).toBeLessThan(5.5);
    // north-south wall, ~22.5 m long, ~1 m thick, basin on its east side
    expect(Math.abs(g.wall!.uz)).toBe(1);
    expect(g.wall!.halfLength * 2).toBeCloseTo(22.5, 0);
    expect(g.wall!.halfThickness * 2).toBeGreaterThan(0.6);
    expect(g.wall!.halfThickness * 2).toBeLessThan(1.5);
    expect(g.wall!.nx).toBe(1);
    expect(g.bay!.length).toBeGreaterThanOrEqual(3);
    // basin outline stays on the basin side of the wall and inside the OSM ring (0.5 m tolerance)
    const w = g.wall!;
    for (const p of g.basinRing(24)) {
      expect((p[0] - w.cx) * w.nx + (p[1] - w.cz) * w.nz).toBeGreaterThanOrEqual(w.halfThickness - 1e-6);
      expect(Math.hypot(p[0] - g.basin.cx, p[1] - g.basin.cz)).toBeCloseTo(g.basin.r, 6);
    }
    for (const p of g.basinRing(24, 0.5)) expect(pointInRing(p[0], p[1], poi.ring!)).toBe(true);
  });

});

describe('fountains: unusable published data, standing on them, water shader regressions', () => {
  it('a collapsed or NaN POI ring is rejected and both fountains fall back to the real outline', () => {
    expect(usableFountainRing(undefined)).toBe(false);
    for (const id of [INVERTED_POI_ID, SHAPIRO_POI_ID]) expect(usableFountainRing(uclaPois().find((q) => q.id === id)!.ring)).toBe(true);
    for (const ring of [[[0, 0], [1, 0], [2, 0], [3, 0]], [[NaN, 0], [5, 0], [0, 5]]] as [number, number][][]) {
      expect(usableFountainRing(ring)).toBe(false);
      const inv = createInvertedFountain({ quality: 'phone', buildings: [], pois: [fakePoi(INVERTED_POI_ID, { ring })] });
      expect(inv.geom.rOuter).toBeCloseTo(7.62, 1);
      contractIsFinite(inv);
      inv.dispose();
      const sh = createShapiroFountain({ quality: 'phone', buildings: [], pois: [fakePoi(SHAPIRO_POI_ID, { ring })] });
      expect(sh.geom.basin.r).toBeCloseTo(4.77, 1);
      contractIsFinite(sh);
      sh.dispose();
    }
  });

  it('every solid top can be stood on: surfaceAt at the centre of each solid is not below its top (Shapiro, bear)', () => {
    for (const f of [createShapiroFountain, createBruinBear] as const) {
      const m = f(input('laptop'));
      expect(m.solids.length).toBeGreaterThan(0);
      for (const s of m.solids) {
        let cx = 0, cz = 0;
        for (const p of s.ring) { cx += p[0]; cz += p[1]; }
        const h = m.surfaceAt!(cx / s.ring.length, cz / s.ring.length);
        expect(h).toBeDefined();
        expect(h!).toBeGreaterThanOrEqual(s.top - 1e-6);
      }
      m.dispose();
    }
  });

  it('water shaders stay stable over long sessions (regressions: lattice precision, time-scaled noise frequency)', () => {
    for (const v of ['inward', 'fall', 'pool', 'basin', 'strip'] as const) {
      const mat = createWaterMaterial(v);
      // the hash wraps its lattice, so float32 precision does not depend on uTime
      expect(mat.fragmentShader).toMatch(/float hash21\(vec2 p\) \{[^}]*p = mod\(p, 289\.0\);/);
      // time may only TRANSLATE noise coordinates: a noise argument of the form dir * (… t …) scales the
      // tangential frequency with time (the inward sheet used to turn into static after a minute or two)
      expect(mat.fragmentShader).not.toMatch(/vnoise\(\s*dir \* \([^;]*\bt\b/);
      expect(mat.fragmentShader).not.toMatch(/vnoise\(\s*vPos\.xz \* \([^;]*\bt\b/);
      mat.dispose();
    }
  });
});
