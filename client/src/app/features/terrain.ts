// terrain feature — fills the per-zone ZoneWorld from the ONE terrain the exterior scene was built on
// (world/zoneTerrain.ts: UCLA = the lit exterior layer's lidar terrain, world/ucla.terrain.*; Rose Bowl and
// Jackie Robinson Stadium = our USGS 3DEP heightfield converted to the same sampler; fixtures = flat).
// Loading, the ground meshes, building seats, collision heights and doors are base-world code
// (world/exteriorScene.ts, because the first zone is built before any feature registers). This file
// publishes those results to the other features through ctx.worlds, turns ZoneWorld.groundAt into THE
// walkable-height query of the exterior scene (so surfaces that later features add — landmark steps, POI
// bridges — are walked on), and keeps the scene in step with what features put into the ZoneWorld:
// replacedBuildings (their generic extrusion is hidden) and solids (added to the scene's collision grid).
import type { ZoneId } from '../../../../shared/types.ts';
import { exitSpot } from '../../interior/doorKeys.ts';
import { canClimb } from '../../player/controller.ts';
import { PLAYER_RADIUS } from '../../player/playerConst.ts';
import { doorApproach } from '../../world/doorSill.ts';
import { downloadStats } from '../../world/downloads.ts';
import { groundTileProgress } from '../../world/groundTiles.ts';
import { raycastSampler, type SamplerHit } from '../../world/zoneTerrain.ts';
import type { AppContext, WorldSolid, ZoneWorld } from '../context.ts';

export type TerrainHit = SamplerHit;

export interface TerrainService {
  /** First hit of a ray with the bare terrain of the current zone (grapple, placement); null on a miss. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, out?: TerrainHit): TerrainHit | null;
  /** Push ZoneWorld.replacedBuildings / solids of a zone into its exterior scene now (also done once a second). */
  sync(zone?: ZoneId): void;
}
export const terrainService = (ctx: AppContext): TerrainService | undefined => ctx.services.get('terrain') as TerrainService | undefined;

