// Integration seam between the base game (core/, world/, interior/, game/ ...) and the feature
// modules (terrain, sky, stream, landmarks, traversal, dorms, tunnels, facts, quests, pois, perf).
// main.ts builds one AppContext and calls registerFeatures(ctx) (./index.ts); every feature has
// ONE file in ./features/ exporting `register(ctx): void | Promise<void>` and is listed in
// ./index.ts. Features talk to each other only through this context and the game's event bus.
import type { Building, Zone, ZoneId } from '../../../shared/types.ts';
import type { QualityPreset, Weather } from '../../../shared/protocol-ext.ts';
import type { TerrainSampler } from '../world/zoneTerrain.ts';
import type { Game } from '../core/game.ts';
import type { Campus } from '../data/campus.ts';
import type { Gameplay } from '../game/index.ts';
import type { InteriorSystem } from '../interior/index.ts';

/** A solid prism in zone coordinates with absolute heights (terrain seat included). */
export interface WorldSolid { ring: [number, number][]; holes?: [number, number][][]; bottom: number; top: number; }

/** Per-zone world services. Filled in by the world features (terrain, stream, landmarks, pois). */
export interface ZoneWorld {
  zone: Zone;
  /**
   * The zone's terrain sampler (world/zoneTerrain.ts: ONE interface whatever the data — the lidar terrain of the
   * lit exterior for UCLA, our USGS heightfield for the Rose Bowl / Jackie Robinson Stadium); null => flat world at y = 0.
   */
  heightfield: TerrainSampler | null;
  /** Bare terrain height at (x,z) (0 when flat). */
  terrainAt(x: number, z: number): number;
  /**
   * Where the drawn terrain is cut away and replaced by built steps (the exterior layer's outdoor stairs,
   * world/stairs.ts): the flight's height there, undefined elsewhere. It REPLACES terrainAt as the base of
   * groundAt even when lower than the heightfield. Unset = no cuts.
   */
  cutAt?(x: number, z: number): number | undefined;
  /** Walkable height at (x,z): terrain (or the stair flight cut into it), or a landmark/POI surface (steps, stands, bridges) within step-up reach of fromY. */
  groundAt(x: number, z: number, fromY?: number): number;
  /** Seat height of a building's ground floor (terrain under its footprint; 0 when flat). */
  buildingBaseY(building: Building): number;
  /** Extra walkable-surface providers (landmarks, POI stairs/bridges); return undefined when not over the surface. */
  surfaces: Array<(x: number, z: number, fromY?: number) => number | undefined>;
  /** Extra collision solids beyond the generic buildings (landmarks, POI walls). */
  solids: WorldSolid[];
  /** Grapple anchor points contributed by landmarks/POIs (absolute y). */
  grapplePoints: [number, number, number][];
  /** Building.ids whose generic extrusion is replaced by a dedicated landmark model. */
  replacedBuildings: Set<string>;
}

export interface AppContext {
  readonly game: Game;
  readonly campus: Campus;
  readonly interiors: InteriorSystem;
  readonly gameplay: Gameplay;
  /** Active graphics preset (perf feature keeps it current; default until then). */
  quality: QualityPreset;
  /** Latest weather per zone from the server ('fallback' clear skies until the first message). */
  weather: Map<ZoneId, Weather>;
  /** World services per loaded zone. */
  worlds: Map<ZoneId, ZoneWorld>;
  /** World of the zone the player is in (creates a flat default when the zone has none yet). */
  world(zone?: ZoneId): ZoneWorld;
  /** Called for every zone already loaded and every zone loaded later, after its ZoneWorld exists. */
  onZone(cb: (world: ZoneWorld) => void): void;
  /** Named cross-feature services (e.g. 'facts', 'quests', 'traversal', 'sky', 'perf', 'tunnels', 'dorms'). */
  services: Map<string, unknown>;
  /** Test hooks merged into window.__game (exhaustive sweeps, test-only overrides). */
  testApi: Record<string, unknown>;
}
