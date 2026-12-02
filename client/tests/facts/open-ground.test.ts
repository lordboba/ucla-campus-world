// facts/reach.ts openGroundSpot: a plaque stands where a player can walk up to it (synthetic worlds).
import { describe, expect, it } from 'vitest';
import { mayBeShutIn, openGroundSpot, type StandWorld } from '../../src/facts/reach.ts';

/** Ground from `h`, solids as a predicate; the player is a point here. */
function world(h: (x: number, z: number) => number, solid: (x: number, z: number) => boolean): StandWorld {
  return { ground: (x, z) => h(x, z), blocked: (x, z) => solid(x, z) };
}
const flat = (): number => 0;

describe('openGroundSpot', () => {
  it('leaves a plaque on open ground where it is', () => {
    expect(openGroundSpot(world(flat, () => false), 10, 20, 2.5)).toBeNull();
  });
  it('moves a plaque out of a walled basin to the ground outside the wall', () => {
    const wall = (x: number, z: number): boolean => { const r = Math.hypot(x, z); return r > 7.2 && r < 8.2; };
    const to = openGroundSpot(world(flat, wall), 0, 0, 2.5)!;
    expect(to).not.toBeNull();
    expect(Math.hypot(to[0], to[1])).toBeGreaterThan(8.2);
    expect(Math.hypot(to[0], to[1])).toBeLessThan(10);
  });
  it('moves a plaque inside a solid next to it, even when open ground is within reach', () => {
    const plinth = (x: number, z: number): boolean => Math.abs(x) < 1.6 && Math.abs(z) < 1.1;
    const to = openGroundSpot(world(flat, plinth), 0, 0, 2.5)!;
    expect(plinth(to[0], to[1])).toBe(false);
    expect(Math.hypot(to[0], to[1])).toBeLessThan(2.5);
  });
  it('moves a plaque off a ledge that cannot be climbed onto, down to the ground below', () => {
    const h = (x: number): number => (x < 4 ? 5 : 0); // a 5 m step at x = 4, the ledge to its west is walled in
    const solid = (x: number, z: number): boolean => x < 4 && (x < -10 || Math.abs(z) > 10);
    const to = openGroundSpot(world(h, solid), 0, 0, 2.5)!;
    expect(to[0]).toBeGreaterThanOrEqual(4);
  });
});

describe('mayBeShutIn (the cheap pre-test)', () => {
  it('passes a plaque in the open, flags one in a basin, inside a solid or between close walls', () => {
    expect(mayBeShutIn(world(flat, () => false), 0, 0)).toBe(false);
    expect(mayBeShutIn(world(flat, (x, z) => { const r = Math.hypot(x, z); return r > 7.2 && r < 8.2; }), 0, 0)).toBe(true);
    expect(mayBeShutIn(world(flat, (x, z) => Math.abs(x) < 1 && Math.abs(z) < 1), 0, 0)).toBe(true);
    expect(mayBeShutIn(world(flat, (x, z) => Math.abs(z) > 3 && Math.abs(x) > 3), 0, 0)).toBe(false); // a crossing: 4 ways out
    expect(mayBeShutIn(world(flat, (_x, z) => Math.abs(z) > 3), 0, 0)).toBe(true); // a street: the search decides
  });
  it('every plaque it passes, openGroundSpot leaves where it is', () => {
    const w = world(flat, (x, z) => Math.hypot(x - 20, z) < 4);
    expect(mayBeShutIn(w, 0, 0)).toBe(false);
    expect(openGroundSpot(w, 0, 0, 2.5)).toBeNull();
  });
});
