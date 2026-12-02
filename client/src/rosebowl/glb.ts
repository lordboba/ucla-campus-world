// The Rose Bowl as the exterior layer's MODEL (world/landmarks: rose_bowl.glb + its manifest), the parts that are
// pure (no three.js / DOM; tests/rosebowl-glb.test.ts): the bowl frame over the model's ramps, and the ground the model
// needs — levelled under its apron, plaza and fence (the manifest's `apron` polygon), sunk inside the bowl. rosebowl/index.ts builds the scene on it.
import type { Zone } from '../../../shared/types.ts';
import type { TerrainData } from '../terrain/load.ts';
import { ringOutside, segmentDistance, type Landmark, type LandmarkPlace } from '../world/landmarks.ts';
import { areaPlaces, placeAt } from './places.ts';
import type { Terrain } from '../world/terrain.ts';
import { terrainFromUsgs } from '../world/zoneTerrain.ts';
import { StadiumModel, type PreparedZone } from './model.ts';
import { flattenStadiumPad, sinkBowl, type PadApron } from './pad.ts';

/**
 * The bowl frame over the stadium MODEL: same ellipse family (t = 0 the inner ring / row 1, t = 1 the outer facade;
 * 192 segments, 24 sections of 8), heights from the model's walkable ramps. describe() takes y relative to the field.
 */
export class GlbStadiumModel extends StadiumModel {
  private top: number | null = null;
  private bottom = 0;
  /** Height of the tunnels' floor relative to the field (set by seatStadiumModel). */
  corridorLevel = Infinity;
  /** The manifest's named areas (rosebowl/places.ts): on their rows the HUD names the place instead of the section. */
  places: readonly LandmarkPlace[] = [];
  /**
   * rel(x, z, y): walkable height of the model relative to the field for somebody whose feet are at y (relative to
   * the field; without one: from above), or null off its ramps.
   * `corridor(x, z)`: is this point on the plan of one of the model's gate tunnels?
   */
  constructor(f: StadiumModel['f'], private rel: (x: number, z: number, y?: number) => number | null, private corridor?: (x: number, z: number) => boolean) { super(f); }

  /** Height of the top row above the field (and, in `bottom`, of row 1 behind the field wall): read once along a few radial lines. */
  private topHeight(): number {
    if (this.top !== null) return this.top;
    let top = 1, bottom = Infinity;
    for (const seg of [2, 50, 98, 146]) {
      const phi = StadiumModel.centrePhi(seg);
      for (let t = 0; t < 1; t += 0.004) {
        const p = this.point(t, phi), h = this.rel(p[0], p[1]);
        if (h === null) continue;
        if (h > top) top = h;
        if (h > 1 && h < bottom) bottom = h;        // (above the field and the steps up to the field wall)
      }
    }
    this.bottom = Number.isFinite(bottom) && bottom < top ? bottom : 0;
    return this.top = top;
  }

  override describe(x: number, z: number, y = 0): string | null {
    const { t, phi } = this.param(x, z);
    if (t >= 1) return null;
    const h = this.rel(x, z, y);
    if (t < 0 || (h !== null && h < 0.3 && y < 1)) return 'On the field';
    // in a tunnel's corridor or its open well, i.e. on its level floor (not on the rows carried over it)
    if (h !== null && Math.abs(h - this.corridorLevel) < 0.05 && this.corridor?.(x, z)) return 'Gate tunnel';
    // under the stands or between ramps; the concourse under the upper rows is at grade with decks (rows) overhead
    const above = this.rel(x, z);
    if (h === null || y < h - 2.5 || (above !== null && above > h + 2.5 && y < h + 1)) return 'Concourse';
    // the real bowl has 77 rows from the field wall to the rim, all with the same rise: counted from row 1 (behind the
    // 1.8 m field wall, not from the field: that put every seat about five rows too high)
    const top = this.topHeight(), rise = (top - this.bottom) / (GLB_ROWS - 1);
    const row = Math.min(GLB_ROWS, Math.max(1, 1 + Math.floor((h - this.bottom) / rise)));
    // a named place (the student section, the Field Club) is added at the end: quests read the leading section number
    const place = placeAt(this.places, x, z);
    return `Section ${Math.floor(StadiumModel.segmentOf(phi) / 8) + 1} · Row ${row}${place ? ` · ${place.name}` : ''}`;
  }
}

