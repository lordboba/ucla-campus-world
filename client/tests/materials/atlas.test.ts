import { describe, expect, it } from 'vitest';
import {
  ATLAS_CELLS, atlasLayout, atlasSizeForPreset, atlasUV, buildMipChain, generateAtlasPixels, generateAtlasPixelsAsync, heightSlope,
} from '../../src/materials/atlas.ts';
import { TILE_COUNT, TILES, Tile, createTileSample, sampleTile } from '../../src/materials/tiles.ts';

const SIZE = 256; // 64 px cells, 4 px gutter, 56 px interior: small enough for tests
const px = generateAtlasPixels(SIZE, true);
const L = px.layout;
/** Fast typed-array equality (vitest's toEqual is very slow on large arrays). */
function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
const at = (data: Uint8Array, x: number, y: number, c: number): number => data[(y * SIZE + x) * 4 + c];

describe('atlas layout', () => {
  it('sizes by preset and derives gutter / interior / maxLod', () => {
    expect(atlasSizeForPreset('phone')).toBe(1024);
    expect(atlasSizeForPreset('laptop')).toBe(2048);
    expect(atlasSizeForPreset('desktop')).toBe(2048);
    expect(atlasLayout(2048)).toEqual({ size: 2048, cells: 4, cellPx: 512, gutterPx: 32, innerPx: 448, maxLod: 6 });
    expect(atlasLayout(1024)).toEqual({ size: 1024, cells: 4, cellPx: 256, gutterPx: 16, innerPx: 224, maxLod: 5 });
    expect(() => atlasLayout(1000)).toThrow();
    expect(ATLAS_CELLS * ATLAS_CELLS).toBe(TILE_COUNT);
  });

  it('atlasUV maps tile coordinates into the interior of the right cell', () => {
    for (let t = 0; t < TILE_COUNT; t++) {
      const cx = t % 4, cy = Math.floor(t / 4);
      for (const [u, v] of [[0, 0], [0.5, 0.25], [0.999999, 0.999999], [3.25, -0.75]]) {
        const [a, b] = atlasUV(L, t, u, v);
        const xPx = a * SIZE - cx * L.cellPx, yPx = b * SIZE - cy * L.cellPx;
        expect(xPx).toBeGreaterThanOrEqual(L.gutterPx);
        expect(xPx).toBeLessThan(L.gutterPx + L.innerPx);
        expect(yPx).toBeGreaterThanOrEqual(L.gutterPx);
        expect(yPx).toBeLessThan(L.gutterPx + L.innerPx);
      }
      const [a0] = atlasUV(L, t, 0, 0);
      expect(a0 * SIZE).toBeCloseTo(cx * L.cellPx + L.gutterPx, 9);
    }
  });
});