export function register(ctx: AppContext): void {
  const { game } = ctx;
  /** Solids already handed to each zone's collision grid. */
  const pushed = new Map<ZoneId, Set<WorldSolid>>();
  /** Number of ZoneWorld.surfaces the door markers of each zone were last seated on. */
  const doorSurfaces = new Map<ZoneId, number>();
  /** Ids put into ZoneWorld.replacedBuildings on behalf of the exterior scene's landmark models (not by a feature). */
  const sceneOwned = new Map<ZoneId, Set<string>>();

  const sync = (zone: ZoneId = game.state.zone): void => {
    const world = ctx.worlds.get(zone), scene = game.exterior(zone);
    if (!world || !scene) return;
    // buildings a landmark model of the exterior layer already stands in for are "replaced" for everybody
    // (rooftop anchors of POIs etc.). The scene itself must not be told so: it draws their plain extrusion in the
    // model's place while the model is not loaded (distance streaming), which "replaced by a feature" would forbid.
    let own = sceneOwned.get(zone);
    if (!own) sceneOwned.set(zone, own = new Set());
    const modelled = scene.modelBuildings();
    for (const id of modelled) if (!world.replacedBuildings.has(id)) { world.replacedBuildings.add(id); own.add(id); }
    // (after "Landmark models" was switched off, an id of ours stays replaced only where a procedural model of the
    // landmarks feature is drawn in its place now; every other building gets its extrusion back)
    let drawn: Set<string> | null = null;
    const procedural = (id: string): boolean => {
      if (!drawn) {
        const svc = ctx.services.get('landmarkModels') as { models?(z: ZoneId): ReadonlyArray<{ model: { replaces: string[] } }> } | undefined;
        drawn = new Set((svc?.models?.(zone) ?? []).flatMap((m) => m.model.replaces));
      }
      return drawn.has(id);
    };
    const featureReplaced: string[] = [];
    for (const id of world.replacedBuildings) if (!own.has(id) || (!modelled.has(id) && procedural(id))) featureReplaced.push(id);
    scene.setReplacedBuildings(featureReplaced);
    let done = pushed.get(zone);
    if (!done) pushed.set(zone, done = new Set());
    for (const s of world.solids) {
      if (done.has(s)) continue;
      done.add(s);
      scene.collider.add(s.ring, s.holes, s.bottom, s.top, -2000 - done.size);
    }
    // door markers stand where the player stands: re-seat them when features added walkable surfaces (stairs, landings)
    if (scene.groundProvider && doorSurfaces.get(zone) !== world.surfaces.length) {
      doorSurfaces.set(zone, world.surfaces.length);
      scene.regroundDoors();
    }
  };

  ctx.onZone((world: ZoneWorld) => {
    const scene = game.exterior(world.zone.id);
    if (!scene) return;
    world.heightfield = scene.terrain.flat ? null : scene.terrain;
    world.terrainAt = (x, z) => scene.terrainAt(x, z);
    world.buildingBaseY = (b) => scene.buildingBaseY(b);
    // outdoor stair flights of the exterior layer replace the terrain under them (lower or higher)
    world.cutAt = (x, z) => scene.cutAt(x, z);
    // surfaces the scene owns itself: landmark stairs / landings of the exterior layer, the Rose Bowl stands
    const own = (x: number, z: number, fromY?: number): number | undefined => scene.surfaceAt(x, z, fromY);
    world.surfaces.push(own);
    // from here on the player (and everything else asking the scene) walks on ZoneWorld.groundAt
    scene.groundProvider = (x, z, fromY) => world.groundAt(x, z, fromY ?? 'floor');
    sync(world.zone.id);
  });

  let acc = 0;
  game.addSystem((dt) => { acc += dt; if (acc >= 1) { acc = 0; sync(); } });

  ctx.services.set('terrain', {
    raycast(ox, oy, oz, dx, dy, dz, maxDist, out) {
      const t = ctx.world().heightfield;
      return t ? raycastSampler(t, ox, oy, oz, dx, dy, dz, maxDist, out) : null;
    },
    sync,
  } satisfies TerrainService);

  // ---- window.__game test helpers
  Object.assign(ctx.testApi, {
    /** Ground tiles written so far per tiled raster, with when each went in (world/groundTiles.ts), and the download queue's counts. */
    groundTiles: () => ({ rasters: groundTileProgress(), downloads: { ...downloadStats } }),
    /** Walkable height at (x, z) in the current (or given) zone, as the player controller sees it. */
    groundAt: (x: number, z: number, zone?: ZoneId) => ctx.world(zone).groundAt(x, z, 'top'),
    /** Bare terrain height at (x, z). */
    terrainAt: (x: number, z: number, zone?: ZoneId) => ctx.world(zone).terrainAt(x, z),
    /** Terrain summary of a zone: where the heights come from, grid, ground image, counts of surfaces / solids. */
    terrainInfo: (zone?: ZoneId) => {
      const w = ctx.world(zone), scene = game.exterior(w.zone.id), t = scene?.terrain;
      return {
        zone: w.zone.id, flat: !w.heightfield, source: game.terrainSource(w.zone.id),
        grid: t && !t.flat ? { nx: t.nx, nz: t.nz, cell: t.cell, x0: t.x0, z0: t.z0, x1: t.x1, z1: t.z1 } : null,
        groundImage: t?.ground?.file ?? null,
        surfaces: w.surfaces.length, solids: w.solids.length, replacedBuildings: [...w.replacedBuildings],
      };
    },
    /**
     * Building landmark models of the exterior scene (distance streamed): [{ buildingId, url, structural,
     * state: 'loaded' | 'loading' | 'unloaded' | 'failed' | 'off', dist, extrusion, triangles, textureBytes }].
     */
    buildingLandmarkInfo: (zone?: ZoneId) => game.exterior(zone ?? game.state.zone)?.landmarkStreamInfo() ?? [],
    /** Walk-in landmarks: [{ buildingId, open (false = footprint prism restored), walkable, cells, trapped, rampCellsWalked, seals }] (world/structuralAccess.ts). */
    structuralAccess: (zone?: ZoneId) => game.exterior(zone ?? game.state.zone)?.structuralAccess ?? [],
    /** Model swaps of the exterior scene since it was built: { loads, unloads, discarded }. */
    landmarkStreamStats: (zone?: ZoneId) => ({ ...(game.exterior(zone ?? game.state.zone)?.streamStats ?? { loads: 0, unloads: 0, discarded: 0 }) }),
    /** Ground a building stands on (its floor, door sills and model origin). */
    buildingSeat: (buildingId: string, zone?: ZoneId) => {
      const w = ctx.world(zone), b = w.zone.buildings.find((x) => x.id === buildingId);
      return b ? { baseY: w.buildingBaseY(b), groundAtCentroid: w.terrainAt(b.centroid[0], b.centroid[1]) } : null;
    },
    /**
     * Every entrance door of the current zone with its sill height and where a player would stand:
     * [{ buildingId, entranceIndex, x, z, y, standX, standZ, standY, enterable }]. For exhaustive sweeps.
     */
    doorList: () => (game.exterior()?.doors ?? []).map((d) => {
      const sx = d.frame.x + d.frame.nx * 1.2, sz = d.frame.z + d.frame.nz * 1.2;
      return { buildingId: d.building.id, entranceIndex: d.entranceIndex, x: d.frame.x, z: d.frame.z, y: d.y, standX: sx, standZ: sz, standY: ctx.world().groundAt(sx, sz, 'top'), enterable: d.enterable };
    }),
    /**
     * Where somebody walking up to each door stands (world/doorSill.ts doorApproach) against where leaving by that
     * door puts the player (interior/doorKeys.ts exitSpot, highest surface there): one row per door of the enterable
     * buildings (default: only those a landmark model draws) — { buildingId, name, entranceIndex, approach: { x, z,
     * y, connected, dist }, exit: { x, z, top, inSolid }, differs (|top - approach.y| > 0.6 m) }.
     */
    doorApproachReport: (modelledOnly = true) => {
      const w = ctx.world(), scene = game.exterior(w.zone.id);
      if (!scene) return [];
      const probe = (x: number, z: number, fromY?: number): number => w.groundAt(x, z, fromY ?? 'floor');
      const modelled = scene.modelBuildings();
      return scene.doors.filter((d) => d.enterable && (!modelledOnly || modelled.has(d.building.id))).map((d) => {
        const approach = doorApproach(d.building, d.entranceIndex, probe, scene.collider);
        const e = exitSpot(d.building, d.entranceIndex, scene.collider, (x, z) => w.groundAt(x, z, 'top')), top = w.groundAt(e.x, e.z, 'top');
        return {
          buildingId: d.building.id, name: d.building.name ?? null, entranceIndex: d.entranceIndex, approach,
          exit: { x: e.x, z: e.z, top, inSolid: scene.collider.resolveCircle({ x: e.x, z: e.z }, PLAYER_RADIUS, top) },
          differs: Math.abs(top - approach.y) > 0.6,
        };
      });
    },
    /** Can a player on the ground walk in a straight line from a to b? (climb rule only, no building collision) */
    canWalk: (ax: number, az: number, bx: number, bz: number) => {
      const w = ctx.world(), probe = (x: number, z: number, y?: number): number => w.groundAt(x, z, y ?? 'floor');
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.3));
      let px = ax, pz = az, y = probe(ax, az, Infinity);
      for (let i = 1; i <= n; i++) {
        const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
        if (!canClimb(probe, px, pz, x, z, y)) return false;
        px = x; pz = z; y = probe(x, z, y);
      }
      return true;
    },
  });
}
