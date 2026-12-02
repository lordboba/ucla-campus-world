// Terrain walkability check over real zone data (no three.js): can a player WALK from the zone spawn to a
// spot from which each enterable building's door can be used, on the terrain the GAME uses (world/terrain.ts
// Terrain: the lidar terrain file for UCLA, our USGS heightfield converted by world/zoneTerrain.ts for the
// other zones), with the game's own rules — collision prisms on Terrain.baseOf (world/solids.ts) and the controller's climb rule
// (player/controller.ts canClimb: ground rising more than MAX_CLIMB per CLIMB_RUN is refused, going down
// is always allowed)? Used by tests/world/terrain-entrances.test.ts.
//
// Method: directed flood fill from the spawn over a 1 m grid (4-neighbours; an edge is walkable when both
// ends are free of solids at their ground height and canClimb accepts every 0.25 m step of it). A door is
// reachable when a flooded cell lies within the entrance interaction radius of its interaction point
// (interactions are 2D, like the game's InteractionSystem). The grid is conservative for gaps narrower
// than ~1.8 m, so doors it misses get a second, local 0.25 m reverse flood (fineReach) before they are
// reported.
import type { Building, Zone } from '../../shared/types.ts';
import { canClimb, type GroundProbe } from '../src/player/controller.ts';
import { PLAYER_RADIUS } from '../src/player/playerConst.ts';
import type { Terrain } from '../src/world/terrain.ts';
import { CollisionGrid } from '../src/world/collision.ts';
import { entranceFrame } from '../src/world/entrances.ts';
import { ENTRANCE_REACH, ENTRANCE_STANDOFF, EXIT_STANDOFF } from '../src/world/entranceRules.ts';
import { addTerrainBuildingSolids } from '../src/world/solids.ts';

export interface TerrainReachOptions {
  isEnterable: (b: Building) => boolean;
  /** Extra collision solids with absolute heights (stadium walls ...). */
  solids?: Array<{ ring: [number, number][]; bottom: number; top: number }>;
  /** Walkable surface on top of the terrain (stadium stands ...); undefined = not over it. */
  surface?: (x: number, z: number, fromY?: number) => number | undefined;
  /** Grid step in metres (default 1). */
  step?: number;
  /**
   * A finished world to walk instead of the one built here from `zone` + `terrain` (scripts/world-sweep.ts: the
   * scene's collider with every feature's solids, and the layered ground query). `solids` / `surface` are then unused.
   */
  world?: { grid: CollisionGrid; probe: GroundProbe };
}

export interface DoorReport { buildingId: string; name?: string; entranceIndex: number; x: number; z: number; sillY: number; floorY: number; reachable: boolean; exitFree: boolean; }

export interface TerrainReachReport {
  zone: string;
  spawn: { x: number; z: number; y: number; free: boolean };
  /** Share of the grid cells inside the zone bounds that are walkable from the spawn. */
  floodedCells: number; freeCells: number;
  doors: DoorReport[];
  /** Enterable buildings (with at least one entrance) none of whose doors is reachable on foot. */
  unreachableBuildings: string[];
  /** Doors whose exit spot (where the player is put when leaving) is inside a solid or not flooded. */
  badExits: string[];
  enterable: number;
  /** Door sills more than this far below their building's ground floor (doors on the plinth, on slopes). */
  sillBelowFloor: { over1m: number; over3m: number; max: number };
  /** Can a player walking from the spawn get within `radius` of (x, z)? (the 1 m flood, then the local 0.25 m reverse flood) */
  reach(x: number, z: number, radius: number): boolean;
  /** The 1 m flood only: a reached cell within `radius`. */
  reachCoarse(x: number, z: number, radius: number): boolean;
  /** The reached cell nearest (x, z) within `radius`: [x, z, y], or null. */
  nearestReached(x: number, z: number, radius: number): [number, number, number] | null;
}

