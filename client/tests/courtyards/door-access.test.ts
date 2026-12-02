// courtyards/doorAccess.ts: a court door is usable both ways only when the court has a way out (synthetic world).
import { describe, expect, it } from 'vitest';
import type { XZ } from '../../../shared/types.ts';
import { courtDoorAccess } from '../../src/courtyards/doorAccess.ts';
import { drain, type WalkWorld } from '../../src/world/walkFlood.ts';

// a 30 x 30 m building with a 10 x 10 m court in the middle; the court door is on the court's west wall
const footprint: XZ[] = [[0, 0], [30, 0], [30, 30], [0, 30]];
const court: XZ[] = [[10, 10], [20, 10], [20, 20], [10, 20]];
const inBox = (x: number, z: number, x0: number, z0: number, x1: number, z1: number): boolean => x > x0 && x < x1 && z > z0 && z < z1;
function world(passage: boolean): WalkWorld {
  return {
    ground: () => 0,
    blocked: (x, z) => inBox(x, z, 0, 0, 30, 30) && !inBox(x, z, 10, 10, 20, 20) && !(passage && inBox(x, z, 13.5, -1, 16.5, 11)),
  };
}
const shape = { ring: court, footprints: [footprint] }, prompt = { x: 11.5, z: 15, r: 1.8 }, leave: XZ = [11.5, 15];

describe('courtDoorAccess', () => {
  it('a court shut in by its building: the door can be used neither way', () => {
    expect(drain(courtDoorAccess(world(false), shape, prompt, leave))).toEqual({ enter: false, leave: false });
  });
  it('a passage through the building to the court: the door works both ways', () => {
    expect(drain(courtDoorAccess(world(true), shape, prompt, leave))).toEqual({ enter: true, leave: true });
  });
  it('a sunken court one can drop into but not climb out of: leaving there is refused', () => {
    const w: WalkWorld = { ground: (x, z) => (inBox(x, z, 10, 10, 20, 20) ? -3 : 0), blocked: world(true).blocked };
    expect(drain(courtDoorAccess(w, shape, prompt, leave))).toEqual({ enter: true, leave: false });
  });
});
