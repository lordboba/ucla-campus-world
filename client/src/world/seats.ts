// Vertical placement of a zone's buildings on its terrain — pure (no three.js / DOM), shared by the
// exterior scene (meshes + collision), the node data checks (scripts/terrain-reach.ts) and tests, so
// they can never disagree about where a wall is.
import type { Building, Zone } from '../../../shared/types.ts';
import type { TerrainData } from '../terrain/load.ts';
import { computeBuildingGround, seatBuilding, type BuildingSeat } from '../terrain/seat.ts';
import type { CollisionGrid } from './collision.ts';
import { NO_COLLIDE } from './entranceRules.ts';

/**
 * Seat of every building: the published buildingGround table (default policy of terrain/seat.ts: floor level
 * with the HIGHEST ground under the footprint, plinth down to 1 m below the lowest), measured on the
 * heightfield for buildings missing from the table or inside `reseat` (an area whose heights were edited
 * after the table was generated, e.g. the Rose Bowl pad).
 */
export function seatBuildings(zone: Pick<Zone, 'buildings'>, terrain: TerrainData, reseat?: (x: number, z: number) => boolean): Map<string, BuildingSeat> {
  const hf = terrain.heightfield, seats = new Map<string, BuildingSeat>();
  for (const b of zone.buildings) {
    if (b.footprint.length < 3) continue;
    const measured = reseat?.(b.centroid[0], b.centroid[1]) || (!terrain.flat && !Object.prototype.hasOwnProperty.call(terrain.buildingGround, b.id));
    seats.set(b.id, measured
      ? seatBuilding({ [b.id]: computeBuildingGround(b.footprint, hf, b.centroid) }, b.id)
      : seatBuilding(terrain.buildingGround, b.id));
  }
  return seats;
}

/** Absolute height range in which a building is solid: from below its plinth (or its raised underside) to the roof. */
export function solidRange(b: Pick<Building, 'height' | 'minHeight'>, seat: BuildingSeat | undefined): { bottom: number; top: number } {
  const baseY = seat?.baseY ?? 0, minH = b.minHeight ?? 0;
  return { bottom: minH > 0.2 ? baseY + minH : (seat?.groundMin ?? 0) - 1, top: baseY + Math.max(b.height, 3) };
}

/** Add every colliding building of the zone to a grid (ref = index into zone.buildings). */
export function addBuildingSolids(grid: CollisionGrid, zone: Pick<Zone, 'buildings'>, seats: Map<string, BuildingSeat>): void {
  zone.buildings.forEach((b, i) => {
    if (NO_COLLIDE.has(b.kind) || b.footprint.length < 3) return;
    const r = solidRange(b, seats.get(b.id));
    grid.add(b.footprint, b.holes, r.bottom, r.top, i);
  });
}
