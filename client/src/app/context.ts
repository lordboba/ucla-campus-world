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

/**
 * Which surface a ZoneWorld.groundAt query answers where layers overlap (a stair flight cut across a doorstep, a
 * landmark's plinth or ramp above it, the Rose Bowl rows over a tunnel). Each past mistake here put things metres
 * off the ground (1a4580f crowd 0.5-2 m above the rows; 3604553 exits 3.4 m up on Boelter's flight).
 *  - number   feet height of whoever asks: surfaces within step-up reach of it (the player, anything walking on).
 *  - 'floor'  the lower layer: a marker, sign or prop placed without a height (reachable from the ground).
 *  - 'top'    whatever is highest: teleports, cameras, "what is on top here".
 *  - 'street' where somebody walking in from street level stands (probe 2.5 m above the terrain): crowds, NPCs.
 * Where somebody leaving or approaching a DOOR stands is none of these: world/doorSill.ts doorApproach().
 */
export type GroundProbe = number | 'floor' | 'top' | 'street';

/** Street-level probe: how far above the bare terrain 'street' looks for a surface. */
export const STREET_PROBE = 2.5;

/** The feet height a GroundProbe stands for (undefined = the lower layer). Only ZoneWorld implementations call this. */
export function probeFromY(probe: GroundProbe, terrainAt: (x: number, z: number) => number, x: number, z: number): number | undefined {
  if (typeof probe === 'number') return probe;
  if (probe === 'top') return Infinity;
  if (probe === 'street') return terrainAt(x, z) + STREET_PROBE;
  return undefined;
}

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
  /**
   * Walkable height at (x,z): terrain (or the stair flight cut into it), or a landmark/POI surface (steps, stands,
   * bridges, decks). `probe` says WHICH layer where several overlap (see GroundProbe); it is required on purpose.
   */
  groundAt(x: number, z: number, probe: GroundProbe): number;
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

/**
 * THE layering rule behind ZoneWorld.groundAt: the terrain (or the stair flight cut into it), or the highest of the
 * extra surfaces above it that answers for the probe's feet height. Shared with the headless world sweep
 * (scripts/world-sweep.ts).
 */
export function layeredGround(world: Pick<ZoneWorld, 'terrainAt' | 'cutAt' | 'surfaces'>, x: number, z: number, probe: GroundProbe): number {
  const fromY = probeFromY(probe, world.terrainAt, x, z);
  let y = world.cutAt?.(x, z) ?? world.terrainAt(x, z);
  for (const s of world.surfaces) { const sy = s(x, z, fromY); if (sy !== undefined && sy > y) y = sy; }
  return y;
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
  /** Resolves once every feature has registered (app/index.ts registerFeatures): background work that the
   *  features still change while they register (e.g. the court door check) waits for it. */
  readonly featuresReady: Promise<void>;
  /** Test hooks merged into window.__game (exhaustive sweeps, test-only overrides). */
  testApi: Record<string, unknown>;
}
