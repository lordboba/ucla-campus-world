// Adversarial edge cases for the materials module: degenerate / out-of-range / non-finite inputs, determinism.
import { describe, expect, it } from 'vitest';
import {
  CampusMaterials, MaterialEnvironment, Tile, TILE_COUNT, WindowStyle, atlasLayout, atlasUV, bakeGroundAO, cellHash,
  facadeAttributes, facadeStyleFor, footprintWallSegments, generateAtlasPixels, generateAtlasPixelsAsync, intersectRoom,
  litAmount, sampleTile, createTileSample, tileHeight, windowCell, windowColumns, windowRows, windowSdf,
} from '../../src/materials/index.ts';
import { buildMipChain } from '../../src/materials/atlas.ts';
import { hash01, hashU32 } from '../../src/materials/noise.ts';
import { FRAGMENT_PARS, FRAGMENT_SURFACE } from '../../src/materials/shaders.ts';

const allFinite = (a: ArrayLike<number>): boolean => { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; };
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const SQUARE: [number, number][] = [[0, 0], [20, 0], [20, 10], [0, 10]];
const bld = { id: 'b1', kind: 'university', height: 12, levels: 3 };

describe('atlas edge cases', () => {
  it('rejects sizes that are not a power of two in range (including NaN and fractions)', () => {
    for (const bad of [0, -64, 32, 100, 96.5, NaN, Infinity, 16384]) expect(() => atlasLayout(bad), String(bad)).toThrow();
    expect(atlasLayout(64)).toMatchObject({ cellPx: 16, gutterPx: 1, innerPx: 14, maxLod: 1 });
  });

  it('atlasUV wraps negative and huge tile coordinates into the tile interior', () => {
    const L = atlasLayout(1024);
    for (const [u, v] of [[-0.25, -3.75], [1e6 + 0.5, -1e6 - 0.5], [0, 0], [0.999999, 0.999999], [-1e-9, 5]]) {
      for (let t = 0; t < TILE_COUNT; t++) {
        const [x, y] = atlasUV(L, t, u, v);
        const cx = t % 4, cy = Math.floor(t / 4), g = L.gutterPx / L.size;
        expect(x).toBeGreaterThanOrEqual(cx / 4 + g - 1e-12); expect(x).toBeLessThanOrEqual((cx + 1) / 4 - g + 1e-12);
        expect(y).toBeGreaterThanOrEqual(cy / 4 + g - 1e-12); expect(y).toBeLessThanOrEqual((cy + 1) / 4 - g + 1e-12);
      }
    }
    expect(atlasUV(L, 5, -0.25, 0)[0]).toBeCloseTo(atlasUV(L, 5, 0.75, 0)[0], 12);
  });

  it('generation is deterministic (two runs, sync and async, byte-identical) and never writes outside 0..255 / NaN averages', async () => {
    const a = generateAtlasPixels(64), b = generateAtlasPixels(64);
    expect(sameBytes(a.albedo, b.albedo)).toBe(true);
    expect(sameBytes(a.normal as Uint8Array, b.normal as Uint8Array)).toBe(true);
    const progress: number[] = [];
    const c = await generateAtlasPixelsAsync(64, true, (f) => progress.push(f));
    expect(sameBytes(a.albedo, c.albedo)).toBe(true);
    expect(progress.length).toBe(TILE_COUNT);
    expect(progress[progress.length - 1]).toBe(1);
    for (let i = 1; i < progress.length; i++) expect(progress[i]).toBeGreaterThan(progress[i - 1]);
    expect(allFinite(a.avgColor)).toBe(true); expect(allFinite(a.avgRough)).toBe(true);
    for (const v of a.avgColor) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    // the tiles are not all the same picture
    const means = new Set<string>();
    for (let t = 0; t < TILE_COUNT; t++) means.add(Array.from(a.avgColor.slice(t * 3, t * 3 + 3)).map((v) => v.toFixed(3)).join());
    expect(means.size).toBeGreaterThanOrEqual(14);
  });

  it('mip chain of a 1 x 1 and a 2 x 2 image', () => {
    const one = buildMipChain(new Uint8Array([10, 20, 30, 40]), 1, true);
    expect(one.length).toBe(1);
    const two = buildMipChain(new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255]), 2, false);
    expect(two.length).toBe(2);
    expect(Array.from(two[1])).toEqual([128, 128, 128, 128]);
  });

  it('tile functions survive far-away, negative and non-tile inputs', () => {
    const s = createTileSample();
    for (let t = 0; t < TILE_COUNT; t++) {
      for (const [u, v] of [[-7.3, 1234.56], [1e5 + 0.1, -1e5 - 0.9], [0, 0], [1, 1], [-0, 0.5]]) {
        sampleTile(t, u, v, s);
        for (const x of [s.h, s.r, s.g, s.b, s.rough]) { expect(Number.isFinite(x)).toBe(true); expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
      }
      // period 1 also holds far from the origin (within float error of the wrap)
      expect(tileHeight(t, 0.3 - 5, 0.7 + 9)).toBeCloseTo(tileHeight(t, 0.3, 0.7), 6);
    }
  });
});

