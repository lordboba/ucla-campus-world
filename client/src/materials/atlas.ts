// Atlas layout + CPU pixel generation. Pure (typed arrays only; no DOM, no three.js) so it is unit-testable
// and could run in a worker. `atlasTextures.ts` wraps the result in THREE.DataTextures.
//
// MIP-SAFE PADDING SCHEME
// -----------------------
// The atlas is a 4 x 4 grid of square cells of `cellPx` (a power of two). Inside each cell the tile occupies
// the central `innerPx = cellPx - 2 * gutterPx` pixels; the surrounding gutter (`gutterPx = cellPx / 16`, also a
// power of two) is filled with the tile's OWN wrapped continuation. Because every tile is periodic, sampling
// with u in [0,1) mapped onto the inner square is seamless under bilinear filtering: the texel just past the
// right edge of the interior is column 0 again.
//
// Mip level k is a box filter over aligned 2^k blocks, and cells / gutters are aligned to powers of two, so a
// block of level k <= log2(cellPx) never straddles a cell boundary. A bilinear tap at level k reads the two
// blocks whose centres bracket the sample; for a sample inside the interior (>= gutterPx from the cell edge) both
// blocks lie inside the cell as long as 2^(k-1) <= gutterPx. Hence `maxLod = log2(gutterPx) + 1` is the
// highest level that can never pull in a neighbouring tile. The shader therefore
//   1. takes derivatives of the CONTINUOUS metre-space UV (never of fract()), so there is no seam line where
//      the tile wraps or where neighbouring pixels pick different tiles,
//   2. samples with textureGrad and scales both gradients so the longer one never exceeds 2^maxLod texels
//      (= 2 * gutterPx): the selected level is then <= maxLod and anisotropic taps, which spread along the long
//      axis, stay within +-gutterPx of the sample, i.e. inside the wrapped gutter,
//   3. cross-fades to the tile's average colour / roughness (uniform arrays, computed here) over the last
//      two octaves before that limit, so far-away or grazing surfaces converge to a flat colour instead of
//      shimmering (the clamped filter would under-sample) or bleeding.

import { TILE_COUNT, TILES, createTileSample, sampleTile } from './tiles.ts';

export const ATLAS_CELLS = 4;

export interface AtlasLayout {
  /** Atlas edge length in pixels (power of two). */
  size: number;
  cells: number;
  cellPx: number;
  gutterPx: number;
  innerPx: number;
  /** Highest mip level that is free of cross-tile bleeding: log2(gutterPx) + 1. */
  maxLod: number;
}

export function atlasLayout(size: number): AtlasLayout {
  if (!Number.isInteger(size) || size < 64 || size > 8192 || (size & (size - 1)) !== 0) throw new Error(`atlas size must be a power of two in 64..8192, got ${size}`);
  const cellPx = size / ATLAS_CELLS;
  const gutterPx = cellPx / 16;
  return { size, cells: ATLAS_CELLS, cellPx, gutterPx, innerPx: cellPx - 2 * gutterPx, maxLod: Math.log2(gutterPx) + 1 };
}

/** Atlas size for a quality preset: 1024 on phones, 2048 otherwise. */
export function atlasSizeForPreset(preset: 'phone' | 'laptop' | 'desktop'): number {
  return preset === 'phone' ? 1024 : 2048;
}

/**
 * Atlas UV (0..1, v = 0 at the first pixel row) of tile coordinate (u, v) of `tile`.
 * CPU mirror of the mapping in the shader (`campusSample`).
 */
export function atlasUV(layout: AtlasLayout, tile: number, u: number, v: number, out: [number, number] = [0, 0]): [number, number] {
  const cx = tile % layout.cells, cy = Math.floor(tile / layout.cells);
  const g = layout.gutterPx / layout.cellPx, inner = layout.innerPx / layout.cellPx;
  out[0] = (cx + g + (u - Math.floor(u)) * inner) / layout.cells;
  out[1] = (cy + g + (v - Math.floor(v)) * inner) / layout.cells;
  return out;
}

export interface AtlasPixels {
  layout: AtlasLayout;
  /** RGBA8, sRGB albedo with baked micro-occlusion; A = height. Row 0 is v = 0 (bottom). */
  albedo: Uint8Array;
  /** RGBA8, linear: RG = tangent-space normal xy (0.5 = flat), B = roughness, A = 255. Null when not requested. */
  normal: Uint8Array | null;
  /** Per-tile mean albedo in LINEAR colour space (TILE_COUNT * 3), for the far-distance fade. */
  avgColor: Float32Array;
  /** Per-tile mean roughness (TILE_COUNT). */
  avgRough: Float32Array;
  /** Per-tile world size in metres (TILE_COUNT * 2). */
  tileSize: Float32Array;
}

