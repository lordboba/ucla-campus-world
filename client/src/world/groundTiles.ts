// Campus-wide ground rasters delivered as map tiles (tools/blender/procgen/ground_tiles.py), nearest first.
//
// The class distance field (5 MB) and the paving index (0.9 MB) cover the whole 2 x 2.3 km campus rectangle, so a
// player at the spawn point used to download Westwood's ground before seeing their own. Now each is ONE texture of
// the full size, created empty on the GPU, and filled in pieces as they arrive:
//   1. the preview (the whole raster at 1/6, ~110 KB), stretched over the texture, so far ground is roughly right;
//   2. every tile (an 8 x 8 grid of the rectangle) through the download queue (world/downloads.ts): the tiles
//      around the player first, then outwards over the rest of the campus, written into place on the GPU.
// The materials sample the same texture as before (same size, filters and colour space): nothing else changes.
// On the phone preset (and a GPU with a small texture limit) the texture is made smaller and each tile is decoded
// at its scaled size. GPU writes go in as each image arrives (attachTileRenderer); the mips are rebuilt in batches (flushTileUploads).

import * as THREE from 'three';
import type { ZoneId } from '../../../shared/types.ts';
import { queuedDownload, type DownloadSpot, type DownloadWhere } from './downloads.ts';

/** One raster's entry in ucla.ground.json `tiles.rasters` (written by ground_tiles.py). */
export interface TileRaster {
  src: string; sha1: string;
  /** Size of the source raster, px. */
  px: [number, number];
  /** Pixel boundaries of the grid's columns / rows (GRID + 1 each, from 0 to the raster's width / height). */
  cols: number[]; rows: number[];
  /** Directory of the tiles `<col>_<row>.webp`, relative to the world directory. */
  dir: string;
  /** Tiles with no file (all zero: the texture's start value already). */
  empty: [number, number][];
  preview?: { file: string; px: [number, number] };
  /** Index rasters (floors): the non-zero values of each tile, [row][col] (which paving materials it uses). */
  values?: number[][][];
}
export interface GroundTileSet { grid: [number, number]; rasters: { sdf?: TileRaster; floors?: TileRaster } }
/** The rectangle every raster covers (ucla.ground.json x0, z0, w, h). */
export interface GroundRect { x0: number; z0: number; w: number; h: number }

/** Pure: the ground a tile covers, as a circle round its rectangle (the download queue's spot). */
export function tileSpot(raster: Pick<TileRaster, 'px' | 'cols' | 'rows'>, rect: GroundRect, c: number, r: number, zone: ZoneId): DownloadSpot {
  const [W, H] = raster.px;
  const xa = rect.x0 + (raster.cols[c] / W) * rect.w, xb = rect.x0 + (raster.cols[c + 1] / W) * rect.w;
  const za = rect.z0 + (raster.rows[r] / H) * rect.h, zb = rect.z0 + (raster.rows[r + 1] / H) * rect.h;
  return { zone, x: (xa + xb) / 2, z: (za + zb) / 2, r: Math.hypot(xb - xa, zb - za) / 2 };
}

/** Pure: is the tile set usable (both rasters cut on a grid matching their size)? A broken entry falls back to the single files. */
export function validRaster(r: TileRaster | undefined, grid: readonly [number, number]): r is TileRaster {
  if (!r || !Array.isArray(r.cols) || !Array.isArray(r.rows) || !Array.isArray(r.px)) return false;
  if (r.cols.length !== grid[0] + 1 || r.rows.length !== grid[1] + 1) return false;
  return r.cols[0] === 0 && r.rows[0] === 0 && r.cols[grid[0]] === r.px[0] && r.rows[grid[1]] === r.px[1];
}

/** The paving the floor shader falls back to where the index reads 0 (a tile not in yet): concrete walk, road asphalt. */
export const FLOOR_FALLBACKS: readonly number[] = [1, 14];
/**
 * Pure: where each paving material (index into the legend) is needed, for the download queue: the tiles whose
 * `values` list it, 'here' for the fallbacks (needed everywhere until the tiles are in) and for every material when
 * there are no tiles; null for one laid nowhere (never fetched).
 */
export function floorMaterialSpots(count: number, tiles: { raster: TileRaster; grid: readonly [number, number]; rect: GroundRect; zone: ZoneId } | null): (DownloadWhere | null)[] {
  const out: (DownloadWhere | null)[] = new Array(count).fill(tiles ? null : 'here');
  const values = tiles?.raster.values;
  if (!tiles || !values) return out.fill('here');
  const spots: DownloadSpot[][] = Array.from({ length: count }, () => []);
  for (let r = 0; r < tiles.grid[1]; r++) {
    for (let c = 0; c < tiles.grid[0]; c++) {
      for (const k of values[r]?.[c] ?? []) if (k > 0 && k < count) spots[k].push(tileSpot(tiles.raster, tiles.rect, c, r, tiles.zone));
    }
  }
  for (let k = 1; k < count; k++) out[k] = FLOOR_FALLBACKS.includes(k) ? 'here' : spots[k].length ? spots[k] : null;
  out[0] = null;
  return out;
}

