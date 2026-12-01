// Every passage centre line stays walkable as the game builds the world (building forms + landmark solids carved,
// lidar terrain, climb rule): scripts/passages-walk.ts. Plus the carve step on its own.
import { describe, expect, it } from 'vitest';
import type { Passage } from '../../../shared/types.ts';
import { auditPassages } from '../../scripts/passages-walk.ts';
import { carvePassages } from '../../src/passages/carve.ts';
import { CollisionGrid } from '../../src/world/collision.ts';

describe('passages walkability', () => {
  it('carve: a solid across a passage strip is opened below the soffit and kept above it', () => {
    const g = new CollisionGrid(4);
    g.add([[0, 0], [20, 0], [20, 4], [0, 4]], undefined, -60, 10, 1);   // a wall across x
    const p = { id: 'p', zone: 'ucla', kind: 'passage', osmIds: [], highway: 'footway', buildingIds: [], line: [], width: 3, widthSource: 'default', clearance: 3, clearanceSource: 'default', mouths: [],
      strips: [{ ring: [[8.5, -2], [11.5, -2], [11.5, 6], [8.5, 6]], centre: [[10, -2], [10, 6]] }] } as unknown as Passage;
    expect(carvePassages(g, [p], () => 0)).toBe(1);
    expect(g.resolveCircle({ x: 10, z: 2 }, 0.35, 0)).toBe(false);        // through the opening
    expect(g.resolveCircle({ x: 4, z: 2 }, 0.35, 0)).toBe(true);          // the wall beside it
    expect(g.resolveCircle({ x: 10, z: 2 }, 0.35, 4)).toBe(true);         // above the soffit
  });
  it('every passage centre line in the ucla zone is free and climbable (playtest regression: Geology, Ackerman, Bruin Theater ...)', () => {
    const r = auditPassages();
    expect(r.checked).toBeGreaterThan(50);
    expect(r.issues).toEqual([]);
  }, 120_000);
});