describe('hash edge cases', () => {
  it('fractional, negative, huge and NaN inputs behave like their int32 truncation (as uint(int(x)) does for in-range values)', () => {
    expect(hashU32(3.9, -2.9, 0, 0)).toBe(hashU32(3, -2, 0, 0));
    expect(hashU32(NaN, 0, 0, 0)).toBe(hashU32(0, 0, 0, 0));
    for (const v of [-1, -1000, 65535, 2 ** 31 - 1]) {
      const h = hash01(v, -v, v, 3);
      expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(1);
      expect(h * 16777216).toBe(Math.floor(h * 16777216));       // 24-bit, exactly representable as a float32
      expect(Math.fround(h)).toBe(h);
    }
    expect(cellHash(-1, 0, 5, 1)).not.toBe(cellHash(1, 0, 5, 1));  // negative columns are distinct cells
  });
});

describe('window grid edge cases', () => {
  it('degenerate grids have no windows and no NaN', () => {
    for (const g of [
      { bay: 0, floorH: 3.5, wallH: 12, segLen: 20 }, { bay: -3, floorH: 3.5, wallH: 12, segLen: 20 },
      { bay: 3, floorH: 0, wallH: 12, segLen: 20 }, { bay: NaN, floorH: 3.5, wallH: 12, segLen: 20 },
      { bay: 3, floorH: 3.5, wallH: NaN, segLen: 20 }, { bay: 3, floorH: 3.5, wallH: 12, segLen: Infinity },
      { bay: 3, floorH: 3.5, wallH: 0, segLen: 0 },
    ]) {
      const c = windowCell(5, 2, g);
      expect(c.inGrid, JSON.stringify(g)).toBe(false);
      for (const v of [c.col, c.row, c.cols, c.rows, c.x, c.y]) expect(Number.isFinite(v), JSON.stringify(g)).toBe(true);
    }
    expect(windowColumns(20, 0)).toBe(0); expect(windowRows(12, -1)).toBe(0);
    expect(windowCell(NaN, 2, { bay: 3, floorH: 3.5, wallH: 12, segLen: 20 }).inGrid).toBe(false);
  });

  it('every in-grid point reports a cell-local position inside the cell; cells tile the grid area exactly', () => {
    const g = { bay: 3.1, floorH: 3.7, wallH: 23, segLen: 47.3 };
    const cols = windowColumns(g.segLen, g.bay), rows = windowRows(g.wallH, g.floorH);
    const seen = new Set<number>();
    for (let s = -1; s <= g.segLen + 1; s += 0.173) for (let v = -1; v <= g.wallH + 1; v += 0.191) {
      const c = windowCell(s, v, g);
      if (!c.inGrid) continue;
      expect(c.x).toBeGreaterThanOrEqual(0); expect(c.x).toBeLessThan(g.bay + 1e-9);
      expect(c.y).toBeGreaterThanOrEqual(0); expect(c.y).toBeLessThan(g.floorH + 1e-9);
      expect(s).toBeGreaterThanOrEqual(0.6 - 1e-9); expect(s).toBeLessThanOrEqual(g.segLen - 0.6 + 1e-9);   // WIN_EDGE margin
      expect(v).toBeLessThanOrEqual(g.wallH - 0.9 + 1e-9);                                                  // WIN_PARAPET
      seen.add(c.row * 1000 + c.col);
    }
    expect(seen.size).toBe(cols * rows);
  });

  it('sdf of a zero-size opening is never negative; lit amount is clamped for out-of-range night', () => {
    expect(windowSdf(0, 0, 0, 0, false)).toBeGreaterThanOrEqual(0);
    expect(windowSdf(0.1, 0.1, 0, 0, true)).toBeGreaterThan(0);
    for (const h of [0, 0.3, 0.999]) {
      expect(litAmount(h, -5)).toBe(0);
      expect(litAmount(h, 50)).toBe(1);
      expect(litAmount(h, 2)).toBeGreaterThanOrEqual(litAmount(h, 1));
    }
  });

  it('room intersection: start on an edge, zero depth, backwards ray stay finite and non-negative', () => {
    for (const [px, py, dx, dy, dz, D] of [[0, 0, -1, -1, 0.5, 4], [3, 3.5, 1, 1, 0.5, 4], [1, 1, 0.2, 0.1, 1, 0], [1, 1, 0.3, 0.3, -1, 4], [1, 1, 1e9, -1e9, 1e-9, 4]]) {
      const h = intersectRoom(px, py, dx, dy, dz, 3, 3.5, D);
      for (const v of [h.t, h.x, h.y, h.z]) expect(Number.isFinite(v)).toBe(true);
      expect(h.t).toBeGreaterThanOrEqual(0);
      expect(h.z).toBeGreaterThanOrEqual(0); expect(h.z).toBeLessThanOrEqual(D + 1e-6);
    }
  });
});

