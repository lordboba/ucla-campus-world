// Collision prisms of a zone's buildings on its terrain — pure (no three.js / DOM), shared by the exterior
// scene and the node data checks (scripts/terrain-reach.ts), so they can never disagree about where a wall is.
// Rule (the lit exterior layer's): a building stands on Terrain.baseOf(); ground-floor buildings are solid
// from far below that ground (hillsides: the downhill wall reaches the terrain) to the roof, raised parts
// (bridges, upper volumes: minHeight > 0) from their underside to the roof.
import type { Building, Zone } from '../../../shared/types.ts';
import type { CollisionGrid } from './collision.ts';
import { NO_COLLIDE } from './entranceRules.ts';
import type { Terrain } from './terrain.ts';
import { formsOf } from '../passages/forms.ts';

export function buildingSolidRange(b: Pick<Building, 'height' | 'minHeight'>, base: number): { bottom: number; top: number } {
  const lift = b.minHeight ?? 0;
  return { bottom: lift > 0 ? base + lift : base - 60, top: base + Math.max(b.height, 3) };
}

/**
 * Add every colliding building of the zone to a grid (ref = index into zone.buildings).
 * `lifts`: building id → height above its base where its collider starts (a landmark model's walk-under
 * clearance: bridge parts that OSM maps without a min_height), see world/landmarks.ts clearanceLift.
 */
export function addTerrainBuildingSolids(grid: CollisionGrid, zone: Pick<Zone, 'buildings'>, terrain: Terrain, open?: ReadonlySet<string>, lifts?: ReadonlyMap<string, number>): void {
  zone.buildings.forEach((b, i) => {
    // `open`: buildings whose landmark model is walked IN (stadiums: Landmark.structural) — its solids stand instead
    if (NO_COLLIDE.has(b.kind) || b.footprint.length < 3 || open?.has(b.id)) return;
    // passages cut through the mass (passages/forms.ts): one prism per remaining piece, raised over the opening
    for (const f of formsOf(b)) {
      const base = terrain.baseOf(b.id, b.centroid), r = buildingSolidRange(f, base), lift = lifts?.get(b.id);
      grid.add(f.footprint, f.holes, lift !== undefined ? Math.max(r.bottom, base + lift) : r.bottom, r.top, i);
    }
  });
}
