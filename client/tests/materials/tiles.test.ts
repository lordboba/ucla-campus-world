import { describe, expect, it } from 'vitest';
import { Cells, Fbm, cellNoise, fbm, hash01, hashU32, valueNoise } from '../../src/materials/noise.ts';
import {
  BRICK_COLS, BRICK_ROWS, TILES, TILE_COUNT, Tile, barkHeight, brickHeight, brickIsMortar, createTileSample, roofTileHeight,
  sampleTile, tileHeight,
} from '../../src/materials/tiles.ts';

/** Deterministic pseudo-random sample points. */
function points(n: number, seed: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) out.push([hash01(i, seed, 1), hash01(i, seed, 2)]);
  return out;
}

describe('noise', () => {
  it('hashU32 matches an independent BigInt implementation of the GLSL uint hash; hash01 is a uniform 24-bit fraction', () => {
    const M = 0xffffffffn;
    const ref = (a: number, b: number, c: number, d: number): number => {
      const u = (x: number): bigint => BigInt.asUintN(32, BigInt(x));
      let h = ((u(a) * 0x9e3779b1n) & M) ^ ((u(b) * 0x85ebca77n) & M) ^ ((u(c) * 0xc2b2ae3dn) & M) ^ ((u(d) * 0x27d4eb2fn) & M);
      h ^= h >> 15n; h = (h * 0x2c1b3c6dn) & M;
      h ^= h >> 12n; h = (h * 0x297a2d39n) & M;
      h ^= h >> 15n;
      return Number(h);
    };
    for (const [a, b, c, d] of [[0, 0, 0, 0], [1, 2, 3, 4], [-1, 5, 65535, 9], [1234, -77, 40000, 11], [7, 7, 7, 7]]) {
      expect(hashU32(a, b, c, d)).toBe(ref(a, b, c, d));
    }
    // fractional / NaN inputs behave like their int32 truncation (as uint(int(x)) does)
    expect(hashU32(3.9, -2.9, 0, 0)).toBe(hashU32(3, -2, 0, 0));
    expect(hashU32(NaN, 0, 0, 0)).toBe(hashU32(0, 0, 0, 0));
    let sum = 0;
    for (let i = 0; i < 4000; i++) {
      const h = hash01(i - 2000, i * 7 + 1, 3);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      expect(Number.isInteger(h * 16777216)).toBe(true);
      sum += h;
    }
    expect(sum / 4000).toBeGreaterThan(0.47);
    expect(sum / 4000).toBeLessThan(0.53);
  });

  it('valueNoise and fbm are periodic and continuous across the period', () => {
    for (const [u, v] of points(60, 5)) {
      expect(valueNoise(u * 8 + 8, v * 5, 8, 5, 3)).toBeCloseTo(valueNoise(u * 8, v * 5, 8, 5, 3), 12);
      expect(fbm(u + 1, v - 2, 6, 4, 4, 9)).toBeCloseTo(fbm(u, v, 6, 4, 4, 9), 9);
      // continuity across the seam: values just left and right of u = 0 are close
      expect(Math.abs(fbm(1 - 1e-6, v, 6, 4, 4, 9) - fbm(1e-6, v, 6, 4, 4, 9))).toBeLessThan(1e-3);
      expect(Math.abs(fbm(u, 1 - 1e-6, 6, 4, 4, 9) - fbm(u, 1e-6, 6, 4, 4, 9))).toBeLessThan(1e-3);
    }
  });

  it('cached Fbm / Cells return exactly what the uncached functions return', () => {
    const f = new Fbm(6, 10, 3, 77), c = new Cells(9, 7, 55);
    for (const [u, v] of points(200, 8)) {
      expect(f.at(u * 3 - 1, v * 3 - 1)).toBeCloseTo(fbm(u * 3 - 1, v * 3 - 1, 6, 10, 3, 77), 6);
      expect(c.at(u * 3 - 1, v * 3 - 1)).toBeCloseTo(cellNoise(u * 3 - 1, v * 3 - 1, 9, 7, 55), 6);
    }
  });
});

