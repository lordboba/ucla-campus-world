// Pure helpers of the interior system (no DOM / three.js, unit tested in tests/interior.test.ts).

import type { Building } from '../../../shared/types.ts';
import { PLAYER_RADIUS } from '../player/playerConst.ts';
import type { Collider } from '../world/collision.ts';
import { entranceFrame } from '../world/entrances.ts';
import { EXIT_STANDOFF } from '../world/entranceRules.ts';

/** Building.id part of a generic door key `${Building.id}#${floor}:${slot}` (the id may contain '#'). */
export function genericDoorBuilding(key: string): string | undefined {
  const i = key.lastIndexOf('#');
  return i > 0 ? key.slice(0, i) : undefined;
}

/**
 * Where to put the player when leaving `b` through entrance `idx`: in front of that door, or — when
 * that spot is inside a solid (another footprint against the wall) — further out, or at another door.
 * The returned normal points away from the building.
 */
export function exitSpot(b: Pick<Building, 'footprint' | 'holes' | 'entrances' | 'centroid'>, idx: number, collider: Collider | null | undefined, groundAt?: (x: number, z: number) => number): { x: number; z: number; nx: number; nz: number } {
  const order = [idx, ...b.entrances.map((_, i) => i).filter((i) => i !== idx)].filter((i) => b.entrances[i]);
  let first: { x: number; z: number; nx: number; nz: number } | null = null;
  for (const i of order) {
    const f = entranceFrame(b, b.entrances[i]);
    for (const d of [EXIT_STANDOFF, 1.2, 2.6, 3.6, 5]) {
      const p = { x: f.x + f.nx * d, z: f.z + f.nz * d, nx: f.nx, nz: f.nz };
      first ??= p;
      // on terrain the solids have absolute heights: test at the ground height of the spot itself
      if (!collider || !collider.resolveCircle({ x: p.x, z: p.z }, PLAYER_RADIUS, groundAt?.(p.x, p.z) ?? 0)) return p;
    }
  }
  return first ?? { x: b.centroid[0], z: b.centroid[1], nx: 0, nz: 1 };
}

