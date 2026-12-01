// Walk-under clearances of landmark manifests: a bridge part's footprint collider starts at the soffit.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Zone } from '../../../shared/types.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { loadZoneLandmarks, clearanceLift, LANDMARKS } from '../../src/world/landmarks.ts';
import { addTerrainBuildingSolids } from '../../src/world/solids.ts';
import { Terrain } from '../../src/world/terrain.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

const zone = JSON.parse(readFileSync(fileURLToPath(new URL('../../public/world/ucla.json', import.meta.url)), 'utf8')) as Zone;

describe('landmark clearances', () => {
  it('a box that holds the whole footprint lifts the collider; a partial or invalid box does not', () => {
    const fp: [number, number][] = [[0, 0], [4, 0], [4, 10], [0, 10]];
    expect(clearanceLift(fp, [{ x0: 0, x1: 4, z0: 0, z1: 10, under: 4.3 }])).toBe(4.3);
    expect(clearanceLift(fp, [{ x0: 0, x1: 4, z0: 0, z1: 10, under: 5 }, { x0: -1, x1: 5, z0: -1, z1: 11, under: 3.4 }])).toBe(3.4);
    expect(clearanceLift(fp, [{ x0: 0, x1: 4, z0: 0, z1: 5, under: 4 }])).toBeUndefined();
    expect(clearanceLift(fp, [{ x0: 0, x1: 4, z0: 0, z1: 10, under: NaN }, { x0: 0, x1: 4, z0: 0, z1: 10, under: 0 }])).toBeUndefined();
    expect(clearanceLift(fp, undefined)).toBeUndefined();
  });

  it('the two Anderson bridges: the walk underneath is free, the deck above still collides', () => {
    const bridges = LANDMARKS.filter((l) => l.clearances?.length);
    expect(bridges.map((l) => l.buildingId).sort()).toEqual(['way/1152240367', 'way/1152741100']);
    for (const lm of bridges) {
      const b = zone.buildings.find((x) => x.id === lm.buildingId)!;
      const lift = clearanceLift(b.footprint, lm.clearances)!;
      expect(lift, lm.buildingId).toBeGreaterThan(3);
      const open = new CollisionGrid(), solid = new CollisionGrid(), only = { buildings: [b] }, terrain = Terrain.flat();
      addTerrainBuildingSolids(solid, only, terrain);
      addTerrainBuildingSolids(open, only, terrain, undefined, new Map([[b.id, lift]]));
      const [cx, cz] = b.centroid;
      // a walker standing on the ground in the middle of the footprint, then someone at deck height
      expect(solid.resolveCircle({ x: cx, z: cz }, 0.4, 0.1), 'without the clearance').toBe(true);
      expect(open.resolveCircle({ x: cx, z: cz }, 0.4, 0.1), 'under the bridge').toBe(false);
      expect(open.resolveCircle({ x: cx, z: cz }, 0.4, lift + 0.5), 'inside the deck').toBe(true);
    }
  });
});
