// Bike scenery placement (world/bikeScenery.ts): heading -> rotation, cell bucketing, thinning by prop density,
// cell visibility — against small fixtures and the published world/bike.json.
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { presetSettings } from '../../src/perf/settings.ts';
import { BIKE_CELL, BIKE_HYSTERESIS, bikeDrawDistance, bucketParts, cellKey, cellOf, cellVisible, facing, hash01, headingToRotationY, isBicycle, partPlaced, type BikeFile } from '../../src/world/bikeScenery.ts';

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const file = JSON.parse(readFileSync(`${PUBLIC}world/bike.json`, 'utf8')) as BikeFile;

describe('heading -> rotation', () => {
  it('rotation.y = -heading in radians', () => {
    expect(headingToRotationY(0)).toBeCloseTo(0);
    expect(headingToRotationY(90)).toBeCloseTo(-Math.PI / 2);
    expect(headingToRotationY(180)).toBeCloseTo(-Math.PI);
    expect(headingToRotationY(359)).toBeCloseTo(-359 * Math.PI / 180);
  });
  it('the access side (authored on Blender +Y = game -z) faces the compass bearing: north -z, east +x, south +z, west -x', () => {
    const close = (h: number, x: number, z: number): void => { const f = facing(h); expect(f[0]).toBeCloseTo(x); expect(f[1]).toBeCloseTo(z); };
    close(0, 0, -1); close(90, 1, 0); close(180, 0, 1); close(270, -1, 0);
    close(45, Math.SQRT1_2, -Math.SQRT1_2);
  });
});

describe('cells', () => {
  it('are 48 m squares, floor-indexed (negative coordinates included)', () => {
    expect(BIKE_CELL).toBe(48);
    expect(cellOf(0, 0)).toEqual([0, 0]);
    expect(cellOf(47.9, 48)).toEqual([0, 1]);
    expect(cellOf(-0.1, -48.1)).toEqual([-1, -2]);
    expect(cellKey(...cellOf(-184.18, 7.53))).toBe('-4,0');
  });
  it('bucket parts by position and model, with the content bounds for the distance test', () => {
    const f = { models: { rack_u: 'a.glb', bicycle_red: 'b.glb' }, items: [
      { id: 'n/1', parts: [['rack_u', 1, 1, 0], ['rack_u', 3, 1, 90], ['bicycle_red', 2, 5, 180], ['rack_u', 100, 1, 0], ['unknown_model', 2, 2, 0]] },
      { id: 'n/2', parts: [['rack_u', 5, 1, 270]] },
    ] } as Pick<BikeFile, 'items' | 'models'>;
    const cells = bucketParts(f, 1);
    expect([...cells.keys()].sort()).toEqual(['0,0', '2,0']);
    const c = cells.get('0,0')!;
    expect(c.count).toBe(4);
    expect(c.models.get('rack_u')!.map((p) => p.x)).toEqual([1, 3, 5]);
    expect(c.models.get('rack_u')![1].rotY).toBeCloseTo(-Math.PI / 2);
    expect(c.models.get('bicycle_red')).toHaveLength(1);
    expect([c.cx, c.cz]).toEqual([3, 3]);
    expect(c.radius).toBeCloseTo(Math.hypot(4, 4) / 2);
    expect(cells.get('2,0')!.radius).toBe(0);
  });
});

describe('thinning by prop density', () => {
  it('keeps every fixture and a stable, nested share of the parked bicycles; density 0 = nothing', () => {
    expect(isBicycle('bicycle_blue') && !isBicycle('rack_u') && !isBicycle('share_dock')).toBe(true);
    expect(partPlaced('n/1', 0, 'rack_u', 0.01)).toBe(true);
    expect(partPlaced('n/1', 0, 'rack_u', 0)).toBe(false);
    let low = 0, mid = 0;
    for (let i = 0; i < 2000; i++) {
      const a = partPlaced('node/7', i, 'bicycle_red', 0.35), b = partPlaced('node/7', i, 'bicycle_red', 0.7);
      if (a) { low++; expect(b).toBe(true); } // the phone's bikes are a subset of the laptop's
      if (b) mid++;
      expect(partPlaced('node/7', i, 'bicycle_red', 1)).toBe(true);
    }
    expect(low / 2000).toBeGreaterThan(0.3); expect(low / 2000).toBeLessThan(0.4);
    expect(mid / 2000).toBeGreaterThan(0.65); expect(mid / 2000).toBeLessThan(0.75);
    expect(hash01('a')).toBe(hash01('a'));
  });
});

describe('cell visibility', () => {
  it('reach follows the draw distance: 90 m on the phone preset, 140 m laptop, 220 m desktop', () => {
    expect(['phone', 'laptop', 'desktop'].map((p) => bikeDrawDistance(presetSettings(p as 'phone').drawDistance))).toEqual([90, 140, 220]);
  });
  it('measures to the edge of the cell content and has hysteresis', () => {
    const c = { cx: 100, cz: 0, radius: 10 };
    expect(cellVisible(c, 0, 0, 90, false)).toBe(false);  // 90 m to the edge: not yet
    expect(cellVisible(c, 0.5, 0, 90, false)).toBe(true);
    expect(cellVisible(c, -10, 0, 90, true)).toBe(true);  // shown: stays up to 12 m further
    expect(cellVisible(c, -10, 0, 90, false)).toBe(false);
    expect(cellVisible(c, 0 - BIKE_HYSTERESIS - 0.1, 0, 90, true)).toBe(false);
  });
});

describe('world/bike.json', () => {
  it('every part names a shipped model, has finite numbers and a compass heading', () => {
    expect(file.zone).toBe('ucla');
    let n = 0;
    for (const item of file.items) {
      expect(typeof item.id).toBe('string');
      for (const [model, x, z, heading] of item.parts) {
        n++;
        expect(file.models[model], model).toBeDefined();
        expect(Number.isFinite(x) && Number.isFinite(z)).toBe(true);
        expect(heading).toBeGreaterThanOrEqual(0); expect(heading).toBeLessThan(360);
      }
    }
    expect(file.items.length).toBe(105);
    expect(n).toBe(1248);
    for (const url of Object.values(file.models)) expect(existsSync(`${PUBLIC}${url}`), url).toBe(true);
  });
  it('buckets into a few dozen cells; all instances at full density, every fixture at any density', () => {
    const full = bucketParts(file, 1), phone = bucketParts(file, presetSettings('phone').propDensity);
    const count = (cells: ReturnType<typeof bucketParts>, pick: (m: string) => boolean): number => [...cells.values()].reduce((a, c) => a + [...c.models].reduce((b, [m, l]) => b + (pick(m) ? l.length : 0), 0), 0);
    expect(count(full, () => true)).toBe(1248);
    expect(count(phone, (m) => !isBicycle(m))).toBe(count(full, (m) => !isBicycle(m)));
    expect(count(phone, isBicycle)).toBeLessThan(count(full, isBicycle) * 0.45);
    expect(count(phone, isBicycle)).toBeGreaterThan(count(full, isBicycle) * 0.25);
    expect(full.size).toBeGreaterThan(20); expect(full.size).toBeLessThan(110);
    for (const c of full.values()) { expect(c.radius).toBeLessThanOrEqual(Math.hypot(BIKE_CELL, BIKE_CELL) / 2 + 1e-6); expect(cellKey(...cellOf(c.cx, c.cz))).toBe(cellKey(c.i, c.j)); }
    expect(bucketParts(file, 0).size).toBe(0);
  });
});
