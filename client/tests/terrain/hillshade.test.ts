import { describe, expect, it } from 'vitest';
import { hillshadeValue, renderHillshade } from '../../src/terrain/index.ts';
import { syntheticHeightfield, uclaTerrain, uclaZone } from './helpers.ts';

const px = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number): number[] => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const lum = (c: number[]): number => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;

describe('renderHillshade', () => {
  it('returns an ImageData-shaped RGBA array; flat ground is uniform and contour-free', () => {
    const img = renderHillshade(syntheticHeightfield(() => 3), { width: 40, height: 30 });
    expect(img.width).toBe(40);
    expect(img.height).toBe(30);
    expect(img.data).toBeInstanceOf(Uint8ClampedArray);
    expect(img.data.length).toBe(40 * 30 * 4);
    const first = px(img, 0, 0);
    expect(first[3]).toBe(255);
    for (let y = 0; y < 30; y += 7) for (let x = 0; x < 40; x += 9) expect(px(img, x, y)).toEqual(first);
    expect(renderHillshade(syntheticHeightfield(() => 3), { width: 4, height: 4, alpha: 128 }).data[3]).toBe(128);
    // silly sizes, bounds and options are clamped to a correctly sized, opaque buffer
    const hill = syntheticHeightfield((x, z) => 6 * Math.sin(x / 9) + 0.2 * z);
    for (const [w, h] of [[0, 0], [NaN, 5], [2.9, 1.2], [Infinity, 2]]) {
      const im = renderHillshade(hill, { width: w, height: h });
      expect(im.width).toBeGreaterThanOrEqual(1);
      expect(im.width).toBeLessThanOrEqual(4096);
      expect(im.data.length).toBe(im.width * im.height * 4);
    }
    for (const bounds of [{ minX: 10, maxX: -10, minZ: 10, maxZ: -10 }, { minX: NaN, maxX: 5, minZ: 0, maxZ: 5 }]) {
      const im = renderHillshade(hill, { width: 8, height: 8, bounds, contourInterval: 0, exaggeration: NaN, azimuth: NaN });
      expect(im.data.length).toBe(256);
      for (let i = 3; i < 256; i += 4) expect(im.data[i]).toBe(255);
    }
  });

  it('hillshadeValue lights slopes facing the light; a rendered ridge is brighter on its north-west flank', () => {
    const flat = hillshadeValue(0, 0);
    expect(flat).toBeCloseTo(Math.sin(Math.PI / 4), 6);
    // light from the north-west: ground rising towards the south-east (gx > 0, gz > 0) faces the light
    expect(hillshadeValue(0.5, 0.5)).toBeGreaterThan(flat);
    expect(hillshadeValue(-0.5, -0.5)).toBeLessThan(flat);
    // light from due east at 45 degrees: a west-up 45 degree slope (gx = -1) faces it squarely
    expect(hillshadeValue(-1, 0, 90, 45)).toBeCloseTo(1, 6);
    expect(hillshadeValue(1, 0, 90, 45)).toBeCloseTo(0, 6);
    expect(hillshadeValue(50, 0, 90, 10)).toBe(0);
    // ridge running SW-NE through the origin: height falls off with distance along the NW-SE axis
    const ridge = syntheticHeightfield((x, z) => 20 - Math.abs(x + z) * 0.4, { cols: 81, rows: 81, originX: -100, originZ: -100 });
    const img = renderHillshade(ridge, { width: 80, height: 80, palette: 'gray', contourInterval: 0 });
    const nw = lum(px(img, 20, 20)), se = lum(px(img, 60, 60));
    expect(nw).toBeGreaterThan(se + 40);
    // row 0 is north, column 0 is west: with light from the south-east instead the flanks swap
    const flipped = renderHillshade(ridge, { width: 80, height: 80, palette: 'gray', contourInterval: 0, azimuth: 135 });
    expect(lum(px(flipped, 20, 20))).toBeLessThan(lum(px(flipped, 60, 60)) - 40);
  });

  it('draws contour lines at the requested interval, stronger on major levels', () => {
    const ramp = syntheticHeightfield((x) => x * 0.5, { cols: 81, rows: 9, originX: 0, originZ: 0 });   // 0..100 m over 200 m
    const opts = { width: 400, height: 4, palette: 'gray' as const, bounds: { minX: 0, maxX: 200, minZ: 5, maxZ: 15 } };
    const plain = renderHillshade(ramp, { ...opts, contourInterval: 0 });
    const lined = renderHillshade(ramp, { ...opts, contourInterval: 5, contourMajorEvery: 5 });
    const dark: number[] = [];
    for (let x = 0; x < 400; x++) if (lum(px(lined, x, 1)) < lum(px(plain, x, 1)) - 5) dark.push(x);
    // 100 m of climb / 5 m = a line every 20 px, 19 or 20 of them
    expect(dark.length).toBeGreaterThanOrEqual(19);
    expect(dark.length).toBeLessThanOrEqual(20);
    for (let i = 1; i < dark.length; i++) expect(dark[i] - dark[i - 1]).toBe(20);
    const lums = dark.map((x) => Math.round(lum(px(lined, x, 1))));
    // two strengths: minor lines, and clearly darker major lines at 25, 50, 75 m (every 5th)
    const lo = Math.min(...lums), hi = Math.max(...lums);
    expect(hi - lo).toBeGreaterThan(25);
    const major = dark.filter((_, i) => lums[i] < (lo + hi) / 2);
    expect(major.length).toBeGreaterThanOrEqual(3);
    expect(major.length).toBeLessThanOrEqual(4);
    for (let i = 1; i < major.length; i++) expect(major[i] - major[i - 1]).toBe(100);
  });

  it('renders the real UCLA relief: tinted by height, cheap enough for a minimap', () => {
    const { heightfield: hf } = uclaTerrain();
    const b = uclaZone().bounds;
    const t0 = performance.now();
    const img = renderHillshade(hf, { width: 256, height: 307, bounds: b });
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(1500);
    // many distinct colours (relief + tint), and high ground (the Hill) is tinted differently from the low south
    const colours = new Set<number>();
    for (let i = 0; i < img.data.length; i += 4) colours.add((img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2]);
    expect(colours.size).toBeGreaterThan(2000);
    const at = (x: number, z: number): number[] => px(img, Math.floor(((x - b.minX) / (b.maxX - b.minX)) * 256), Math.floor(((z - b.minZ) / (b.maxZ - b.minZ)) * 307));
    const high = at(-770, -254), low = at(300, 1100);
    expect(hf.heightAt(-770, -254)).toBeGreaterThan(hf.heightAt(300, 1100) + 30);
    expect(high[0] - high[1]).toBeGreaterThan(low[0] - low[1]);     // warmer (tan) up high, greener down low
  });
});
