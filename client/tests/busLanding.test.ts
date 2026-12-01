import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { XZ, Zone } from '../../shared/types.ts';
import { pointInRing } from '../src/core/math.ts';
import { LANDING_CANDIDATES, arrivalCameraYaw, awayFromRoadYaw, chooseLanding, freeSpotTest, stopFrameToWorld, clearFacing } from '../src/bus/landing.ts';
import { buildBusPath } from '../src/bus/path.ts';
import { CollisionGrid } from '../src/world/collision.ts';

const load = (name: string): Zone => JSON.parse(readFileSync(fileURLToPath(new URL(`../public/world/${name}.json`, import.meta.url)), 'utf8')) as Zone;
const box = (x0: number, z0: number, x1: number, z1: number): XZ[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const flat = (): number => 0;
/** facing vector of a yaw (0 = north = -z, + towards west) */
const facing = (yaw: number): XZ => [-Math.sin(yaw), -Math.cos(yaw)];

describe('bus landing spot', () => {
  it('steps off beside the shelter (no-pole side), away from the kerb, looking away from the road', () => {
    const toRoad: XZ = [0, -1]; // road to the north
    const l = chooseLanding([10, 20], toRoad, () => true);
    expect(l.free).toBe(true);
    // pole side (+lateral) is world (nz, -nx) = (-1, 0): west; the rider lands 3 m east, 0.3 m south
    expect(l.x).toBeCloseTo(13, 6);
    expect(l.z).toBeCloseTo(20.3, 6);
    const f = facing(l.yaw);
    expect(f[0]).toBeCloseTo(0, 6);
    expect(f[1]).toBeCloseTo(1, 6); // south, away from the road
    expect(awayFromRoadYaw([1, 0])).toBeCloseTo(Math.PI / 2, 6); // road east → face west
  });
  it('arrival camera sits on the far side of the rider from the road (not inside the bus at the kerb)', () => {
    for (const toRoad of [[0, -1], [1, 0], [Math.SQRT1_2, Math.SQRT1_2]] as XZ[]) {
      const f = facing(arrivalCameraYaw(toRoad));
      // the camera is at rider - f * dist: away from the road when f points roadwards
      expect(f[0] * toRoad[0] + f[1] * toRoad[1]).toBeGreaterThan(0.3);
      // and it looks towards the shelter (pole side +lateral = (nz, -nx)), i.e. along the pavement
      expect(f[0] * toRoad[1] - f[1] * toRoad[0]).toBeGreaterThan(0.7);
    }
  });
  it('candidates never lie on the carriageway side', () => {
    for (const [, back] of LANDING_CANDIDATES) expect(back).toBeGreaterThanOrEqual(-1.5);
    const [x, z] = stopFrameToWorld([0, 0], [1, 0], 0, 5);
    expect([x, z]).toEqual([-5, 0]);
  });
  it('skips solid candidates (never inside a collider)', () => {
    const grid = new CollisionGrid(16);
    // a building swallowing the first four candidates around a stop at the origin, road north
    grid.add(box(-8, -1, 8, 2), undefined, -5, 30, 1);
    const free = freeSpotTest(grid, flat);
    const l = chooseLanding([0, 0], [0, -1], free);
    expect(l.free).toBe(true);
    const p = { x: l.x, z: l.z };
    expect(grid.resolveCircle(p, 0.8, 0)).toBe(false);
    expect(pointInRing(l.x, l.z, box(-8, -1, 8, 2))).toBe(false);
  });
  it('on terrain: rejects spots on a step / wall top, reports no free spot when boxed in', () => {
    const cliff = (x: number): number => (x > 2.5 ? 4 : 0);
    const free = freeSpotTest(null, (x) => cliff(x));
    expect(free(3, 0.3)).toBe(false);   // 0.5 m from a 4 m drop
    expect(free(-3, 0.3)).toBe(true);
    const l = chooseLanding([0, 0], [0, -1], free);
    expect(Math.abs(l.x - 2.5)).toBeGreaterThan(0.8);
    expect(freeSpotTest(null, () => NaN)(0, 0)).toBe(false);
    const none = chooseLanding([5, 5], [0, -1], () => false);
    expect(none).toMatchObject({ x: 5, z: 5, free: false });
  });
  it('real data: every stop in every zone gets a free spot, outside all buildings, near the stop, off the road', () => {
    for (const name of ['ucla', 'rosebowl', 'jrs']) {
      const zone = load(name);
      const grid = new CollisionGrid(16);
      zone.buildings.forEach((b, i) => grid.add(b.footprint, b.holes, (b.minHeight ?? 0) - 50, 500, i));
      const free = freeSpotTest(grid, flat);
      for (const stop of zone.busStops) {
        const path = buildBusPath(stop.pos, zone.roads, 10, 10);
        const l = chooseLanding(stop.pos, path.toRoad, free);
        expect(l.free, `${name} ${stop.name}`).toBe(true);
        for (const b of zone.buildings) {
          if (b.minHeight && b.minHeight > 2) continue; // bridges / overhangs: the player walks under them
          expect(pointInRing(l.x, l.z, b.footprint), `${name} ${stop.name} inside ${b.name ?? b.id}`).toBe(false);
        }
        const d: XZ = [l.x - stop.pos[0], l.z - stop.pos[1]];
        expect(Math.hypot(d[0], d[1]), `${name} ${stop.name}`).toBeLessThanOrEqual(16);
        // not towards the road beyond the kerb line the bus uses
        expect(d[0] * path.toRoad[0] + d[1] * path.toRoad[1], `${name} ${stop.name}`).toBeLessThanOrEqual(1.5);
      }
    }
  });
});

describe('bus landing: facing', () => {
  it('faces away from the road unless a wall is right in front, then along the pavement', () => {
    const wallNorth = (_x: number, z: number): boolean => z < -2; // wall 2 m north of the rider
    expect(clearFacing(0, 0, [0, Math.PI / 2, -Math.PI / 2], wallNorth)).toBe(Math.PI / 2);
    expect(clearFacing(0, 0, [Math.PI, 0], wallNorth)).toBe(Math.PI);           // south is clear
    expect(clearFacing(0, 0, [0, 1], () => true)).toBe(0);                     // boxed in: keep the first
  });
});