describe('atlas pixels', () => {
  it('interior pixels are the tile function evaluated at pixel centres', () => {
    const s = createTileSample();
    for (const t of [Tile.BrickBlend, Tile.Stone, Tile.Grass]) {
      const x0 = (t % 4) * L.cellPx + L.gutterPx, y0 = Math.floor(t / 4) * L.cellPx + L.gutterPx;
      for (const [i, j] of [[0, 0], [10, 3], [55, 55], [31, 17]]) {
        sampleTile(t, (i + 0.5) / L.innerPx, (j + 0.5) / L.innerPx, s);
        expect(at(px.albedo, x0 + i, y0 + j, 3)).toBe(Math.round(s.h * 255)); // alpha = height
        const occ = 1 - TILES[t].cavity * (1 - s.h) * (1 - s.h);
        expect(at(px.albedo, x0 + i, y0 + j, 0)).toBe(Math.round(s.r * occ * 255));
        expect(at(px.normal as Uint8Array, x0 + i, y0 + j, 2)).toBe(Math.round(s.rough * 255));
      }
    }
  });

  it('the gutter holds the wrapped continuation of the same tile (both maps, all four sides)', () => {
    const g = L.gutterPx, n = L.innerPx;
    for (let t = 0; t < TILE_COUNT; t++) {
      const cx0 = (t % 4) * L.cellPx, cy0 = Math.floor(t / 4) * L.cellPx;
      for (let k = 0; k < L.cellPx; k += 3) {
        for (let d = 0; d < g; d++) {
          for (const data of [px.albedo, px.normal as Uint8Array]) {
            for (let c = 0; c < 4; c++) {
              // left gutter column d <-> interior column n - g + d ; right gutter <-> interior column d
              expect(at(data, cx0 + d, cy0 + k, c)).toBe(at(data, cx0 + d + n, cy0 + k, c));
              expect(at(data, cx0 + g + n + d, cy0 + k, c)).toBe(at(data, cx0 + g + d, cy0 + k, c));
              expect(at(data, cx0 + k, cy0 + d, c)).toBe(at(data, cx0 + k, cy0 + d + n, c));
              expect(at(data, cx0 + k, cy0 + g + n + d, c)).toBe(at(data, cx0 + k, cy0 + g + d, c));
            }
          }
        }
      }
    }
  });

  it('tiles are seamless in the atlas: stepping over the interior edge is like stepping inside the tile', () => {
    const g = L.gutterPx, n = L.innerPx;
    for (let t = 0; t < TILE_COUNT; t++) {
      const x0 = (t % 4) * L.cellPx + g, y0 = Math.floor(t / 4) * L.cellPx + g;
      let seam = 0, inner = 0;
      for (let j = 0; j < n; j++) {
        // last interior column -> first gutter column (= wrapped column 0), height channel
        seam = Math.max(seam, Math.abs(at(px.albedo, x0 + n, y0 + j, 3) - at(px.albedo, x0 + n - 1, y0 + j, 3)));
        for (let i = 0; i < n - 1; i++) inner = Math.max(inner, Math.abs(at(px.albedo, x0 + i + 1, y0 + j, 3) - at(px.albedo, x0 + i, y0 + j, 3)));
      }
      expect(seam, TILES[t].name).toBeLessThanOrEqual(inner);
    }
  });

  it('per-tile averages are the linear mean of the interior', () => {
    const toLin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    for (const t of [Tile.BrickRed, Tile.Asphalt, Tile.White]) {
      const x0 = (t % 4) * L.cellPx + L.gutterPx, y0 = Math.floor(t / 4) * L.cellPx + L.gutterPx;
      let r = 0, rough = 0;
      for (let j = 0; j < L.innerPx; j++) for (let i = 0; i < L.innerPx; i++) {
        r += toLin(at(px.albedo, x0 + i, y0 + j, 0) / 255); rough += at(px.normal as Uint8Array, x0 + i, y0 + j, 2) / 255;
      }
      const inv = 1 / (L.innerPx * L.innerPx);
      expect(px.avgColor[t * 3]).toBeCloseTo(r * inv, 2);
      expect(px.avgRough[t]).toBeCloseTo(rough * inv, 2);
    }
    expect(px.avgColor[Tile.White * 3]).toBeCloseTo(1, 5);
    expect(Array.from(px.tileSize.slice(0, 2))).toEqual([Math.fround(TILES[0].sizeM[0]), Math.fround(TILES[0].sizeM[1])]);
  });

  it('normal map: flat tile is flat, brick has relief, slopes have the right sign', () => {
    const nrm = px.normal as Uint8Array;
    const wx = (Tile.White % 4) * L.cellPx + 20, wy = Math.floor(Tile.White / 4) * L.cellPx + 20;
    expect(at(nrm, wx, wy, 0)).toBe(128);
    expect(at(nrm, wx, wy, 1)).toBe(128);
    let maxDev = 0;
    const bx = (Tile.BrickBlend % 4) * L.cellPx + L.gutterPx, by = Math.floor(Tile.BrickBlend / 4) * L.cellPx + L.gutterPx;
    for (let j = 0; j < L.innerPx; j++) for (let i = 0; i < L.innerPx; i++) maxDev = Math.max(maxDev, Math.abs(at(nrm, bx + i, by + j, 0) - 128), Math.abs(at(nrm, bx + i, by + j, 1) - 128));
    expect(maxDev).toBeGreaterThan(8);   // mortar edges tilt the normal even at this tiny test resolution
    // a ramp rising with u tilts the normal toward -u; periodic wrap is used at the borders
    const n = 8, h = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = i / n;
    const s = heightSlope(h, n, 3, 3, 0.1, 1, 1, [0, 0]);
    expect(s[0]).toBeCloseTo(-0.1, 6);
    expect(s[1]).toBeCloseTo(0, 6);
    expect(heightSlope(h, n, 0, 3, 0.1, 1, 1, [0, 0])[0]).toBeGreaterThan(0); // wraps to the high end
  });

  it('albedo-only generation skips the normal map; async generation matches sync', async () => {
    const a = generateAtlasPixels(SIZE, false);
    expect(a.normal).toBeNull();
    expect(same(a.albedo, px.albedo)).toBe(true);
    const progress: number[] = [];
    const b = await generateAtlasPixelsAsync(SIZE, true, (f) => progress.push(f));
    expect(same(b.albedo, px.albedo)).toBe(true);
    expect(same(b.normal as Uint8Array, px.normal as Uint8Array)).toBe(true);
    expect(progress.length).toBe(TILE_COUNT);
    expect(progress[progress.length - 1]).toBe(1);
  });
});

