// Sanity checks against the real published data: does the relief the game will show match the campus?
import { describe, expect, it } from 'vitest';
import { drapePolyline, seatBuilding } from '../../src/terrain/index.ts';
import { poi, uclaTerrain, uclaZone } from './helpers.ts';

describe('real UCLA terrain', () => {
  const terrain = uclaTerrain();
  const hf = terrain.heightfield;

  it('covers the zone bounds and has campus-scale relief', () => {
    const b = uclaZone().bounds;
    expect(hf.minX).toBeLessThanOrEqual(b.minX);
    expect(hf.maxX).toBeGreaterThanOrEqual(b.maxX);
    expect(hf.minZ).toBeLessThanOrEqual(b.minZ);
    expect(hf.maxZ).toBeGreaterThanOrEqual(b.maxZ);
    expect(terrain.meta.maxY - terrain.meta.minY).toBeGreaterThan(60);
    expect(terrain.meta.attribution).toMatch(/USGS/);
  });

  it('Janss Steps (POI way/179397901) climb from [42.7,-132.2] to [104.4,-132.2] by what the terrain file says', () => {
    const steps = poi('way/179397901');
    expect(steps.name).toBe('Janss Steps');
    expect(steps.tags?.incline).toBe('up');
    const line = steps.line!;
    const bottom = line[0], top = line[line.length - 1];
    expect(bottom).toEqual([42.7, -132.2]);
    expect(top).toEqual([104.4, -132.2]);

    // what the terrain file implies, read straight from the grid nodes around each end (independent of heightAt)
    const nodeMean = (x: number, z: number): number => {
      const c = Math.floor((x - hf.minX) / hf.cellSize), r = Math.floor((z - hf.minZ) / hf.cellSize);
      return (hf.nodeHeight(c, r) + hf.nodeHeight(c + 1, r) + hf.nodeHeight(c, r + 1) + hf.nodeHeight(c + 1, r + 1)) / 4;
    };
    const impliedRise = nodeMean(top[0], top[1]) - nodeMean(bottom[0], bottom[1]);
    const rise = terrain.groundAt(top[0], top[1]) - terrain.groundAt(bottom[0], bottom[1]);
    expect(rise).toBeGreaterThan(10);                 // the top is well above the bottom
    expect(rise).toBeLessThan(20);
    expect(Math.abs(rise - impliedRise)).toBeLessThan(0.5);
    // (terrain-ucla.bin as published when this was written: 4.27 m -> 17.75 m, a 13.5 m climb over 61.7 m)

    // the climb is steady: every 5 m sample is higher than the one before it
    const profile = hf.sampleLine(bottom[0], bottom[1], top[0], top[1], 5);
    for (let i = 1; i < profile.length; i++) expect(profile[i][1]).toBeGreaterThan(profile[i - 1][1]);

    // a draped ribbon along the steps reproduces it: last row minus first row == rise, and it never leaves the ground
    const width = 8, offset = 0.06;
    const ribbon = drapePolyline(line, width, hf, 2.5, { offset, maxLift: 0 });
    const cols = Math.ceil(width / 2.5) + 1, rows = ribbon.positions.length / 3 / cols;
    const mid = Math.floor(cols / 2);   // centre column lies on the line itself (cols is odd for this width)
    expect(cols % 2).toBe(1);
    const first = ribbon.positions[mid * 3 + 1], last = ribbon.positions[((rows - 1) * cols + mid) * 3 + 1];
    expect(last - first).toBeCloseTo(rise, 2);
    expect(first - offset).toBeCloseTo(terrain.groundAt(bottom[0], bottom[1]), 2);
    for (let v = 0; v < ribbon.positions.length / 3; v++) {
      const above = ribbon.positions[v * 3 + 1] - terrain.groundAt(ribbon.positions[v * 3], ribbon.positions[v * 3 + 2]);
      expect(above).toBeGreaterThan(0.05);
      expect(above).toBeLessThan(0.07);
    }
    // with the default lift the ribbon may rise a little where the ground bulges between vertices, never sink
    const lifted = drapePolyline(line, width, hf, 2.5, { offset });
    let maxAbove = 0;
    for (let v = 0; v < lifted.positions.length / 3; v++) {
      const above = lifted.positions[v * 3 + 1] - terrain.groundAt(lifted.positions[v * 3], lifted.positions[v * 3 + 2]);
      expect(above).toBeGreaterThan(0.05);
      maxAbove = Math.max(maxAbove, above);
    }
    expect(maxAbove).toBeLessThan(offset + 0.5 + 1e-3);
    const liftedRise = lifted.positions[((rows - 1) * cols + mid) * 3 + 1] - lifted.positions[mid * 3 + 1];
    expect(Math.abs(liftedRise - rise)).toBeLessThan(0.3);
  });

  it('the Hill (dorms, north-west) stands above the campus core, which stands above Westwood to the south', () => {
    const zone = uclaZone();
    const halls = ['Rieber Hall', 'Hedrick Hall', 'Sproul Hall', 'Dykstra Hall'].map((name) => {
      const b = zone.buildings.find((q) => q.name === name);
      if (!b) throw new Error(`${name} missing from ucla.json`);
      return b;
    });
    const mean = (ys: number[]): number => ys.reduce((s, y) => s + y, 0) / ys.length;
    const hill = mean(halls.map((b) => terrain.groundAt(b.centroid[0], b.centroid[1])));
    const core = terrain.groundAt(zone.spawn[0], zone.spawn[1]);
    const south = mean(zone.buildings.filter((b) => b.centroid[1] > 900).map((b) => terrain.groundAt(b.centroid[0], b.centroid[1])));
    expect(Math.abs(core)).toBeLessThan(0.05);
    expect(hill).toBeGreaterThan(core + 10);
    for (const b of halls) expect(terrain.groundAt(b.centroid[0], b.centroid[1])).toBeGreaterThan(core + 8);
    expect(halls.every((b) => b.centroid[0] < -500)).toBe(true);   // west of the core
    expect(south).toBeLessThan(core - 10);
  });

  it('buildings on the Hill need real plinths; buildings on flat ground barely any', () => {
    const zone = uclaZone();
    const exposed = zone.buildings.map((b) => seatBuilding(terrain.buildingGround, b.id).exposed).sort((a, b) => a - b);
    expect(exposed[0]).toBeGreaterThanOrEqual(0);
    expect(exposed[Math.floor(exposed.length / 2)]).toBeGreaterThan(0.5);
    expect(exposed[Math.floor(exposed.length / 2)]).toBeLessThan(3);
    expect(exposed[exposed.length - 1]).toBeGreaterThan(8);
  });
});
