import { describe, expect, it } from 'vitest';
import { LANDMARKS, landmarkById, landmarkFromManifest, landmarksFor, rampHeight, type Ramp } from '../src/world/landmarks.ts';

const POWELL_ID = 'way/422876626';

describe('landmark manifests', () => {
  it('loads every exported manifest with sane solids', () => {
    expect(LANDMARKS.length).toBeGreaterThan(0);
    for (const l of LANDMARKS) {
      expect(l.url).toMatch(/^models\/.+\.glb$/);
      expect(l.solids.every(([x0, x1, z0, z1, top]) => x0 < x1 && z0 < z1 && top > 0)).toBe(true);
    }
  });
  it('is only used where its building exists', () => {
    const powell = landmarkById(POWELL_ID)!;
    expect(landmarksFor('ucla', [POWELL_ID])).toEqual([powell]);
    expect(landmarksFor('ucla', ['way/1'])).toEqual([]);
  });
  it('interpolates ramps along their axis and clamps at the ends', () => {
    const r: Ramp = { x0: 0, x1: 10, z0: -5, z1: 5, axis: 'x', a0: 2, a1: 6, h0: 0, h1: 2 };
    expect(rampHeight(r, 0, 0)).toBe(0);
    expect(rampHeight(r, 4, 0)).toBeCloseTo(1);
    expect(rampHeight(r, 9, 0)).toBe(2);
    expect(rampHeight(r, 4, 6)).toBeNull();
    const lm = landmarkFromManifest({ slug: 't', name: 't', zone: 'ucla', buildingId: 'way/1', url: 'models/t.glb', solids: [], ramps: [r, { ...r, axis: 'z', a0: -5, a1: 5, h0: 3, h1: 3 }] });
    expect(lm.groundAt(4, 0)).toBe(3); // highest ramp wins where they overlap
  });
});

describe('Powell entrance stair (from its manifest)', () => {
  const ground = (x: number, z: number) => landmarkById(POWELL_ID)!.groundAt(x, z);
  it('ramps up the entrance stair to the landing', () => {
    expect(ground(168, -108.5)).toBeCloseTo(0);
    expect(ground(168, -106)).toBeCloseTo(0.75);
    expect(ground(168, -103.5)).toBeCloseTo(1.5);
    expect(ground(168, -101.9)).toBe(1.5); // where the "Enter" prompt sits
  });
  it('leaves everything off the stair to the flat ground', () => {
    expect(ground(168, -115)).toBeNull();
    expect(ground(150, -102)).toBeNull();
    expect(ground(168, -90)).toBeNull();
  });
  it('rises gently enough to walk (no step above the climb limit between samples)', () => {
    let prev = 0;
    for (let z = -110; z <= -100.5; z += 0.25) {
      const y = ground(168, z) ?? 0;
      expect(Math.abs(y - prev)).toBeLessThan(0.55);
      prev = y;
    }
  });
});
