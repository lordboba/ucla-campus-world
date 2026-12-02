// world/doorSill.ts: the surface somebody walking up to a door stands on — synthetic cases, then the real campus
// (lidar terrain + landmark manifests + the scene's collider; the outdoor stair flights and POI surfaces are not
// in this node world: window.__game.doorApproachReport() gives the same report in the running game).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Building, Zone } from '../../../shared/types.ts';
import { installImportanceFromWorld } from '../../scripts/importance-node.ts';
import { isEnterable } from '../../src/data/campus.ts';
import { exitSpot } from '../../src/interior/doorKeys.ts';
import { PLAYER_RADIUS } from '../../src/player/playerConst.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { doorApproach, doorApproachY } from '../../src/world/doorSill.ts';
import { loadZoneLandmarks, landmarksFor } from '../../src/world/landmarks.ts';
import { addTerrainBuildingSolids } from '../../src/world/solids.ts';
import { applyStructuralAccess } from '../../src/world/structuralAccess.ts';
import { Terrain, type TerrainMeta } from '../../src/world/terrain.ts';
import { SLOW } from '../slow.ts';

// LANDMARKS is complete only after this (the generated models and the roof collision are lazily loaded chunks)
await loadZoneLandmarks('ucla');

describe('doorApproach (synthetic)', () => {
  // a 10 x 10 m block, its door in the middle of the east wall (x = 5), looking east: stand-off point (6.2, 0)
  const b = { footprint: [[-5, -5], [5, -5], [5, 5], [-5, 5]] as [number, number][], entrances: [[5, 0]] as [number, number][] };
  const grid = new CollisionGrid();
  grid.add(b.footprint, undefined, -60, 20, 0);

  it('level ground: the stand-off point itself', () => {
    const a = doorApproach(b, 0, () => 0, grid);
    expect(a).toMatchObject({ connected: true, y: 0 });
    expect(a.dist).toBeLessThan(1e-6);
    expect(Math.hypot(a.x - 6.2, a.z)).toBeLessThan(1e-6);
  });

  it('a flight too steep to climb crosses the doorstep: the ground beside it, not the flight', () => {
    // 1.5 m wide strip along x in front of the door, rising 2.4 m per metre from x = 5.5 (Boelter Hall door 0)
    const probe = (x: number, z: number): number => (Math.abs(z) < 0.75 && x > 5.5 ? Math.min(10, (x - 5.5) * 2.4) : x > 9 ? 10 : 0);
    expect(probe(6.2, 0)).toBeGreaterThan(1.5);
    const a = doorApproach(b, 0, probe, grid);
    expect(a.connected).toBe(true);
    // (the first decimetres of the flight's foot can be stepped on and off: still the ground, within a step)
    expect(a.y).toBeLessThan(0.6);
    expect(a.dist).toBeGreaterThan(0.4);
    expect(a.dist).toBeLessThan(1.6);
    expect(grid.resolveCircle({ x: a.x, z: a.z }, PLAYER_RADIUS, a.y)).toBe(false);
  });

  it('a porch reached by steps: the porch', () => {
    // landing at +2 m within 3 m of the east wall, steps (0.4 m per metre) down to the ground further east
    const probe = (x: number): number => (x < 8 ? 2 : Math.max(0, 2 - (x - 8) * 0.4));
    expect(doorApproachY(b, 0, probe, grid)).toBe(2);
  });

  it('nothing connected within reach (a door on a ledge 5 m up): the highest surface at the stand-off point, flagged', () => {
    const probe = (x: number, z: number): number => (x < 12 && Math.abs(z) < 4 ? 5 : 0);
    expect(doorApproach(b, 0, probe, grid)).toMatchObject({ connected: false, y: 5 });
  });
});

