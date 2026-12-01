// The Rose Bowl as the exterior layer's MODEL (world/landmarks: rose_bowl.glb + its manifest), the parts that are
// pure (no three.js / DOM; tests/rosebowl-glb.test.ts): the bowl frame over the model's ramps, and the ground the model
// needs — levelled under its apron, plaza and fence, sunk inside the bowl. rosebowl/index.ts builds the scene on it.
import type { Zone } from '../../../shared/types.ts';
import type { TerrainData } from '../terrain/load.ts';
import type { Landmark } from '../world/landmarks.ts';
import type { Terrain } from '../world/terrain.ts';
import { terrainFromUsgs } from '../world/zoneTerrain.ts';
import { APRON_RADIUS, FIELD_Y, TUNNEL_S0, apronDistance, contourS } from './geometry.ts';
import { StadiumModel, type PreparedZone } from './model.ts';
import { flattenStadiumPad, sinkBowl, type PadApron } from './pad.ts';

/**
 * The bowl frame over the stadium MODEL: same ellipse family (t = 0 the inner ring / row 1, t = 1 the outer facade;
 * 192 segments, 24 sections of 8), heights from the model's walkable ramps. describe() takes y relative to the field.
 */
export class GlbStadiumModel extends StadiumModel {
  private top: number | null = null;
  /** rel(x, z): walkable height of the model relative to the field, or null off its ramps. */
  /** `corridor(x, z)`: is this point in one of the model's gate corridors (the tunnels and their run under the upper rows)? */
  constructor(f: StadiumModel['f'], private rel: (x: number, z: number) => number | null, private corridor?: (x: number, z: number) => boolean) { super(f); }

  /** Height of the top row above the field: read once along a few radial lines. */
  private topHeight(): number {
    if (this.top !== null) return this.top;
    let top = 1;
    for (const seg of [2, 50, 98, 146]) {
      const phi = StadiumModel.centrePhi(seg);
      for (let t = 0; t < 1; t += 0.004) { const p = this.point(t, phi), h = this.rel(p[0], p[1]); if (h !== null && h > top) top = h; }
    }
    return this.top = top;
  }

  override describe(x: number, z: number, y = 0): string | null {
    const { t, phi } = this.param(x, z);
    if (t >= 1) return null;
    const h = this.rel(x, z);
    if (t < 0 || (h !== null && h < 0.3 && y < 1)) return 'On the field';
    if (this.corridor?.(x, z)) return 'Gate tunnel';
    // under the stands or between ramps
    if (h === null || y < h - 2.5) return 'Concourse';
    // the real bowl has 77 rows from the field wall to the rim: an even rise is close enough for a seat number
    const row = Math.min(GLB_ROWS, Math.max(1, 1 + Math.floor((h / this.topHeight()) * GLB_ROWS)));
    return `Section ${Math.floor(StadiumModel.segmentOf(phi) / 8) + 1} · Row ${row}`;
  }
}

const GLB_ROWS = 77;
/** How far the model's bowl is sunk: nodes inside this t go to just under the field (see pad.ts sinkBowl). */
export const SINK_T = 0.62;
/** The sunk ground lies this far under the model's field (so it never shows through the turf). */
export const SINK_UNDER = 0.25;
/** Width (m) of the slope from the model's level ground (apron to the fence, south plaza) down / up to the real terrain. */
export const APRON_SKIRT = 24;
/** The ground the Rose Bowl model needs level (pad.ts PadApron). */
export const ROSE_BOWL_APRON: PadApron = { outside: apronDistance, skirt: APRON_SKIRT, reach: APRON_RADIUS + APRON_SKIRT + 8 };

export interface SeatedStadiumModel {
  model: GlbStadiumModel;
  /** The zone to build the scene from: the stadium building kept (the scene loads the model for it), without entrances. */
  zone: Zone;
  /** The levelled and sunk heightfield, and the same as the scene's Terrain (the stadium seated on the pad). */
  usgs: TerrainData; terrain: Terrain;
  /** Game y of the ground the model stands on (the pad) and of its field. */
  groundY: number; fieldY: number;
  /** Height of the field relative to the model's ground (-8.4). */
  fieldRel: number;
}

/**
 * Seat the stadium model on the zone's terrain: level under the whole of the model's ground (out to its fence, and its
 * south plaza), sunk inside the bowl. Null on a flat world (the terrain files failed to load): the model's field lies
 * 8.4 m BELOW its ground, and a ground that cannot be sunk would lie over it — the caller falls back to the procedural
 * bowl, whose field is AT the ground.
 */
export function seatStadiumModel(usgs: TerrainData | null | undefined, prepared: PreparedZone, lm: Pick<Landmark, 'groundAt'>): SeatedStadiumModel | null {
  if (!usgs || usgs.flat) return null;
  const { stadium, frame } = prepared;
  // the model's own heights: y = 0 at the stadium's ground, the field below it
  const fieldRel = lm.groundAt(frame.cx, frame.cz) ?? FIELD_Y;
  const model = new GlbStadiumModel(frame, (x, z) => { const h = lm.groundAt(x, z); return h === null ? null : h - fieldRel; },
    // a gate corridor: the ramps at the stadium's ground level behind the cross-aisle (no row is at that height)
    (x, z) => { const h = lm.groundAt(x, z); return h !== null && Math.abs(h) < 0.05 && contourS(x, z) > TUNNEL_S0; });
  const zone: Zone = { ...prepared.zone, buildings: [...prepared.zone.buildings, { ...stadium, entrances: [] }] };
  const pad = flattenStadiumPad(usgs, model, ROSE_BOWL_APRON);
  const sunk = sinkBowl(pad.terrain, model, pad.baseY + fieldRel - SINK_UNDER, SINK_T);
  const terrain = terrainFromUsgs(sunk, zone, pad.affects);
  // the model stands on the pad, not on whatever is measured under its (now sunk) footprint
  terrain.setBase(stadium.id, pad.baseY);
  return { model, zone, usgs: sunk, terrain, groundY: pad.baseY, fieldY: pad.baseY + fieldRel, fieldRel };
}
