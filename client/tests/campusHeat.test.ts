import { describe, expect, it } from 'vitest';
import {
  UcpdPatrolSystem,
  addHeat,
  cartTargetSpeed,
  clearHeat,
  createHeatState,
  dropHeatFromDisguise,
  heatStars,
} from '../src/mount/campusHeat.ts';

describe('Campus Heat (1-3 Star Wanted System) & UCPD Patrol Carts', () => {
  it('scales heat into 0..3 stars, sheds heat when ditching Banana Man disguise, and clears cleanly', () => {
    const st = createHeatState();
    expect(heatStars(st)).toBe(0);

    expect(addHeat(st, 1.2, true)).toBe(1);
    expect(addHeat(st, 1.2, true)).toBe(2);
    expect(addHeat(st, 2.0, true)).toBe(3);
    expect(cartTargetSpeed(3)).toBeGreaterThan(cartTargetSpeed(2));
    expect(cartTargetSpeed(2)).toBeGreaterThan(cartTargetSpeed(1));

    // Taking off Banana Man suit drops 1.5 stars
    expect(dropHeatFromDisguise(st)).toBe(true);
    expect(heatStars(st)).toBe(1);
    expect(dropHeatFromDisguise(st)).toBe(false);

    clearHeat(st);
    expect(heatStars(st)).toBe(0);
  });

  it('spawns patrolling UCPD carts, detects witnesses nearby, and catches wanted players', () => {
    const patrol = new UcpdPatrolSystem();
    try {
      // Near Bruin Plaza patrol start (-82, 10) -> witnessed!
      expect(patrol.isWitnessed(-80, 12, 65)).toBe(true);
      // Far off campus -> not witnessed
      expect(patrol.isWitnessed(900, 900, 65)).toBe(false);

      // Stand right on top of a chasing cart -> caught within ~0.5 s
      let caught = false;
      for (let i = 0; i < 12; i++) {
        const r = patrol.update(0.08, 2, -82, 10, () => 0);
        if (r.caught) { caught = true; break; }
      }
      expect(caught).toBe(true);
    } finally {
      patrol.dispose();
    }
  });
});