describe('facade edge cases', () => {
  it('empty / tiny / collinear / non-finite footprints give no walls instead of garbage', () => {
    expect(footprintWallSegments({ footprint: [], height: 10 })).toEqual([]);
    expect(footprintWallSegments({ footprint: [[0, 0], [5, 0]], height: 10 })).toEqual([]);
    expect(footprintWallSegments({ footprint: [[1, 1], [1, 1], [1, 1], [1, 1]], height: 10 })).toEqual([]);
    const nan = footprintWallSegments({ footprint: [[0, 0], [NaN, 0], [10, 10], [0, 10]], height: 10 });
    for (const s of nan) for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true);
    // a closed ring (first point repeated) does not produce a zero-length wall
    expect(footprintWallSegments({ footprint: [...SQUARE, SQUARE[0]], height: 10 }).length).toBe(4);
  });

  it('non-finite or inverted heights still give a finite, upright wall', () => {
    for (const b of [{ height: NaN }, { height: -5 }, { height: 0 }, { height: 3, minHeight: 9 }, { height: 10, minHeight: NaN }, { height: Infinity }]) {
      const segs = footprintWallSegments({ footprint: SQUARE, ...b }, 100);
      expect(segs.length).toBe(4);
      for (const s of segs) {
        if (b.height !== Infinity) { expect(Number.isFinite(s.y0)).toBe(true); expect(Number.isFinite(s.y1)).toBe(true); }
        expect(s.y1 - s.y0).toBeGreaterThanOrEqual(0.5);
        expect(s.y0).toBeGreaterThanOrEqual(100);
      }
    }
    expect(Number.isFinite(footprintWallSegments({ footprint: SQUARE, height: 10 }, NaN)[0].y0)).toBe(true);
  });

  it('facadeStyleFor never returns NaN for missing / zero / negative levels and heights', () => {
    for (const b of [{ levels: 0 }, { levels: -2 }, { levels: NaN }, { height: NaN }, { height: -3 }, { height: 0, levels: 0 }, { height: 400, levels: 1 }, { minHeight: NaN }]) {
      const s = facadeStyleFor({ ...bld, ...b } as typeof bld);
      for (const v of [s.bay, s.floorH, s.winW, s.winH, s.sill, s.seed, ...s.tint]) expect(Number.isFinite(v), JSON.stringify(b)).toBe(true);
      expect(s.floorH).toBeGreaterThanOrEqual(2.9); expect(s.floorH).toBeLessThanOrEqual(5.2);
    }
    // garbage colours and unknown kinds fall through to a default look
    const odd = facadeStyleFor({ id: '', kind: 'zeppelin-hangar', height: 12, levels: 3, color: 'not-a-colour', name: '' });
    expect(odd.wallTile).toBeGreaterThanOrEqual(0); expect(odd.wallTile).toBeLessThan(TILE_COUNT);
  });

  it('no walls -> empty buffers; zero-length and zero-height segments stay finite and carry no window grid', () => {
    const none = facadeAttributes(bld, []);
    expect(none.count).toBe(0); expect(none.index.length).toBe(0); expect(none.position.length).toBe(0);
    const f = facadeAttributes(bld, [
      { ax: 1, az: 1, bx: 1, bz: 1, y0: 0, y1: 10, nx: 1, nz: 0 },
      { ax: 0, az: 0, bx: 10, bz: 0, y0: 5, y1: 5, nx: 0, nz: -1 },
      { ax: 0, az: 0, bx: 10, bz: 0, y0: 5, y1: 2, nx: 0, nz: -1 },
    ]);
    for (const a of [f.position, f.normal, f.aUv, f.aSurf, f.aTint, f.aWinA, f.aWinB]) expect(allFinite(a)).toBe(true);
    expect(windowCell(0, 1, { bay: f.aWinA[0], floorH: f.aWinA[1], wallH: f.aWinA[2], segLen: f.aUv[3] }).inGrid).toBe(false);
    expect(f.aWinA[4 * 4 + 2]).toBe(0);
    expect(f.aWinA[8 * 4 + 2]).toBe(0);            // inverted wall: height clamped to 0, never negative
  });

  it('clamps style overrides the shader could not digest (zero bay, NaN, seed out of range, bad tile ids)', () => {
    const segs = footprintWallSegments({ footprint: SQUARE, height: 12 });
    const f = facadeAttributes(bld, segs, {
      bay: 0, floorH: NaN, winW: 7, winH: 2, sill: 0.8, seed: 99999.5, tint: [NaN, -1, 2] as [number, number, number],
      wallTile: 99 as never, trimTile: 3.5 as never, windowStyle: 17 as never,
    });
    for (const a of [f.aUv, f.aSurf, f.aTint, f.aWinA, f.aWinB]) expect(allFinite(a)).toBe(true);
    for (let v = 0; v < f.count; v++) {
      expect(f.aWinA[v * 4]).toBeGreaterThanOrEqual(0.5);           // bay
      expect(f.aWinA[v * 4 + 1]).toBeGreaterThanOrEqual(1.5);       // floor height
      const seed = f.aWinA[v * 4 + 3];
      expect(Number.isInteger(seed)).toBe(true); expect(seed).toBeGreaterThanOrEqual(0); expect(seed).toBeLessThan(65536);
      expect(f.aWinB[v * 4]).toBeLessThanOrEqual(1);
      expect(f.aWinB[v * 4 + 1] + f.aWinB[v * 4 + 2]).toBeLessThanOrEqual(1 + 1e-6);   // window stays inside its cell
      expect(f.aWinB[v * 4 + 3]).toBe(WindowStyle.None);
      expect(f.aSurf[v * 3]).toBe(Tile.White); expect(f.aSurf[v * 3 + 2]).toBe(-1);
      expect(Array.from(f.aTint.slice(v * 3, v * 3 + 3))).toEqual([1, 0, 2]);
    }
    // sane overrides pass through untouched
    const ok = facadeAttributes(bld, segs, { bay: 2.5, floorH: 4, winW: 0.5, winH: 0.4, sill: 0.3, seed: 200, windowStyle: WindowStyle.Curtain });
    expect([ok.aWinA[0], ok.aWinA[1], Math.floor(ok.aWinA[3] / 256), ok.aWinB[3]]).toEqual([2.5, 4, 200, WindowStyle.Curtain]);
  });

  it('a huge footprint keeps exact per-wall seeds and a monotone perimeter coordinate', () => {
    const ring: [number, number][] = [];
    for (let i = 0; i < 600; i++) { const a = (i / 600) * Math.PI * 2; ring.push([Math.cos(a) * 400, Math.sin(a) * 400]); }
    const segs = footprintWallSegments({ footprint: ring, height: 30 });
    const f = facadeAttributes(bld, segs);
    expect(segs.length).toBe(600);
    let prev = 0;
    for (let i = 0; i < segs.length; i++) {
      const lo = Math.min(Math.abs(f.aUv[i * 16]), Math.abs(f.aUv[(i * 4 + 1) * 4])), hi = Math.max(Math.abs(f.aUv[i * 16]), Math.abs(f.aUv[(i * 4 + 1) * 4]));
      expect(lo).toBeCloseTo(prev, 2); expect(hi).toBeGreaterThan(lo);
      prev = hi;
      expect(Number.isInteger(f.aWinA[i * 16 + 3])).toBe(true);
    }
    expect(prev).toBeCloseTo(2 * Math.PI * 400, -1);
  });
});

