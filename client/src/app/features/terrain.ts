// terrain feature — fills the per-zone ZoneWorld from the terrain the exterior scene was built on.
// Loading (world/loader.ts loadZoneTerrain), the LOD ground mesh, draped roads/paths/areas, building
// seats, collision heights and doors at grade are base-world code (world/exteriorScene.ts, because the
// first zone is built before any feature registers). This file publishes those results to the other
// features through ctx.worlds and turns ZoneWorld.groundAt into THE walkable-height query of the
// exterior scene, so surfaces that later features add (landmark steps, POI bridges) are walked on.
import type { ZoneId } from '../../../../shared/types.ts';
import { raycastTerrain, type TerrainHit } from '../../terrain/load.ts';
import { canClimb } from '../../player/controller.ts';
import type { AppContext, ZoneWorld } from '../context.ts';

export interface TerrainService {
  /** First hit of a ray with the bare terrain of the current zone (grapple, placement); null on a miss. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, out?: TerrainHit): TerrainHit | null;
}
export const terrainService = (ctx: AppContext): TerrainService | undefined => ctx.services.get('terrain') as TerrainService | undefined;

export function register(ctx: AppContext): void {
  const { game } = ctx;

  ctx.onZone((world: ZoneWorld) => {
    const scene = game.exterior(world.zone.id);
    if (!scene) return;
    world.heightfield = scene.terrain.flat ? null : scene.terrain.heightfield;
    world.terrainAt = (x, z) => scene.terrainAt(x, z);
    world.buildingBaseY = (b) => scene.buildingBaseY(b);
    // surface the scene owns itself (the Rose Bowl stands on their levelled pad)
    if (scene.baseSurface && !world.surfaces.includes(scene.baseSurface)) world.surfaces.push(scene.baseSurface);
    // from here on the player (and everything else asking the scene) walks on ZoneWorld.groundAt
    scene.groundProvider = (x, z, fromY) => world.groundAt(x, z, fromY);
  });

  ctx.services.set('terrain', {
    raycast(ox, oy, oz, dx, dy, dz, maxDist, out) {
      const hf = ctx.world().heightfield;
      return hf ? raycastTerrain(hf, ox, oy, oz, dx, dy, dz, maxDist, out) : null;
    },
  } satisfies TerrainService);

  // ---- window.__game test helpers
  Object.assign(ctx.testApi, {
    /** Walkable height at (x, z) in the current (or given) zone, as the player controller sees it. */
    groundAt: (x: number, z: number, zone?: ZoneId) => ctx.world(zone).groundAt(x, z, Infinity),
    /** Bare terrain height at (x, z). */
    terrainAt: (x: number, z: number, zone?: ZoneId) => ctx.world(zone).terrainAt(x, z),
    /** Terrain summary of a zone: real or flat, grid, height range, LOD tile statistics. */
    terrainInfo: (zone?: ZoneId) => {
      const w = ctx.world(zone), scene = game.exterior(w.zone.id);
      const hf = scene?.terrain.heightfield;
      return {
        zone: w.zone.id, flat: !w.heightfield, reason: scene?.terrain.reason ?? null,
        grid: hf ? { cols: hf.cols, rows: hf.rows, cellSize: hf.cellSize, minY: hf.meta.minY, maxY: hf.meta.maxY } : null,
        mesh: scene?.ground.terrain.stats() ?? null, decalTriangles: scene?.ground.decalTriangles ?? 0,
        surfaces: w.surfaces.length, solids: w.solids.length,
      };
    },
    /** Seat of a building: ground-floor height, exposed plinth, ground range under the footprint. */
    buildingSeat: (buildingId: string, zone?: ZoneId) => {
      const w = ctx.world(zone), b = w.zone.buildings.find((x) => x.id === buildingId);
      return b ? game.exterior(w.zone.id)?.seatOf(b) ?? null : null;
    },
    /**
     * Every entrance door of the current zone with its sill height and where a player would stand:
     * [{ buildingId, entranceIndex, x, z, y, standX, standZ, standY, enterable }]. For exhaustive sweeps.
     */
    doorList: () => (game.exterior()?.doors ?? []).map((d) => {
      const sx = d.frame.x + d.frame.nx * 1.2, sz = d.frame.z + d.frame.nz * 1.2;
      return { buildingId: d.building.id, entranceIndex: d.entranceIndex, x: d.frame.x, z: d.frame.z, y: d.y, standX: sx, standZ: sz, standY: ctx.world().groundAt(sx, sz, Infinity), enterable: d.enterable };
    }),
    /** Can a player on the ground walk in a straight line from a to b? (climb rule only, no building collision) */
    canWalk: (ax: number, az: number, bx: number, bz: number) => {
      const w = ctx.world(), probe = (x: number, z: number, y?: number): number => w.groundAt(x, z, y);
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
