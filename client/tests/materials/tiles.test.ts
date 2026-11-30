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
  it('hashU32 matches an independent BigInt implementation of the GLSL uint hash', () => {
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
  });

  it('hash01 is in [0,1), uses 24 bits and is roughly uniform', () => {
    let sum = 0;
    for (let i = 0; i < 4000; i++) {
      const h = hash01(i, i * 7 + 1, 3);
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
  it('defines 16 tiles whose ids match their index', () => {
    expect(TILES.length).toBe(TILE_COUNT);
    TILES.forEach((t, i) => { expect(t.id).toBe(i); expect(t.sizeM[0]).toBeGreaterThan(0); expect(t.sizeM[1]).toBeGreaterThan(0); });
    expect(new Set(TILES.map((t) => t.name)).size).toBe(TILE_COUNT);
  });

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
    }
  });

  it('every tile is seamless: the step across the wrap is no larger than steps inside the tile', () => {
    const n = 128;
    for (let t = 0; t < TILE_COUNT; t++) {
      const h = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = tileHeight(t, (i + 0.5) / n, (j + 0.5) / n);
      let inMaxU = 0, inMaxV = 0, inSumU = 0, inSumV = 0, seamMaxU = 0, seamMaxV = 0, seamSumU = 0, seamSumV = 0;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n - 1; i++) {
          const du = Math.abs(h[j * n + i + 1] - h[j * n + i]); inMaxU = Math.max(inMaxU, du); inSumU += du;
          const dv = Math.abs(h[(i + 1) * n + j] - h[i * n + j]); inMaxV = Math.max(inMaxV, dv); inSumV += dv;
        }
        const su = Math.abs(h[j * n] - h[j * n + n - 1]); seamMaxU = Math.max(seamMaxU, su); seamSumU += su;
        const sv = Math.abs(h[j] - h[(n - 1) * n + j]); seamMaxV = Math.max(seamMaxV, sv); seamSumV += sv;
      }
      const name = TILES[t].name;
      expect(seamMaxU, `${name} max step across u seam`).toBeLessThanOrEqual(inMaxU + 1e-6);
      expect(seamMaxV, `${name} max step across v seam`).toBeLessThanOrEqual(inMaxV + 1e-6);
      // the average seam step must look like an average interior step (no hidden crease), with slack for
      // tiles whose joints happen to lie on the tile edge
      const meanInU = inSumU / (n * (n - 1)), meanInV = inSumV / (n * (n - 1));
      expect(seamSumU / n, `${name} mean step across u seam`).toBeLessThanOrEqual(meanInU * 4 + 0.02);
      expect(seamSumV / n, `${name} mean step across v seam`).toBeLessThanOrEqual(meanInV * 4 + 0.02);
    }
  });

  it('outputs stay in range and are deterministic', () => {
    const a = createTileSample(), b = createTileSample();
    for (let t = 0; t < TILE_COUNT; t++) {
      for (const [u, v] of points(300, 300 + t)) {
        sampleTile(t, u, v, a); sampleTile(t, u, v, b);
        expect(a).toEqual(b);
        for (const x of [a.h, a.r, a.g, a.b, a.rough]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
      }
    }
  });

  it('brick: mortar joints are recessed, courses are in running bond', () => {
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
    // mortar covers a plausible share of the wall (10 mm joints on a 203 x 68 mm module ~ 18 %)
    let mortar = 0;
    const pts = points(4000, 900);
    for (const [u, v] of pts) if (brickIsMortar(u, v)) mortar++;
    expect(mortar / pts.length).toBeGreaterThan(0.12);
    expect(mortar / pts.length).toBeLessThan(0.26);
  });

  it('the three brick variants differ in colour: red is redder, buff is lighter', () => {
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

  it('roof tile: covers stand above the pans and each row laps over the next', () => {
    const cover = roofTileHeight(0.5 / 8, 0.125), pan = roofTileHeight(0.999 / 8, 0.125);
    expect(cover).toBeGreaterThan(pan + 0.3);
    // lower end of a tile (fy ~ 0) is higher than its upper end (fy ~ 1)
    expect(roofTileHeight(0.5 / 8, 0.01)).toBeGreaterThan(roofTileHeight(0.5 / 8, 0.24));
  });

  it('bark furrows run up the trunk: height varies more across u than along v', () => {
    let du = 0, dv = 0;
    for (const [u, v] of points(1500, 990)) {
      du += Math.abs(barkHeight(u + 0.01, v) - barkHeight(u, v));
      dv += Math.abs(barkHeight(u, v + 0.01) - barkHeight(u, v));
    }
    expect(du).toBeGreaterThan(dv * 1.3);
  });
});