export function terrainReach(zone: Zone, terrain: Terrain, opts: TerrainReachOptions): TerrainReachReport {
  const G = opts.step ?? 1;
  const grid = opts.world?.grid ?? new CollisionGrid(16);
  if (!opts.world) {
    addTerrainBuildingSolids(grid, zone, terrain);
    (opts.solids ?? []).forEach((s, i) => grid.add(s.ring, undefined, s.bottom, s.top, -1000 - i));
  }
  const probe: GroundProbe = opts.world?.probe ?? ((x, z, fromY) => {
    const t = terrain.heightAt(x, z), s = opts.surface?.(x, z, fromY);
    return s !== undefined && s > t ? s : t;
  });

  const b = zone.bounds;
  // grid origin snapped to 0.25 m so the fine local grid (fineReach) shares nodes with it
  // the scene's bounds: 40 m beyond the mapped rectangle, never off the terrain grid (world/exteriorScene.ts)
  const tx0 = terrain.flat ? -Infinity : terrain.x0 + 1, tx1 = terrain.flat ? Infinity : terrain.x1 - 1;
  const tz0 = terrain.flat ? -Infinity : terrain.z0 + 1, tz1 = terrain.flat ? Infinity : terrain.z1 - 1;
  const minX = Math.ceil(Math.max(b.minX - 40, tx0) * 4) / 4, maxX = Math.min(b.maxX + 40, tx1);
  const minZ = Math.ceil(Math.max(b.minZ - 40, tz0) * 4) / 4, maxZ = Math.min(b.maxZ + 40, tz1);
  const cols = Math.floor((maxX - minX) / G) + 1, rows = Math.floor((maxZ - minZ) / G) + 1;
  // per cell: 0 unknown, 1 free (not yet reached), 2 blocked, 3 reached
  const state = new Uint8Array(cols * rows);
  const height = new Float32Array(cols * rows);
  const tmp = { x: 0, z: 0 };
  const cx = (c: number): number => minX + c * G, cz = (r: number): number => minZ + r * G;
  const classify = (i: number, c: number, r: number, fromY: number): boolean => {
    if (state[i] === 0) {
      const y = probe(cx(c), cz(r), fromY);
      height[i] = y;
      tmp.x = cx(c); tmp.z = cz(r);
      state[i] = grid.resolveCircle(tmp, PLAYER_RADIUS, y) ? 2 : 1;
    }
    return state[i] !== 2;
  };
  const edgeOk = (ax: number, az: number, bx: number, bz: number, y: number): boolean => {
    const n = Math.max(1, Math.round(G / 0.25));
    let px = ax, pz = az, feet = y;
    for (let k = 1; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
      if (!canClimb(probe, px, pz, x, z, feet)) return false;
      px = x; pz = z; feet = probe(x, z, feet); // dropping off a ledge lands on the lower ground
    }
    return true;
  };

  // ---- seed: the spawn, pushed out of solids like PlayerController.teleport does
  const sp = { x: zone.spawn[0], z: zone.spawn[1] };
  let sy = probe(sp.x, sp.z, Infinity);
  const spawnFree = !grid.resolveCircle(sp, PLAYER_RADIUS, sy);
  sy = probe(sp.x, sp.z, Infinity);
  const queue = new Int32Array(cols * rows);
  let head = 0, tail = 0;
  const sc = Math.min(cols - 1, Math.max(0, Math.round((sp.x - minX) / G))), sr = Math.min(rows - 1, Math.max(0, Math.round((sp.z - minZ) / G)));
  // the spawn itself may sit between cells: seed every free cell around it
  for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
    const c = sc + dc, r = sr + dr;
    if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
    const i = r * cols + c;
    if (classify(i, c, r, sy) && state[i] === 1 && edgeOk(sp.x, sp.z, cx(c), cz(r), sy)) { state[i] = 3; queue[tail++] = i; }
  }
  const DC = [1, -1, 0, 0], DR = [0, 0, 1, -1];
  while (head < tail) {
    const i = queue[head++], c = i % cols, r = (i - c) / cols, y = height[i];
    for (let k = 0; k < 4; k++) {
      const nc = c + DC[k], nr = r + DR[k];
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const j = nr * cols + nc;
      if (state[j] === 3 || state[j] === 2) continue;
      if (!classify(j, nc, nr, y) || !edgeOk(cx(c), cz(r), cx(nc), cz(nr), y)) continue;
      state[j] = 3; queue[tail++] = j;
    }
  }
  let freeCells = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const i = r * cols + c; if (state[i] === 0) classify(i, c, r, Infinity); if (state[i] !== 2) freeCells++; }

  const reachedNear = (x: number, z: number, radius: number): boolean => {
    const c0 = Math.max(0, Math.floor((x - radius - minX) / G)), c1 = Math.min(cols - 1, Math.ceil((x + radius - minX) / G));
    const r0 = Math.max(0, Math.floor((z - radius - minZ) / G)), r1 = Math.min(rows - 1, Math.ceil((z + radius - minZ) / G));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      if (state[r * cols + c] === 3 && Math.hypot(cx(c) - x, cz(r) - z) <= radius) return true;
    }
    return false;
  };

  /**
   * Second opinion for a spot the 1 m grid did not reach: a REVERSE flood on a 0.25 m grid inside a box around
   * it (who can walk to here?), which finds the narrow gaps the coarse grid cannot represent. True when it meets
   * a coarse cell reached from the spawn.
   */
  const fineReach = (x: number, z: number, radius: number): boolean => {
    const F = 0.25, R = 45, n = Math.round((2 * R) / F) + 1, ox = Math.round(x / F) * F - R, oz = Math.round(z / F) * F - R;
    const seen = new Uint8Array(n * n), q = new Int32Array(n * n);
    const fy = new Float32Array(n * n);
    let h = 0, t = 0;
    const free = (i: number, c: number, r: number): boolean => {
      const px = ox + c * F, pz = oz + r * F, y = probe(px, pz, Infinity);
      fy[i] = y; tmp.x = px; tmp.z = pz;
      return px > minX && px < maxX && pz > minZ && pz < maxZ && !grid.resolveCircle(tmp, PLAYER_RADIUS, y);
    };
    const k0 = Math.ceil(radius / F);
    const mc = Math.round((x - ox) / F), mr = Math.round((z - oz) / F);
    for (let dr = -k0; dr <= k0; dr++) for (let dc = -k0; dc <= k0; dc++) {
      const c = mc + dc, r = mr + dr, i = r * n + c;
      if (Math.hypot(dc, dr) * F > radius || seen[i]) continue;
      if (free(i, c, r)) { seen[i] = 1; q[t++] = i; } else seen[i] = 2;
    }
    while (h < t) {
      const i = q[h++], c = i % n, r = (i - c) / n, px = ox + c * F, pz = oz + r * F;
      // met the coarse flood?
      const gc = (px - minX) / G, gr = (pz - minZ) / G;
      if (Math.abs(gc - Math.round(gc)) < 1e-6 && Math.abs(gr - Math.round(gr)) < 1e-6 && state[Math.round(gr) * cols + Math.round(gc)] === 3) return true;
      for (let k = 0; k < 4; k++) {
        const nc = c + DC[k], nr = r + DR[k];
        if (nc < 0 || nr < 0 || nc >= n || nr >= n) continue;
        const j = nr * n + nc;
        if (seen[j]) continue;
        if (!free(j, nc, nr)) { seen[j] = 2; continue; }
        // reverse edge: somebody standing on j must be able to step onto i
        if (!canClimb(probe, ox + nc * F, oz + nr * F, px, pz, fy[j])) continue;
        seen[j] = 1; q[t++] = j;
      }
    }
    return false;
  };

  // ---- doors
  const doors: DoorReport[] = [];
  const unreachableBuildings: string[] = [], badExits: string[] = [];
  let enterable = 0, over1 = 0, over3 = 0, maxDrop = 0;
  for (const bld of zone.buildings) {
    if (!opts.isEnterable(bld) || bld.footprint.length < 3 || !bld.entrances.length) continue;
    enterable++;
    let any = false;
    bld.entrances.forEach((e, entranceIndex) => {
      const f = entranceFrame(bld, e);
      const ix = f.x + f.nx * ENTRANCE_STANDOFF, iz = f.z + f.nz * ENTRANCE_STANDOFF;
      const sillY = probe(f.x + f.nx * 0.6, f.z + f.nz * 0.6, Infinity), floorY = terrain.baseOf(bld.id, bld.centroid);
      const reachable = reachedNear(ix, iz, ENTRANCE_REACH - 0.05) || fineReach(ix, iz, ENTRANCE_REACH - 0.05);
      // exit: the spot interior/doorKeys.ts exitSpot picks (first free of the stand-offs), then it must be flooded ground
      let exitFree = false;
      for (const d of [EXIT_STANDOFF, 1.2, 2.6, 3.6, 5]) {
        const p = { x: f.x + f.nx * d, z: f.z + f.nz * d };
        if (grid.resolveCircle({ ...p }, PLAYER_RADIUS, probe(p.x, p.z, Infinity))) continue;
        exitFree = reachedNear(p.x, p.z, G * 1.5) || fineReach(p.x, p.z, 0.3);
        break;
      }
      if (reachable) any = true;
      if (!exitFree) badExits.push(`${bld.id}:${entranceIndex}`);
      const drop = floorY - sillY;
      if (drop > 1) over1++;
      if (drop > 3) over3++;
      if (drop > maxDrop) maxDrop = drop;
      doors.push({ buildingId: bld.id, name: bld.name, entranceIndex, x: f.x, z: f.z, sillY, floorY, reachable, exitFree });
    });
    if (!any) unreachableBuildings.push(bld.id);
  }
  return {
    zone: zone.id, spawn: { x: sp.x, z: sp.z, y: sy, free: spawnFree }, floodedCells: tail, freeCells, doors,
    unreachableBuildings, badExits, enterable, sillBelowFloor: { over1m: over1, over3m: over3, max: maxDrop },
    reach: (x, z, radius) => reachedNear(x, z, radius) || fineReach(x, z, radius),
    reachCoarse: reachedNear,
    nearestReached: (x, z, radius) => {
      let best: [number, number, number] | null = null, bd = radius;
      const c0 = Math.max(0, Math.floor((x - radius - minX) / G)), c1 = Math.min(cols - 1, Math.ceil((x + radius - minX) / G));
      const r0 = Math.max(0, Math.floor((z - radius - minZ) / G)), r1 = Math.min(rows - 1, Math.ceil((z + radius - minZ) / G));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        if (state[r * cols + c] !== 3) continue;
        const d = Math.hypot(cx(c) - x, cz(r) - z);
        if (d <= bd) { bd = d; best = [cx(c), cz(r), height[r * cols + c]]; }
      }
      return best;
    },
  };
}
