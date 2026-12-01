// ZoneWorld.groundAt answers a NAMED layer (app/context.ts GroundProbe). Past mistakes put things metres off the
// ground by asking the wrong layer: 1a4580f (Game Day crowd 0.5-2 m above the Rose Bowl rows), 3604553 (exits 3.4 m
// up on the flight over Boelter's doorstep). Here: a terrain at 10 with a ramp at 11 and a deck at 16 over it.
import { describe, expect, it } from 'vitest';
import { createContext } from '../src/app/index.ts';
import type { ZoneWorld } from '../src/app/context.ts';

function world(): ZoneWorld {
  const game = { state: { zone: 'ucla' }, zoneData: () => ({ id: 'ucla' }), bus: { on: () => () => {} }, loadedZones: () => [] };
  const ctx = createContext(game as never, {} as never, {} as never, {} as never);
  const w = ctx.world('ucla');
  w.terrainAt = () => 10;
  // a landmark with a ramp and, over it, a deck reached only from at or above 15.4 (world/landmarks.ts groundAt)
  w.surfaces.push((_x, _z, fromY) => (fromY !== undefined && fromY >= 15.4 ? 16 : 11));
  return w;
}

describe('ZoneWorld.groundAt probes', () => {
  it("'floor' is the lower layer (props, markers placed without a height)", () => {
    expect(world().groundAt(0, 0, 'floor')).toBe(11);
  });
  it("'top' is whatever is highest (teleports, cameras)", () => {
    expect(world().groundAt(0, 0, 'top')).toBe(16);
  });
  it("'street' is what somebody walking in from street level reaches (terrain + 2.5 m)", () => {
    expect(world().groundAt(0, 0, 'street')).toBe(11);
  });
  it('a feet height selects the layer within reach of it', () => {
    const w = world();
    expect(w.groundAt(0, 0, 11)).toBe(11);
    expect(w.groundAt(0, 0, 16)).toBe(16);
  });
  it('the probe is required: a call without one does not compile', () => {
    const w = world();
    // @ts-expect-error -- groundAt(x, z) without a GroundProbe is the shortcut this type exists to refuse
    expect(() => w.groundAt(0, 0)).not.toThrow();
  });
});
