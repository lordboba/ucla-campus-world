// buildingPrisms: the solid each streamed building occupies, for collision / grapple modules. Pure.
// Uses exactly the same footprint cleaning, terrain seat and roof resolution as the meshes (geometry.ts).
import type { Building, BuildingGround, XZ, Zone } from '../../../shared/types.ts';
import type { SeatOptions } from '../terrain/seat.ts';
import { buildingExtent, prepareFootprint, resolveRoof } from './geometry.ts';

export interface BuildingPrism {
  id: string;
  /** Index into zone.buildings. */
  index: number;
  /** Outer ring, positive shoelace area (x east, z south), implicitly closed. */
  ring: XZ[];
  /** Courtyards (negative shoelace area). */
  holes: XZ[][];
  /** Bottom of the solid: the lowest ground under the footprint minus the plinth embed for grounded buildings,
   *  seat + minHeight for floating building parts. */
  bottom: number;
  /** Top of the walls (terrain seat + Building.height). Walkable roof level for flat roofs is `deck`. */
  top: number;
  /** Game y of the ground floor (terrain seat): doors and interiors are at this height. */
  baseY: number;
  /** Roof deck level: top - 0.6 behind a parapet, top for bare flat roofs, top + rise for tiled decks. */
  deck: number;
  /** Highest point of the roof (ridge), >= top. */
  roofTop: number;
  /** True when the roof is pitched all the way (gabled / hipped rectangle): nothing level to stand on. */
  pitched: boolean;
}

/**
 * One prism per building of the zone (skipping `exclude` ids and degenerate footprints), seated on the terrain.
 * `buildingGround` is TerrainFile.buildingGround; pass the same `seat` options the ChunkManager was given.
 */
export function buildingPrisms(
  zone: Pick<Zone, 'buildings'>, buildingGround: Readonly<Record<string, BuildingGround>> | null | undefined,
  opts: { seat?: SeatOptions; exclude?: ReadonlySet<string> | null } = {},
): BuildingPrism[] {
  const out: BuildingPrism[] = [];
  zone.buildings.forEach((b: Building, index: number) => {
    if (opts.exclude && opts.exclude.has(b.id)) return;
    const fp = prepareFootprint(b);
    if (!fp) return;
    const ext = buildingExtent(b, buildingGround, opts.seat);
    if (!Number.isFinite(ext.y0) || !Number.isFinite(ext.y1)) return;
    const roof = resolveRoof(b, fp.outer, fp.holes, fp.area);
    const pitched = !!roof.rect && (roof.kind === 'gabled' || roof.kind === 'hipped');
    out.push({
      id: b.id, index, ring: fp.outer, holes: fp.holes,
      bottom: ext.grounded ? ext.y0 - ext.plinthHeight : ext.y0,
      top: ext.y1, baseY: ext.baseY,
      deck: roof.kind === 'parapet' ? ext.y1 - 0.6 : roof.kind === 'hip-skirt' ? ext.y1 + roof.rise : ext.y1,
      roofTop: ext.y1 + roof.rise, pitched,
    });
  });
  return out;
}