describe('tiles', () => {
  it('every tile is exactly periodic in u and v (height, albedo, roughness)', () => {
    const a = createTileSample(), b = createTileSample();
    for (let t = 0; t < TILE_COUNT; t++) {
      for (const [u, v] of points(120, 100 + t)) {
        sampleTile(t, u, v, a);
        for (const [du, dv] of [[1, 0], [0, 1], [-1, 2], [3, -1]]) {
          sampleTile(t, u + du, v + dv, b);
          expect(Math.abs(a.h - b.h), `tile ${t} h`).toBeLessThan(1e-6);
          expect(Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b), `tile ${t} rgb`).toBeLessThan(1e-6);
          expect(Math.abs(a.rough - b.rough), `tile ${t} rough`).toBeLessThan(1e-6);
        }
      }
      // period 1 also holds far from the origin (within float error of the wrap)
      expect(tileHeight(t, 0.3 - 5, 0.7 + 9)).toBeCloseTo(tileHeight(t, 0.3, 0.7), 6);
    }
  });

  it('every tile is seamless: the step across the wrap is no worse than the worst step line inside the tile', () => {
    // Sample each tile on a grid and compare the line of steps across the seam (last column -> first column,
    // last row -> first row) with every line of steps inside the tile. Tiles with joints (brick courses, roof
    // tile laps, boards) legitimately have a joint on the seam; it must look like their interior joints.
    const n = 128;
    for (let t = 0; t < TILE_COUNT; t++) {
      const h = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = tileHeight(t, (i + 0.5) / n, (j + 0.5) / n);
      const colMax = new Float32Array(n), colMean = new Float32Array(n), rowMax = new Float32Array(n), rowMean = new Float32Array(n);
      for (let k = 0; k < n; k++) {            // k: step from line k to line k+1 (wrapping at n-1 -> 0)
        const k1 = (k + 1) % n;
        for (let m = 0; m < n; m++) {
          const du = Math.abs(h[m * n + k1] - h[m * n + k]); colMax[k] = Math.max(colMax[k], du); colMean[k] += du / n;
          const dv = Math.abs(h[k1 * n + m] - h[k * n + m]); rowMax[k] = Math.max(rowMax[k], dv); rowMean[k] += dv / n;
        }
      }
      const inner = (a: Float32Array): number => Math.max(...a.subarray(0, n - 1));
      const name = TILES[t].name;
      expect(colMax[n - 1], `${name} max step across u seam`).toBeLessThanOrEqual(inner(colMax) + 1e-6);
      expect(rowMax[n - 1], `${name} max step across v seam`).toBeLessThanOrEqual(inner(rowMax) + 1e-6);
      expect(colMean[n - 1], `${name} mean step across u seam`).toBeLessThanOrEqual(inner(colMean) * 1.15 + 0.004);
      expect(rowMean[n - 1], `${name} mean step across v seam`).toBeLessThanOrEqual(inner(rowMean) * 1.15 + 0.004);
    }
  });

  it('smooth tiles have no crease at the seam: the height is continuous across u = 0 and v = 0', () => {
    for (const t of [Tile.Stucco, Tile.Grass, Tile.Asphalt, Tile.Gravel]) {
      let worst = 0;
      for (const [a] of points(200, 700 + t)) {
        worst = Math.max(worst, Math.abs(tileHeight(t, 1 - 1e-7, a) - tileHeight(t, 1e-7, a)), Math.abs(tileHeight(t, a, 1 - 1e-7) - tileHeight(t, a, 1e-7)));
      }
      expect(worst, TILES[t].name).toBeLessThan(1e-3);
    }
  });

  it('outputs stay in range (also far away / negative inputs) and are deterministic; ids match the table index', () => {
    const a = createTileSample(), b = createTileSample();
    for (let t = 0; t < TILE_COUNT; t++) {
      expect(TILES[t].id).toBe(t);
      for (const [u, v] of [...points(300, 300 + t), [-7.3, 1234.56], [1e5 + 0.1, -1e5 - 0.9]]) {
        sampleTile(t, u, v, a); sampleTile(t, u, v, b);
        expect(a).toEqual(b);
        for (const x of [a.h, a.r, a.g, a.b, a.rough]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
      }
    }
  });

  it('brick: mortar joints are recessed, courses are in running bond, variants differ in colour', () => {
    // centre of the first brick of course 0, and the bed joint below it
    const uMid = 0.5 / BRICK_COLS, vMid = 0.5 / BRICK_ROWS;
    for (const variant of [0, 1, 2]) {
      expect(brickHeight(uMid, vMid, variant)).toBeGreaterThan(0.6);
      expect(brickHeight(uMid, 0, variant)).toBeLessThan(0.4);            // bed joint
      expect(brickHeight(0, vMid, variant)).toBeLessThan(0.4);            // head joint of course 0
    }
    expect(brickIsMortar(0, vMid)).toBe(true);
    expect(brickIsMortar(uMid, vMid)).toBe(false);
    // next course is shifted by half a brick: its head joint sits over the middle of the brick below
    expect(brickIsMortar(uMid, vMid + 1 / BRICK_ROWS)).toBe(true);
    expect(brickIsMortar(0, vMid + 1 / BRICK_ROWS)).toBe(false);
    // mortar covers a plausible share of the wall (10 mm joints plus their tooled edge on a 203 x 68 mm module ~ 25 %)
    let mortar = 0;
    const pts = points(4000, 900);
    for (const [u, v] of pts) if (brickIsMortar(u, v)) mortar++;
    expect(mortar / pts.length).toBeGreaterThan(0.17);
    expect(mortar / pts.length).toBeLessThan(0.31);
    // the three variants differ in colour: red is redder, buff is lighter, all are warm
    const mean = (t: number): [number, number, number] => {
      const s = createTileSample(); let r = 0, g = 0, b = 0;
      const pts = points(3000, 950);
      for (const [u, v] of pts) { sampleTile(t, u, v, s); r += s.r; g += s.g; b += s.b; }
      return [r / pts.length, g / pts.length, b / pts.length];
    };
    const red = mean(Tile.BrickRed), blend = mean(Tile.BrickBlend), buff = mean(Tile.BrickBuff);
    expect(red[0] / red[1]).toBeGreaterThan(blend[0] / blend[1]);
    expect(blend[0] / blend[1]).toBeGreaterThan(buff[0] / buff[1]);
    expect(buff[0] + buff[1] + buff[2]).toBeGreaterThan(red[0] + red[1] + red[2]);
    for (const c of [red, blend, buff]) expect(c[0]).toBeGreaterThan(c[2]); // all warm
  });

  it('relief runs the right way: roof covers stand above the pans and lap downhill; bark furrows run up the trunk', () => {
    const cover = roofTileHeight(0.5 / 8, 0.125), pan = roofTileHeight(0.999 / 8, 0.125);
    expect(cover).toBeGreaterThan(pan + 0.3);
    // lower end of a tile (fy ~ 0) is higher than its upper end (fy ~ 1)
    expect(roofTileHeight(0.5 / 8, 0.01)).toBeGreaterThan(roofTileHeight(0.5 / 8, 0.24));
    // bark furrows run up the trunk: height varies more across u than along v
    let du = 0, dv = 0;
    for (const [u, v] of points(1500, 990)) {
      du += Math.abs(barkHeight(u + 0.01, v) - barkHeight(u, v));
      dv += Math.abs(barkHeight(u, v + 0.01) - barkHeight(u, v));
    }
    expect(du).toBeGreaterThan(dv * 1.3);
  });
});