const GLB_ROWS = 77;
/**
 * Plain OSM outlines (kind 'yes', 10 m extrusions) that stand where the MODEL has its Terry Donahue Pavilion: with
 * the model seated they are not part of the scene's zone — neither drawn nor colliding (their prisms would close the
 * pavilion's arcade and the concourse beside its cores, which the model opens), and three more that abut / overlap
 * the pavilion (per the model's author). Only the scene built on the model leaves them out (ExteriorScene.hiddenOutlines
 * tells the maps); the procedural bowl keeps them.
 */
export const MODEL_REPLACED_OUTLINES: ReadonlySet<string> = new Set(['way/558309929', 'way/558309673', 'way/558309932', 'way/558309226', 'way/558309686', 'way/558309124']);
/** How far the model's bowl is sunk: nodes inside this t go to just under the field (see pad.ts sinkBowl). */
export const SINK_T = 0.62;
/** The sunk ground lies this far under the model's field (so it never shows through the turf). */
export const SINK_UNDER = 0.25;
/** Width (m) of the slope from the model's level ground (apron to the fence, south plaza) down / up to the real terrain. */
export const APRON_SKIRT = 24;
/** Height of the field relative to the model's ground when the manifest names no level and has no ramp at the centre. */
const FIELD_REL = -8.4;
/**
 * The ground the model needs level (pad.ts PadApron), from the manifest's `apron` polygon (everything inside the
 * fence and the south plaza, each plus 3 m). Undefined for a manifest without one: the pad is then the default
 * ellipse round the facade.
 */
export function apronOf(lm: Pick<Landmark, 'apron'>, centre: readonly [number, number]): PadApron | undefined {
  const ring = lm.apron;
  if (!ring || ring.length < 3) return undefined;
  const radius = Math.max(...ring.map((p) => Math.hypot(p[0] - centre[0], p[1] - centre[1])));
  return { outside: (x, z) => ringOutside(ring, x, z), skirt: APRON_SKIRT, reach: radius + APRON_SKIRT + 8 };
}

export interface SeatedStadiumModel {
  model: GlbStadiumModel;
  /** The zone to build the scene from: the stadium building kept (the scene loads the model for it), without entrances; without MODEL_REPLACED_OUTLINES. */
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
export function seatStadiumModel(usgs: TerrainData | null | undefined, prepared: PreparedZone, lm: Pick<Landmark, 'groundAt' | 'frame' | 'tunnels' | 'apron' | 'places'>): SeatedStadiumModel | null {
  if (!usgs || usgs.flat) return null;
  const { stadium, frame } = prepared;
  // the model's own heights: y = 0 at the stadium's ground, the field below it
  const fieldRel = lm.groundAt(frame.cx, frame.cz) ?? lm.frame?.field ?? FIELD_REL;
  const tunnels = lm.tunnels ?? [];
  const model = new GlbStadiumModel(frame, (x, z, y) => { const h = lm.groundAt(x, z, y === undefined ? Infinity : y + fieldRel); return h === null ? null : h - fieldRel; },
    // the plan of a gate tunnel: within half its width (and its walls) of its centre line, from the cross-aisle's edge out
    (x, z) => tunnels.some((t) => segmentDistance(t.a, t.b, x, z) < t.width / 2 + 0.5 && (x - t.a[0]) * (t.b[0] - t.a[0]) + (z - t.a[1]) * (t.b[1] - t.a[1]) > 0));
  model.corridorLevel = (lm.frame?.crossAisle ?? lm.frame?.ground ?? 0) - fieldRel;
  model.places = areaPlaces(lm);
  const zone: Zone = { ...prepared.zone, buildings: [...prepared.zone.buildings.filter((b) => !MODEL_REPLACED_OUTLINES.has(b.id)), { ...stadium, entrances: [] }] };
  const pad = flattenStadiumPad(usgs, model, apronOf(lm, [frame.cx, frame.cz]));
  const sunk = sinkBowl(pad.terrain, model, pad.baseY + fieldRel - SINK_UNDER, SINK_T);
  const terrain = terrainFromUsgs(sunk, zone, pad.affects);
  // the model stands on the pad, not on whatever is measured under its (now sunk) footprint
  terrain.setBase(stadium.id, pad.baseY);
  return { model, zone, usgs: sunk, terrain, groundY: pad.baseY, fieldY: pad.baseY + fieldRel, fieldRel };
}