describe('mip chain (bleed-free by construction)', () => {
  it('has every level down to 1x1 and averages sRGB in linear light', () => {
    const img = new Uint8Array(2 * 2 * 4);
    img.set([255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255]);
    const chain = buildMipChain(img, 2, true);
    expect(chain.length).toBe(2);
    expect(chain[0]).toBe(img);
    expect(chain[1][0]).toBe(188);          // linear 0.5 -> sRGB 188, not 128
    expect(chain[1][3]).toBe(128);          // alpha is averaged linearly
    expect(buildMipChain(img, 2, false)[1][0]).toBe(128);
    expect(buildMipChain(px.albedo, SIZE, true).length).toBe(Math.log2(SIZE) + 1);
  });

  it('no mip level up to log2(cellPx) mixes two cells', () => {
    // paint every cell a distinct flat colour: any blending across cells would create a new value
    const img = new Uint8Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const t = Math.floor(x / L.cellPx) + 4 * Math.floor(y / L.cellPx);
      img.set([t * 16, 255 - t * 16, (t * 37) % 256, 255], (y * SIZE + x) * 4);
    }
    const chain = buildMipChain(img, SIZE, false);
    for (let k = 1; k <= Math.log2(L.cellPx); k++) {
      const n = SIZE >> k, cell = L.cellPx >> k;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const t = Math.floor(x / cell) + 4 * Math.floor(y / cell);
        expect(chain[k][(y * n + x) * 4]).toBe(t * 16);
        expect(chain[k][(y * n + x) * 4 + 1]).toBe(255 - t * 16);
      }
    }
  });

  it('bilinear and (clamped) anisotropic taps from anywhere in the interior stay inside the cell', () => {
    for (const size of [1024, 2048]) {
      const lay = atlasLayout(size);
      const major = 2 ** lay.maxLod;                 // the shader clamps the long gradient to this many texels
      expect(major).toBe(2 * lay.gutterPx);
      // N-tap anisotropic filtering: N taps spread along the major axis, each a bilinear tap at level log2(major / N)
      for (const N of [1, 2, 4, 8, 16]) {
        const block = major / N;                     // base pixels per texel at that level
        const reach = (major / 2) * (1 - 1 / N);     // offset of the outermost tap
        // sample positions p in the interior, in cell-local base pixels (fract() never reaches the far edge)
        for (let p = lay.gutterPx; p < lay.gutterPx + lay.innerPx; p += 0.25) {
          for (const x of [p - reach, p + reach]) {
            const c = x / block - 0.5;               // continuous texel coordinate
            const lo = Math.floor(c), w = c - lo;    // taps texel lo (weight 1-w) and lo+1 (weight w)
            expect(lo * block).toBeGreaterThanOrEqual(0);
            if (w > 0) expect((lo + 2) * block).toBeLessThanOrEqual(lay.cellPx);
            else expect((lo + 1) * block).toBeLessThanOrEqual(lay.cellPx);
          }
        }
      }
    }
  });
});
