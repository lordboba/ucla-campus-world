// The ground rasters' map tiles (tools/blender/procgen/ground_tiles.py -> client/public/world/tiles, the `tiles` entry
// of ucla.ground.json) and the game's reading of them (world/groundTiles.ts): the tiles match their source raster
// (this fails when ground_classes.py rewrote a raster and ground_tiles.py was not rerun), cover it exactly, and each
// paving material is fetched where the tiles use it.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { downloadPriority } from '../../src/world/downloadQueue.ts';
import { FLOOR_FALLBACKS, floorMaterialSpots, scaledGrid, tileSpot, validRaster, type GroundTileSet, type TileRaster } from '../../src/world/groundTiles.ts';

const WORLD = fileURLToPath(new URL('../../public/world/', import.meta.url));
const ground = JSON.parse(readFileSync(`${WORLD}ucla.ground.json`, 'utf8')) as { x0: number; z0: number; w: number; h: number; file: string; classes: { sdf: string }; tiles: GroundTileSet };
const floorsJson = JSON.parse(readFileSync(`${WORLD}ucla.floors.json`, 'utf8')) as { file: string; legend: string[]; areaM2: Record<string, number> };
const tiles = ground.tiles;
const rasters = Object.entries(tiles.rasters) as [string, TileRaster][];

/** Width x height of a WebP file, from its header (VP8 / VP8L / VP8X). */
function webpSize(file: string): [number, number] {
  const b = readFileSync(file), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
  const u24 = (o: number): number => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  if (kind === 'VP8X') return [1 + u24(24), 1 + u24(27)];
  if (kind === 'VP8L') { const x = v.getUint32(21, true); return [1 + (x & 0x3fff), 1 + ((x >> 14) & 0x3fff)]; }
  return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff]; // 'VP8 '
}

/** SHA-1 of a file, hex (Web Crypto: no @types/node in the client). */
async function sha1(file: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', readFileSync(file) as Uint8Array<ArrayBuffer>));
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('');
}

describe('published ground tiles', () => {
  it('tile the class distance field and the paving index', () => {
    expect(Object.keys(tiles.rasters).sort()).toEqual(['floors', 'sdf']);
    expect(tiles.rasters.sdf!.src).toBe(ground.classes.sdf);
    expect(tiles.rasters.floors!.src).toBe(floorsJson.file);
  });

  for (const [name, r] of rasters) {
    it(`${name}: cut from the current ${r.src} (rerun tools/blender/procgen/ground_tiles.py after changing it)`, async () => {
      expect(await sha1(`${WORLD}${r.src}`)).toBe(r.sha1);
      expect(webpSize(`${WORLD}${r.src}`)).toEqual(r.px);
    });

    it(`${name}: the grid covers the raster exactly and every tile file has its cell's size`, () => {
      expect(validRaster(r, tiles.grid)).toBe(true);
      const empty = new Set(r.empty.map(([c, w]) => `${c}_${w}`));
      for (let row = 0; row < tiles.grid[1]; row++) {
        for (let c = 0; c < tiles.grid[0]; c++) {
          const file = `${WORLD}${r.dir}/${c}_${row}.webp`;
          if (empty.has(`${c}_${row}`)) { expect(existsSync(file)).toBe(false); continue; }
          expect(webpSize(file)).toEqual([r.cols[c + 1] - r.cols[c], r.rows[row + 1] - r.rows[row]]);
        }
      }
      if (r.preview) expect(webpSize(`${WORLD}${r.preview.file}`)).toEqual(r.preview.px);
    });
  }

  it('every point of the ground rectangle lies in the spot of the tile that covers it', () => {
    const r = tiles.rasters.sdf!;
    for (let k = 0; k < 200; k++) {
      const x = ground.x0 + ((k * 0.6180339) % 1) * ground.w, z = ground.z0 + ((k * 0.4142136) % 1) * ground.h;
      const c = r.cols.findIndex((v, i) => i < tiles.grid[0] && x < ground.x0 + (r.cols[i + 1] / r.px[0]) * ground.w);
      const row = r.rows.findIndex((v, i) => i < tiles.grid[1] && z < ground.z0 + (r.rows[i + 1] / r.px[1]) * ground.h);
      expect(downloadPriority(tileSpot(r, ground, c, row, 'ucla'), { zone: 'ucla', x, z })).toBeLessThan(1e-6); // (a corner sits on the circle)
    }
  });

  it('drawn down (phone preset, GPU limit): the scaled tiles still cover the texture edge to edge, none empty', () => {
    for (const [, r] of rasters) {
      for (const k of [2048 / 4608, 4096 / 4608, 0.37]) {
        const g = scaledGrid(r, k);
        expect(g.cols[0]).toBe(0); expect(g.rows[0]).toBe(0);
        expect(g.cols[tiles.grid[0]]).toBe(g.w); expect(g.rows[tiles.grid[1]]).toBe(g.h);
        for (let i = 0; i < tiles.grid[0]; i++) expect(g.cols[i + 1] - g.cols[i]).toBeGreaterThan(0);
        for (let i = 0; i < tiles.grid[1]; i++) expect(g.rows[i + 1] - g.rows[i]).toBeGreaterThan(0);
        expect(Math.max(g.w, g.h)).toBeLessThanOrEqual(Math.ceil(Math.max(...r.px) * k));
      }
    }
  });

  it('a broken entry is not used (the game falls back to the single file)', () => {
    const r = tiles.rasters.sdf!;
    expect(validRaster({ ...r, cols: r.cols.slice(1) }, tiles.grid)).toBe(false);
    expect(validRaster({ ...r, px: [r.px[0] + 1, r.px[1]] }, tiles.grid)).toBe(false);
    expect(validRaster(undefined, tiles.grid)).toBe(false);
  });
});

describe('floorMaterialSpots', () => {
  const ft = { raster: tiles.rasters.floors!, grid: tiles.grid, rect: ground, zone: 'ucla' as const };
  const where = floorMaterialSpots(floorsJson.legend.length, ft);

  it("fetches the shader's fallback pavings wherever the player is, the rest where the tiles use them", () => {
    expect(where[0]).toBeNull();
    for (const k of FLOOR_FALLBACKS) expect(where[k]).toBe('here');
    for (let k = 1; k < floorsJson.legend.length; k++) {
      if (FLOOR_FALLBACKS.includes(k)) continue;
      const laid = (floorsJson.areaM2[floorsJson.legend[k]] ?? 0) > 0;
      // a material laid nowhere on the campus is never fetched; one that is, from the tiles that use it
      if (!laid) expect(where[k]).toBeNull();
      else expect(Array.isArray(where[k]) && (where[k] as unknown[]).length > 0).toBe(true);
    }
  });

  it('without tiles every material is fetched (as before the tiles)', () => {
    const all = floorMaterialSpots(5, null);
    expect(all.slice(1)).toEqual(['here', 'here', 'here', 'here']);
  });
});
