import { describe, expect, it } from 'vitest';
import { LANDMARKS, POWELL, landmarksFor, powellGround } from '../src/world/landmarks.ts';

describe('Powell landmark', () => {
  it('ramps up the entrance stair to the landing', () => {
    expect(powellGround(168, -108.5)).toBeCloseTo(0);
    expect(powellGround(168, -106)).toBeCloseTo(0.75);
    expect(powellGround(168, -103.5)).toBeCloseTo(1.5);
    expect(powellGround(168, -101.9)).toBe(1.5); // where the "Enter" prompt sits
  });
  it('leaves everything off the stair to the flat ground', () => {
    expect(powellGround(168, -115)).toBeNull();
    expect(powellGround(150, -102)).toBeNull();
    expect(powellGround(168, -90)).toBeNull();
  });
  it('rises gently enough to walk (no step above the climb limit between samples)', () => {
    let prev = 0;
    for (let z = -110; z <= -100.5; z += 0.25) {
      const y = powellGround(168, z) ?? 0;
      expect(Math.abs(y - prev)).toBeLessThan(0.55);
      prev = y;
    }
  });
  it('is only used where its building exists', () => {
    expect(landmarksFor('ucla', [POWELL.buildingId])).toEqual([POWELL]);
    expect(landmarksFor('ucla', ['way/1'])).toEqual([]);
    expect(LANDMARKS.every((l) => l.solids.every(([x0, x1, z0, z1, top]) => x0 < x1 && z0 < z1 && top > 0))).toBe(true);
  });
});
