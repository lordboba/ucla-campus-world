// Landmark.groundBounds (world/landmarks.ts): the exterior scene skips a landmark for ground queries outside this
// box, so groundAt() must be null everywhere outside it — and the ramp lookup's own early-out must not hide a ramp.
import { describe, expect, it } from 'vitest';
import { LANDMARKS, loadZoneLandmarks, rampHeight } from '../../src/world/landmarks.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

describe('landmark ground bounds', () => {
  it('every ramp and deck of every landmark (Rose Bowl included) lies inside groundBounds; groundAt is null outside', async () => {
    await loadZoneLandmarks('rosebowl');
    expect(LANDMARKS.length).toBeGreaterThan(50);
    let withGround = 0, probes = 0;
    for (const lm of LANDMARKS) {
      const [x0, x1, z0, z1] = lm.groundBounds;
      for (const r of lm.ramps) expect(r.x0 >= x0 && r.x1 <= x1 && r.z0 >= z0 && r.z1 <= z1, lm.url).toBe(true);
      for (const d of lm.decks ?? []) for (const p of d.ring) expect(p[0] >= x0 && p[0] <= x1 && p[1] >= z0 && p[1] <= z1, lm.url).toBe(true);
      if (!lm.ramps.length && !(lm.decks ?? []).length) { expect(x0 > x1, lm.url).toBe(true); continue; }
      withGround++;
      // a ring of points just outside the box, at every feet height that matters
      const w = x1 - x0, h = z1 - z0;
      let outside = 0;
      for (let i = 0; i < 64; i++) {
        const t = i / 64, e = 0.01;
        for (const [x, z] of [[x0 - e, z0 + t * h], [x1 + e, z0 + t * h], [x0 + t * w, z0 - e], [x0 + t * w, z1 + e]] as const) {
          for (const fromY of [undefined, 0, 30, Infinity]) { probes++; if (lm.groundAt(x, z, fromY) !== null) outside++; }
        }
      }
      expect(outside, `${lm.url}: ground found outside the box`).toBe(0);
      // inside: the lookup still finds each ramp at its centre (highest ramp there wins)
      for (const r of lm.ramps.slice(0, 400)) {
        const x = (r.x0 + r.x1) / 2, z = (r.z0 + r.z1) / 2, got = lm.groundAt(x, z);
        expect(got, lm.url).not.toBeNull();
        expect(got!).toBeGreaterThanOrEqual(rampHeight(r, x, z)! - 1e-9);
      }
    }
    expect(withGround).toBeGreaterThan(5);
    expect(probes).toBeGreaterThan(1000);
  });
});
