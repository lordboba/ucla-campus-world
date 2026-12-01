// Pure pieces of the world foundation: building seats / collision ranges on terrain and the test-only sky clock.
import { describe, expect, it } from 'vitest';
import type { Building, TerrainMeta } from '../../../shared/types.ts';
import { Heightfield } from '../../../shared/terrain.ts';
import { namedTime } from '../../src/app/features/sky.ts';
import { sunEvents, sunPosition } from '../../src/sky/solar.ts';
import { flatTerrain, makeGroundAt, type TerrainData } from '../../src/terrain/load.ts';
import { CollisionGrid } from '../../src/world/collision.ts';
import { addBuildingSolids, seatBuildings, solidRange } from '../../src/world/seats.ts';

/** 21 x 21 nodes of 5 m: a plane rising 0.5 m per metre towards +x (26.6 degrees), y = 0 at x = 0. */
function slopeTerrain(buildingGround: TerrainData['buildingGround'] = {}): TerrainData {
  const meta: TerrainMeta = { zone: 'ucla', originX: -50, originZ: -50, cellSize: 5, cols: 21, rows: 21, minY: -25, maxY: 25, scale: 0.01, encoding: 'u16le', file: '', baseElevation: 0, verticalDatum: 'none', source: 'test', attribution: '' };
  const data = new Uint16Array(21 * 21);
  for (let r = 0; r < 21; r++) for (let c = 0; c < 21; c++) data[r * 21 + c] = Math.round(((-50 + c * 5) * 0.5 + 25) / 0.01);
  const heightfield = new Heightfield(meta, data);
  return { zone: 'ucla', heightfield, meta, buildingGround, flat: false, groundAt: makeGroundAt(heightfield) };
}
const box = (id: string, x0: number, x1: number, extra: Partial<Building> = {}): Building => ({
  id, kind: 'yes', footprint: [[x0, -5], [x1, -5], [x1, 5], [x0, 5]], height: 10, levels: 3, centroid: [(x0 + x1) / 2, 0], entrances: [], ...extra,
} as Building);

describe('building seats on terrain (world/seats.ts)', () => {
  it('uses the published table, measures buildings missing from it, and re-measures inside `reseat`', () => {
    const a = box('a', 0, 10), b = box('b', 20, 30), c = box('c', -30, -20);
    const terrain = slopeTerrain({ a: { y: 0, yMax: 5 }, c: { y: 99, yMax: 99 } });
    const seats = seatBuildings({ buildings: [a, b, c] }, terrain, (x) => x < -10);
    expect(seats.get('a')!.baseY).toBeCloseTo(5);          // table: floor at the highest ground
    expect(seats.get('a')!.exposed).toBeCloseTo(5);
    expect(seats.get('b')!.baseY).toBeCloseTo(15);         // not in the table: measured (x = 30 -> 15 m)
    expect(seats.get('b')!.groundMin).toBeCloseTo(10);
    expect(seats.get('c')!.baseY).toBeCloseTo(-10);        // stale table entry ignored inside the reseat area
  });

  it('collision prisms carry absolute heights: solid from below the plinth to the roof, open under raised parts', () => {
    const a = box('a', 0, 10), bridge = box('bridge', 20, 30, { minHeight: 6, height: 9 });
    const terrain = slopeTerrain();
    const seats = seatBuildings({ buildings: [a, bridge] }, terrain);
    expect(solidRange(a, seats.get('a'))).toEqual({ bottom: -1, top: 15 });
    const r = solidRange(bridge, seats.get('bridge'));
    expect(r.bottom).toBeCloseTo(21); expect(r.top).toBeCloseTo(24);
    const grid = new CollisionGrid(16);
    addBuildingSolids(grid, { buildings: [a, bridge, box('canopy', 40, 45, { kind: 'roof' })] }, seats);
    expect(grid.polys.length).toBe(2);                                       // roofs / carports never collide
    expect(grid.resolveCircle({ x: 5, z: 0 }, 0.4, 2.5)).toBe(true);        // on the slope inside building a
    expect(grid.resolveCircle({ x: 25, z: 0 }, 0.4, 12.5)).toBe(false);     // walking under the bridge (ground 12.5, deck from 21)
    expect(grid.resolveCircle({ x: 25, z: 0 }, 0.4, 20)).toBe(true);        // ... but not through its deck
  });

  it('a flat world seats everything at y = 0', () => {
    const a = box('a', 0, 10);
    const seats = seatBuildings({ buildings: [a] }, flatTerrain('ucla'));
    expect(seats.get('a')!.baseY).toBe(0);
    expect(solidRange(a, seats.get('a'))).toEqual({ bottom: -1, top: 10 });
  });
});

describe('test-only sky clock (app/features/sky.ts namedTime)', () => {
  const lat = 34.0689, lon = -118.4452;
  it('named moments follow the real ephemeris (summer solstice, late autumn, winter solstice)', () => {
    for (const iso of ['2026-06-21T20:00:00Z', '2026-11-30T22:00:00Z', '2026-12-21T09:00:00Z']) {
      const ref = Date.parse(iso);
      const ev = sunEvents(ref, lat, lon);
      const noon = namedTime('noon', ref, lat, lon), dusk = namedTime('dusk', ref, lat, lon), dawn = namedTime('dawn', ref, lat, lon), night = namedTime('night', ref, lat, lon);
      expect(noon).toBe(ev.solarNoon);
      expect(dawn).toBeLessThan(noon); expect(dusk).toBeGreaterThan(noon); expect(night).toBeGreaterThan(dusk);
      // dusk / dawn: sun up but low; night: well below the horizon; noon: the day's highest
      expect(sunPosition(dusk, lat, lon).elevation).toBeGreaterThan(0);
      expect(sunPosition(dusk, lat, lon).elevation).toBeLessThan(8);
      expect(sunPosition(dawn, lat, lon).elevation).toBeGreaterThan(0);
      expect(sunPosition(dawn, lat, lon).elevation).toBeLessThan(8);
      expect(sunPosition(night, lat, lon).elevation).toBeLessThan(-18);
      expect(sunPosition(noon, lat, lon).elevation).toBeGreaterThan(30);
    }
  });
});