describe('bakeGroundAO edge cases', () => {
  it('empty mesh, out-of-range indices, NaN vertices and silly strengths never produce NaN or values outside [0, 1]', () => {
    expect(bakeGroundAO([], []).length).toBe(0);
    const pos = [0, 0, 0, 1, 0, 0, 1, 3, 0, NaN, 1, 1, 0, Infinity, 0, 0, -50, 0];
    const nrm = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1];
    for (const opts of [
      {}, { indices: [0, 1, 2, 3, 4, 99, -1, 0, 1] }, { groundStrength: 7, cornerStrength: 9 }, { groundStrength: -3 },
      { groundFalloff: 0 }, { groundFalloff: -1 }, { weldEpsilon: 0 }, { groundY: () => NaN }, { groundStrength: NaN },
    ]) {
      const ao = bakeGroundAO(pos, nrm, opts);
      expect(ao.length).toBe(6);
      for (const v of ao) { expect(Number.isFinite(v), JSON.stringify(opts)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    }
    // full strength at ground level is fully dark, not "invalid -> 1"
    expect(bakeGroundAO([0, 0, 0], [1, 0, 0], { groundStrength: 1, cornerStrength: 0 })[0]).toBe(0);
    // normals array shorter than positions must not throw
    expect(() => bakeGroundAO(pos, [0, 0, 1])).not.toThrow();
  });

  it('is deterministic and independent of a reused output array', () => {
    const segs = footprintWallSegments({ footprint: [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]], height: 9 });
    const w = facadeAttributes(bld, segs);
    const a = bakeGroundAO(w.position, w.normal, { indices: w.index });
    const out = new Float32Array(w.count).fill(123);
    const b = bakeGroundAO(w.position, w.normal, { indices: w.index, out });
    expect(Array.from(b)).toEqual(Array.from(a));
  });
});