describe('doorApproach on the campus (lidar terrain + landmark manifests)', () => {
  installImportanceFromWorld();
  const WORLD = new URL('../../public/world/', import.meta.url);
  const text = (name: string): string => new TextDecoder().decode(readFileSync(new URL(name, WORLD) as unknown as string));
  const zone = JSON.parse(text('ucla.json')) as Zone;
  const meta = JSON.parse(text('ucla.terrain.json')) as TerrainMeta;
  const bytes = readFileSync(new URL(meta.file, WORLD) as unknown as string);
  const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const heights = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) heights[k] = raw[k] * meta.scale;
  const terrain = new Terrain(meta, heights);
  const lms = landmarksFor('ucla', zone.buildings.map((b) => b.id));
  const grid = new CollisionGrid(16);
  // the scene's collider (exteriorScene.ts): models with their own collision (blocks traced from the drawn model,
  // tools/blender/procgen/collision.py) stand in for the footprint prism
  addTerrainBuildingSolids(grid, zone, terrain, new Set(lms.filter((l) => l.structural || l.ownCollision).map((l) => l.buildingId)));
  const base = new Map<string, number>();
  for (const lm of lms) {
    const b = zone.buildings.find((x) => x.id === lm.buildingId)!, g = terrain.baseOf(b.id, b.centroid);
    base.set(lm.buildingId, g);
    for (const [x0, x1, z0, z1, top] of lm.solids) grid.add([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], undefined, g - 60, g + top, 0);
    for (const w of lm.walls ?? []) grid.add(w.ring, w.holes, g + (w.bottom ?? -60), g + w.top, 0);
  }
  applyStructuralAccess(grid, zone, terrain, lms);
  // the scene's rule (exteriorScene.ts surfaceAt / groundAt): the first landmark over the point, when above the terrain
  const probe = (x: number, z: number): number => {
    const t = terrain.heightAt(x, z);
    for (const lm of lms) { const s = lm.groundAt(x, z); if (s !== null) return Math.max(t, s + base.get(lm.buildingId)!); }
    return t;
  };
  const named = (name: string): Building => zone.buildings.find((b) => b.name === name)!;

  it('Boelter Hall door 0 (at the foot of the bank east of it): the strip at the wall, ~2.5 m, not the bank', () => {
    const a = doorApproach(named('Boelter Hall'), 0, probe, grid);
    expect(a.connected).toBe(true);
    expect(a.y).toBeGreaterThan(1.9);
    expect(a.y).toBeLessThan(3.0);
  });

  it('doors on a model\'s porch keep the height that works today (Kerckhoff north porch 10.28, Royce, Powell)', () => {
    expect(doorApproachY(named('Kerckhoff Hall'), 0, probe, grid)).toBeCloseTo(10.28, 1);
    const royce = named('Royce Hall'), powell = named('Powell Library');
    for (const [b, i] of [[royce, 0], [powell, 0], [powell, 1]] as [Building, number][]) {
      const a = doorApproach(b, i, probe, grid), f = { x: a.x, z: a.z };
      expect(a.connected, `${b.name} #${i}`).toBe(true);
      expect(a.dist, `${b.name} #${i}: the stand-off point itself`).toBeLessThan(1e-6);
      expect(a.y, `${b.name} #${i}`).toBeCloseTo(probe(f.x, f.z), 5);
    }
    // (Royce's porch door is appended at run time, shared/extraEntrances.ts: 18.09 in the game)
    expect(doorApproachY(royce, 0, probe, grid)).toBeGreaterThan(17.4);
    expect(doorApproachY(royce, 0, probe, grid)).toBeLessThan(18.5);
  });

  it.runIf(SLOW)('report: doors of modelled enterable buildings whose exit spot is not at the approach height', () => {
    const rows: string[] = [];
    let doors = 0, inSolid = 0, unconnected = 0;
    const buildings = new Set<string>(), failing = new Set<string>();
    for (const lm of lms) {
      const b = zone.buildings.find((x) => x.id === lm.buildingId)!;
      if (!isEnterable(b) || !b.entrances.length) continue;
      buildings.add(b.id);
      b.entrances.forEach((_, i) => {
        const a = doorApproach(b, i, probe, grid), s = exitSpot(b, i, grid, probe), top = probe(s.x, s.z);
        doors++;
        if (!a.connected) unconnected++;
        if (grid.resolveCircle({ x: s.x, z: s.z }, PLAYER_RADIUS, top) || grid.resolveCircle({ x: a.x, z: a.z }, PLAYER_RADIUS, a.y)) inSolid++;
        if (Math.abs(top - a.y) > 0.6) { failing.add(b.id); rows.push(`${b.name} #${i}: approach ${a.y.toFixed(2)} at (${a.x.toFixed(1)}, ${a.z.toFixed(1)}), exit spot top ${top.toFixed(2)} at (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`); }
      });
    }
    console.log(`[door sill] ${doors} doors of ${buildings.size} enterable buildings with a landmark model: exit spot more than 0.6 m off the approach height at ${rows.length} doors of ${failing.size} buildings; ${unconnected} without connected ground in reach; ${inSolid} in a solid\n  ${rows.join('\n  ')}`);
    expect(doors).toBeGreaterThan(30); // only buildings with a fleshed-out interior have doors
    expect(inSolid).toBe(0);
    // steep ground between the 1.2 m and the 1.8 m points (the highest-surface exit rule): no more than today.
    // 9 on the hand-built models; +11 since the generated lidar models (2026-12): Ackerman 4, Life Sciences 2, Aloe
    // Court, Olympic Hall, Parking 5, Sproul Hall, Sproul Landing - the same doors on the same ground as when those
    // buildings were plain extrusions, which this report did not cover
    expect(rows.length).toBeLessThanOrEqual(20);
  }, 120_000);
});