interface Upload { dst: THREE.DataTexture; image: ImageBitmap; x: number; y: number; done: () => void }
const uploads: Upload[] = [];
const scratch = new THREE.Texture();
const at = new THREE.Vector2();
/** GPU writes per frame (each a texSubImage2D of one tile into level 0). */
export const UPLOADS_PER_FRAME = 4;
/**
 * A texture's smaller mip levels are rebuilt at most this often (ms) while its tiles arrive, and once after the last.
 * Rebuilding them is a pass over the whole 3477 x 4096 texture: ~1 ms on a GPU, seconds on software rendering, so not
 * after every tile. Meanwhile the ground far off (drawn from those levels) shows a little longer what it showed.
 */
export const MIP_INTERVAL = 1000;
const mipsDue = new Map<THREE.DataTexture, number>();
/** Largest texture the renderer takes (from the GPU); a larger raster is drawn down to it (TiledOptions.maxSize). */
let maxTextureSize = 4096;
/** The game's renderer (Game, at start): tiles are written the moment they arrive, not at the next frame. */
let target: THREE.WebGLRenderer | null = null;
export function attachTileRenderer(renderer: THREE.WebGLRenderer): void {
  target = renderer;
  maxTextureSize = renderer.capabilities.maxTextureSize;
}

/** Has three allocated the texture on the GPU with all its levels (its first write did that)? Reads three's own records. */
function allocated(renderer: THREE.WebGLRenderer, tex: THREE.Texture): WebGLTexture | null {
  const p = renderer.properties.get(tex) as { __webglTexture?: WebGLTexture; __version?: number };
  return p.__webglTexture && p.__version === tex.version ? p.__webglTexture : null;
}

/** Write one arrived image into its texture (level 0; the first write allocates every level and builds the mips). */
function writeNow(renderer: THREE.WebGLRenderer, u: Upload): void {
  const mipsLater = u.dst.generateMipmaps && !!allocated(renderer, u.dst);
  if (mipsLater) u.dst.generateMipmaps = false;
  try {
    scratch.image = u.image;
    renderer.copyTextureToTexture(scratch, u.dst, null, at.set(u.x, u.y));
  } catch (err) { console.warn('[ground tiles] upload failed', err); }
  if (mipsLater) { u.dst.generateMipmaps = true; if (!mipsDue.has(u.dst)) mipsDue.set(u.dst, performance.now() + MIP_INTERVAL); }
  scratch.image = null;
  u.image.close();
  u.done();
}

/**
 * Game.tick: writes anything that arrived before the renderer was attached, and rebuilds the mips of the textures
 * written to (at most every MIP_INTERVAL while their tiles keep coming, and once after the last).
 */
export function flushTileUploads(renderer: THREE.WebGLRenderer): void {
  const now = performance.now();
  for (let n = 0; n < UPLOADS_PER_FRAME && uploads.length; n++) writeNow(renderer, uploads.shift()!);
  for (const [tex, due] of mipsDue) {
    if (now < due && uploads.some((u) => u.dst === tex)) continue;
    const gl = renderer.getContext(), t = allocated(renderer, tex);
    if (t) { renderer.state.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); renderer.state.unbindTexture(); }
    mipsDue.delete(tex);
  }
}

/**
 * Decode with the exact bytes (no premultiplied alpha, no colour management); optionally resized to w x h, by
 * nearest neighbour for an index map (`nearest`: no value is blended into another).
 */
async function decode(blob: Blob, w?: number, h?: number, nearest = false): Promise<ImageBitmap> {
  const opts: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
  if (w === undefined || h === undefined) return createImageBitmap(blob, opts);
  const bmp = await createImageBitmap(blob, { ...opts, resizeWidth: w, resizeHeight: h, resizeQuality: nearest ? 'pixelated' : 'medium' });
  if (bmp.width === w && bmp.height === h) return bmp;
  // a browser that ignores the resize options: resize on a canvas (opaque previews and index maps lose nothing there)
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = !nearest;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return createImageBitmap(cv, opts);
}

/** Pure: the texture's size and its grid's pixel boundaries for a raster drawn down by `k` (<= 1). */
export function scaledGrid(raster: Pick<TileRaster, 'px' | 'cols' | 'rows'>, k: number): { w: number; h: number; cols: number[]; rows: number[] } {
  const f = (v: number): number => Math.round(v * k);
  return { w: f(raster.px[0]), h: f(raster.px[1]), cols: raster.cols.map(f), rows: raster.rows.map(f) };
}