describe('MaterialEnvironment edge cases', () => {
  it('ignores non-finite input instead of poisoning the uniforms', () => {
    const env = new MaterialEnvironment();
    env.update({ night: 0.4, wetness: 0.2, sunDir: { x: 0, y: 3, z: 4 }, skyZenith: { r: 0.1, g: 0.2, b: 0.3 } });
    env.update({ night: NaN, wetness: Infinity, sunDir: { x: NaN, y: 1, z: 0 }, skyZenith: { r: NaN, g: 0, b: 0 }, skyHorizon: { r: 1, g: Infinity, b: 0 } });
    env.update({ sunDir: { x: 0, y: 0, z: 0 } });
    expect(env.night).toBeCloseTo(0.4, 9); expect(env.wetness).toBeCloseTo(0.2, 9);
    expect(env.uniforms.uSunDir.value.toArray()).toEqual([0, 0.6, 0.8]);
    expect(env.uniforms.uSkyZenith.value.g).toBeCloseTo(0.2, 6);
    expect(Number.isFinite(env.uniforms.uSkyHorizon.value.g)).toBe(true);
    env.update({ night: -3, wetness: 9 });
    expect(env.night).toBe(0); expect(env.wetness).toBe(1);
    env.update({});
    expect(env.night).toBe(0);
  });

  it('updateFromSky normalises the light direction, clamps and survives a broken sky state', () => {
    const env = new MaterialEnvironment();
    env.updateFromSky({ daylight: 1.7, wetness: -2, lightDir: { x: 0, y: 30, z: 40 }, zenithColor: { r: -1, g: 0.5, b: 2 }, horizonColor: { r: 0.2, g: 0.2, b: 0.2 } });
    expect(env.night).toBe(0); expect(env.wetness).toBe(0);
    expect(env.uniforms.uSunDir.value.length()).toBeCloseTo(1, 9);
    expect(env.uniforms.uSkyZenith.value.r).toBe(0);                 // negative radiance clamped
    expect(env.uniforms.uSkyZenith.value.b).toBe(2);                 // HDR sky colours pass through
    env.updateFromSky({ daylight: NaN, wetness: NaN, lightDir: { x: 0, y: 0, z: 0 }, zenithColor: { r: NaN, g: NaN, b: NaN }, horizonColor: { r: NaN, g: 0, b: 0 } });
    expect(env.night).toBe(0); expect(env.wetness).toBe(0);
    expect(env.uniforms.uSunDir.value.length()).toBeCloseTo(1, 9);
    expect(env.uniforms.uSkyZenith.value.g).toBeCloseTo(0.5, 6);
    expect(env.uniforms.uSkyHorizon.value.r).toBeCloseTo(0.2, 6);
  });
});