export function createAtlasPixels(size: number, withNormal: boolean): AtlasPixels {
  const layout = atlasLayout(size);
  const tileSize = new Float32Array(TILE_COUNT * 2);
  for (const t of TILES) { tileSize[t.id * 2] = t.sizeM[0]; tileSize[t.id * 2 + 1] = t.sizeM[1]; }
  const avgColor = new Float32Array(TILE_COUNT * 3).fill(0.5);
  const avgRough = new Float32Array(TILE_COUNT).fill(0.8);
  const albedo = new Uint8Array(size * size * 4);
  let normal: Uint8Array | null = null;
  if (withNormal) {
    normal = new Uint8Array(size * size * 4);
    for (let i = 0; i < normal.length; i += 4) { normal[i] = 128; normal[i + 1] = 128; normal[i + 2] = 204; normal[i + 3] = 255; }
  }
  return { layout, albedo, normal, avgColor, avgRough, tileSize };
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// Scratch buffers reused across tiles (sized for the largest interior seen).
let hBuf = new Float32Array(0);
let cBuf = new Uint8Array(0);
const sample = createTileSample();

/**
 * Normal (unnormalised z = 1) from a periodic height grid by central differences.
 * Exported for tests: returns the tangent-space slope pair [-dh/du, -dh/dv] in metres per metre.
 */
export function heightSlope(h: Float32Array, n: number, i: number, j: number, bumpM: number, sizeU: number, sizeV: number, out: [number, number]): [number, number] {
  const il = i === 0 ? n - 1 : i - 1, ir = i === n - 1 ? 0 : i + 1;
  const jd = j === 0 ? n - 1 : j - 1, ju = j === n - 1 ? 0 : j + 1;
  out[0] = -(h[j * n + ir] - h[j * n + il]) * bumpM / (2 * sizeU / n);
  out[1] = -(h[ju * n + i] - h[jd * n + i]) * bumpM / (2 * sizeV / n);
  return out;
}

/** Generate one tile (interior + wrapped gutter) into `px`. ~innerPx^2 evaluations of the tile function. */
export function generateTile(px: AtlasPixels, tile: number): void {
  const { layout } = px;
  const n = layout.innerPx, g = layout.gutterPx, size = layout.size;
  const def = TILES[tile];
  if (hBuf.length < n * n) { hBuf = new Float32Array(n * n); cBuf = new Uint8Array(n * n * 4); }
  let ar = 0, ag = 0, ab = 0, arough = 0;
  for (let j = 0; j < n; j++) {
    const v = (j + 0.5) / n;
    for (let i = 0; i < n; i++) {
      sampleTile(tile, (i + 0.5) / n, v, sample);
      const k = j * n + i;
      hBuf[k] = sample.h;
      const occ = 1 - def.cavity * (1 - sample.h) * (1 - sample.h);
      const r = sample.r * occ, gg = sample.g * occ, b = sample.b * occ;
      cBuf[k * 4] = Math.round(r * 255); cBuf[k * 4 + 1] = Math.round(gg * 255); cBuf[k * 4 + 2] = Math.round(b * 255);
      cBuf[k * 4 + 3] = Math.round(sample.rough * 255);
      ar += srgbToLinear(r); ag += srgbToLinear(gg); ab += srgbToLinear(b); arough += sample.rough;
    }
  }
  const inv = 1 / (n * n);
  px.avgColor[tile * 3] = ar * inv; px.avgColor[tile * 3 + 1] = ag * inv; px.avgColor[tile * 3 + 2] = ab * inv;
  px.avgRough[tile] = arough * inv;

  const x0 = (tile % layout.cells) * layout.cellPx, y0 = Math.floor(tile / layout.cells) * layout.cellPx;
  const slope: [number, number] = [0, 0];
  for (let cy = 0; cy < layout.cellPx; cy++) {
    let j = (cy - g) % n; if (j < 0) j += n;
    for (let cx = 0; cx < layout.cellPx; cx++) {
      let i = (cx - g) % n; if (i < 0) i += n;
      const k = j * n + i;
      const o = ((y0 + cy) * size + x0 + cx) * 4;
      px.albedo[o] = cBuf[k * 4]; px.albedo[o + 1] = cBuf[k * 4 + 1]; px.albedo[o + 2] = cBuf[k * 4 + 2];
      px.albedo[o + 3] = Math.round(hBuf[k] * 255);
      if (px.normal) {
        heightSlope(hBuf, n, i, j, def.bumpM, def.sizeM[0], def.sizeM[1], slope);
        const il = 1 / Math.sqrt(slope[0] * slope[0] + slope[1] * slope[1] + 1);
        px.normal[o] = Math.round((slope[0] * il * 0.5 + 0.5) * 255);
        px.normal[o + 1] = Math.round((slope[1] * il * 0.5 + 0.5) * 255);
        px.normal[o + 2] = cBuf[k * 4 + 3];
        px.normal[o + 3] = 255;
      }
    }
  }
}

/** Generate the whole atlas synchronously (see `generateAtlasPixelsAsync` to spread it over frames). */
export function generateAtlasPixels(size: number, withNormal = true): AtlasPixels {
  const px = createAtlasPixels(size, withNormal);
  for (let t = 0; t < TILE_COUNT; t++) generateTile(px, t);
  return px;
}

/**
 * Same result as `generateAtlasPixels`, but yields to the event loop between tiles so a loading screen stays
 * responsive. `onProgress` receives 0..1.
 */
export async function generateAtlasPixelsAsync(size: number, withNormal = true, onProgress?: (f: number) => void): Promise<AtlasPixels> {
  const px = createAtlasPixels(size, withNormal);
  for (let t = 0; t < TILE_COUNT; t++) {
    generateTile(px, t);
    onProgress?.((t + 1) / TILE_COUNT);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return px;
}

// sRGB <-> linear lookup tables for gamma-correct mip generation.
let decodeLut: Float32Array | null = null;
let encodeLut: Uint8Array | null = null;
const ENCODE_N = 4096;
function luts(): { dec: Float32Array; enc: Uint8Array } {
  if (!decodeLut || !encodeLut) {
    decodeLut = new Float32Array(256);
    for (let i = 0; i < 256; i++) decodeLut[i] = srgbToLinear(i / 255);
    encodeLut = new Uint8Array(ENCODE_N + 1);
    for (let i = 0; i <= ENCODE_N; i++) {
      const c = i / ENCODE_N;
      encodeLut[i] = Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
    }
  }
  return { dec: decodeLut, enc: encodeLut };
}

/**
 * Full mip chain of a square RGBA8 image by aligned 2 x 2 box filtering: element 0 is `base` itself, the last
 * is 1 x 1. With `srgb` the RGB channels are averaged in linear light (alpha always linearly).
 *
 * The atlas builds its own mips instead of relying on gl.generateMipmap because the bleed-free guarantee
 * (see the header) needs an ALIGNED box filter, and because drivers differ on whether sRGB textures are
 * averaged in linear light: the far-distance fade target (`avgColor`) is a linear mean and must match.
 */
export function buildMipChain(base: Uint8Array, size: number, srgb: boolean): Uint8Array[] {
  const { dec, enc } = luts();
  const out: Uint8Array[] = [base];
  let src = base, n = size;
  while (n > 1) {
    const m = n >> 1;
    const dst = new Uint8Array(m * m * 4);
    for (let y = 0; y < m; y++) {
      const r0 = (2 * y) * n * 4, r1 = r0 + n * 4;
      for (let x = 0; x < m; x++) {
        const a = r0 + x * 8, b = a + 4, c = r1 + x * 8, d = c + 4, o = (y * m + x) * 4;
        if (srgb) {
          dst[o] = enc[((dec[src[a]] + dec[src[b]] + dec[src[c]] + dec[src[d]]) * (ENCODE_N / 4) + 0.5) | 0];
          dst[o + 1] = enc[((dec[src[a + 1]] + dec[src[b + 1]] + dec[src[c + 1]] + dec[src[d + 1]]) * (ENCODE_N / 4) + 0.5) | 0];
          dst[o + 2] = enc[((dec[src[a + 2]] + dec[src[b + 2]] + dec[src[c + 2]] + dec[src[d + 2]]) * (ENCODE_N / 4) + 0.5) | 0];
        } else {
          dst[o] = (src[a] + src[b] + src[c] + src[d] + 2) >> 2;
          dst[o + 1] = (src[a + 1] + src[b + 1] + src[c + 1] + src[d + 1] + 2) >> 2;
          dst[o + 2] = (src[a + 2] + src[b + 2] + src[c + 2] + src[d + 2] + 2) >> 2;
        }
        dst[o + 3] = (src[a + 3] + src[b + 3] + src[c + 3] + src[d + 3] + 2) >> 2;
      }
    }
    out.push(dst);
    src = dst; n = m;
  }
  return out;
}