export interface TiledOptions {
  colorSpace: THREE.ColorSpace;
  /** 'linear': mipmapped and filtered (distance fields); 'nearest': exact texels, no mipmaps (index maps). */
  filter: 'linear' | 'nearest';
  anisotropy?: number;
  /** Longest side (px) the texture is made at (the graphics preset's cap); never above the GPU's own limit. */
  maxSize?: number;
}

/** A raster's texture, filled by its preview and then by its tiles, nearest to the player first. */
/** Every tiled texture made so far (tests, reports: groundTileProgress). */
const made: TiledTexture[] = [];
/** Per tiled raster: tiles written / in all, when the preview and each tile went in (ms since page load), for tests and reports. */
export function groundTileProgress(): { dir: string; loaded: number; total: number; previewAt: number; tilesAt: Record<string, number> }[] {
  return made.map((t) => ({ dir: t.dir, loaded: t.loaded, total: t.total, previewAt: t.previewAt, tilesAt: { ...t.tilesAt } }));
}

export class TiledTexture {
  readonly texture: THREE.DataTexture;
  /** Tiles written so far / in all (files only; empty tiles count as written). */
  loaded = 0;
  readonly total: number;
  readonly dir: string;
  /** When the preview / each tile ("c_r") went into the texture (performance.now()); -1 before. */
  previewAt = -1;
  readonly tilesAt: Record<string, number> = {};

  /**
   * `base`: the world directory URL ('world/').
   */
  static create(raster: TileRaster, grid: readonly [number, number], rect: GroundRect, zone: ZoneId, base: string, opts: TiledOptions): TiledTexture {
    return new TiledTexture(raster, grid, rect, zone, base, opts);
  }

  private constructor(raster: TileRaster, grid: readonly [number, number], rect: GroundRect, zone: ZoneId, base: string, opts: TiledOptions) {
    // drawn down to the preset's cap and the GPU's limit (each tile is decoded at its scaled size)
    const k = Math.min(1, Math.min(opts.maxSize ?? Infinity, maxTextureSize) / Math.max(raster.px[0], raster.px[1]));
    const sg = scaledGrid(raster, k), [W, H] = [sg.w, sg.h], nearest = opts.filter === 'nearest';
    // no pixels on the CPU at all: three allocates the storage (WebGL zero-fills it) and the writes below fill it
    const tex = new THREE.DataTexture(null, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.source.dataReady = false;
    tex.colorSpace = opts.colorSpace;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false;
    if (opts.filter === 'linear') {
      tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
      tex.anisotropy = opts.anisotropy ?? 8;
    } else {
      tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false;
    }
    tex.needsUpdate = true;
    this.texture = tex;
    this.dir = raster.dir;
    made.push(this);
    const empty = new Set(raster.empty.map(([c, r]) => `${c}_${r}`));
    this.total = grid[0] * grid[1];
    this.loaded = empty.size;
    const write = (image: ImageBitmap, x: number, y: number): Promise<void> => new Promise((done) => {
      const u: Upload = { dst: tex, image, x, y, done };
      if (target) writeNow(target, u); else uploads.push(u);
    });
    // the preview goes in before any tile (it covers everything); its download is queued first, at distance 0
    const whole: DownloadSpot = { zone, x: rect.x0 + rect.w / 2, z: rect.z0 + rect.h / 2, r: 0 };
    const preview = raster.preview
      ? queuedDownload(base + raster.preview.file, { ...whole, r: Math.hypot(rect.w, rect.h) / 2 }, (res) => res.blob())
        .then((blob) => decode(blob, W, H)).then((bmp) => write(bmp, 0, 0)).then(() => { this.previewAt = performance.now(); })
        .catch((err) => console.warn(`[ground tiles] ${raster.dir} preview failed; tiles only`, err))
      : Promise.resolve();
    for (let r = 0; r < grid[1]; r++) {
      for (let c = 0; c < grid[0]; c++) {
        if (empty.has(`${c}_${r}`)) continue;
        const url = `${base}${raster.dir}/${c}_${r}.webp`;
        queuedDownload(url, tileSpot(raster, rect, c, r, zone), (res) => res.blob())
          .then(async (blob) => {
            const bmp = k < 1 ? await decode(blob, sg.cols[c + 1] - sg.cols[c], sg.rows[r + 1] - sg.rows[r], nearest) : await decode(blob);
            await preview;
            return write(bmp, sg.cols[c], sg.rows[r]);
          })
          .then(() => { this.loaded++; this.tilesAt[`${c}_${r}`] = performance.now(); })
          .catch((err) => console.warn(`[ground tiles] ${url} failed; that ground keeps its preview`, err));
      }
    }
  }
}