describe('CampusMaterials edge cases (phone preset)', () => {
  const pixels = generateAtlasPixels(1024, false);

  it('rejects an atlas of the wrong size; clamps anisotropy and ground AO; dispose is idempotent', () => {
    expect(() => new CampusMaterials({ preset: 'phone', pixels: generateAtlasPixels(64, false) })).toThrow(/atlas/);
    for (const maxAnisotropy of [0, -4, NaN, 1, 16]) {
      const m = new CampusMaterials({ preset: 'phone', pixels, maxAnisotropy });
      expect(m.albedo.anisotropy).toBeGreaterThanOrEqual(1); expect(m.albedo.anisotropy).toBeLessThanOrEqual(2);
      m.dispose();
    }
    const m = new CampusMaterials({ preset: 'phone', pixels, groundAO: 5 });
    const uniforms: Record<string, { value: unknown }> = {};
    const shader = { uniforms, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>' };
    (m.building.onBeforeCompile as unknown as (s: typeof shader) => void)(shader);
    expect(uniforms.uGroundAO.value).toBe(1);
    m.setGroundAO(NaN); expect(uniforms.uGroundAO.value).toBe(1);
    m.setGroundAO(-2); expect(uniforms.uGroundAO.value).toBe(0);
    // both materials and the environment reference the very same uniform objects
    const u2: Record<string, { value: unknown }> = {};
    (m.surface.onBeforeCompile as unknown as (s: typeof shader) => void)({ ...shader, uniforms: u2 });
    for (const k of ['uAtlas', 'uTileSize', 'uTileAvg', 'uGroundAO', 'uNight', 'uWetness', 'uSunDir', 'uSkyZenith', 'uSkyHorizon']) expect(u2[k], k).toBe(uniforms[k]);
    expect(u2.uNight).toBe(m.env.uniforms.uNight);
    // the two materials compile to different programs, and differ from another preset's
    expect(m.building.customProgramCacheKey()).not.toBe(m.surface.customProgramCacheKey());
    m.dispose();
    expect(() => m.dispose()).not.toThrow();
  });

  it('two instances can share one MaterialEnvironment', () => {
    const env = new MaterialEnvironment();
    const a = new CampusMaterials({ preset: 'phone', pixels, environment: env });
    const b = new CampusMaterials({ preset: 'phone', pixels, environment: env });
    expect(a.env).toBe(b.env);
    a.dispose(); b.dispose();
  });
});

describe('shader source guards', () => {
  it('tile ids are clamped before indexing the 16-entry uniform arrays; the hash mirrors the CPU constants', () => {
    expect(FRAGMENT_PARS).toContain('clamp(int(tile + 0.5), 0, 15)');
    expect(FRAGMENT_SURFACE).not.toMatch(/uTile(Avg|Rough|Size)\[int\(/);       // no unclamped float -> index conversions
    for (const c of ['0x9E3779B1u', '0x85EBCA77u', '0xC2B2AE3Du', '0x27D4EB2Fu', '0x2C1B3C6Du', '0x297A2D39u']) expect(FRAGMENT_PARS).toContain(c);
    expect(FRAGMENT_PARS).toContain('uTileSize[16]');
    expect(TILE_COUNT).toBe(16);
  });
});
