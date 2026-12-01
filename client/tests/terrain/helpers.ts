// Shared test fixtures: the real published UCLA terrain + zone data, and small synthetic heightfields.
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import type { Poi, PoiFile, TerrainFile, TerrainMeta, Zone } from '../../../shared/types.ts';
import { Heightfield } from '../../../shared/terrain.ts';
import { terrainFromFile } from '../../src/terrain/load.ts';
import type { MeshData } from '../../src/terrain/drape.ts';
import type { TerrainData } from '../../src/terrain/load.ts';

const WORLD = new URL('../../public/world/', import.meta.url);

export function readWorld(name: string): Uint8Array { return readFileSync(new URL(name, WORLD)); }
export function readWorldText(name: string): string { return new TextDecoder().decode(readWorld(name)); }

export function allFinite(a: ArrayLike<number>): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
}

/** Finite buffers of matching lengths, whole triangles, every index in range. */
export function expectValidMesh(m: MeshData): void {
  const n = m.positions.length / 3;
  expect(allFinite(m.positions) && allFinite(m.normals) && allFinite(m.uvs)).toBe(true);
  expect([m.normals.length, m.uvs.length, m.indices.length % 3]).toEqual([n * 3, n * 2, 0]);
  expect(Array.from(m.indices).every((i) => i < n)).toBe(true);
}

/** Byte-wise equality of two typed arrays' contents. */
export function sameBytes(a: ArrayBufferView, b: ArrayBufferView): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

let ucla: TerrainData | null = null;
export function uclaTerrain(): TerrainData {
  if (!ucla) {
    const file = JSON.parse(readWorldText('terrain-ucla.json')) as TerrainFile;
    ucla = terrainFromFile(file, readWorld('terrain-ucla.bin'));
  }
  return ucla;
}

let zone: Zone | null = null;
export function uclaZone(): Zone {
  zone ??= JSON.parse(readWorldText('ucla.json')) as Zone;
  return zone;
}

export function poi(id: string): Poi {
  const file = JSON.parse(readWorldText('pois.json')) as PoiFile;
  const p = file.pois.find((q) => q.id === id);
  if (!p) throw new Error(`poi ${id} not found`);
  return p;
}

/** Heightfield from a function, quantised to 1 cm like the published files. */
export function syntheticHeightfield(
  fn: (x: number, z: number) => number,
  { cols = 65, rows = 49, cellSize = 2.5, originX = -40, originZ = -30 }: Partial<{ cols: number; rows: number; cellSize: number; originX: number; originZ: number }> = {},
): Heightfield {
  const ys = new Float64Array(cols * rows);
  let min = Infinity, max = -Infinity;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const y = fn(originX + c * cellSize, originZ + r * cellSize);
    ys[r * cols + c] = y;
    if (y < min) min = y;
    if (y > max) max = y;
  }
  const data = new Uint16Array(cols * rows);
  for (let i = 0; i < data.length; i++) data[i] = Math.round((ys[i] - min) / 0.01);
  const meta: TerrainMeta = {
    zone: 'ucla', originX, originZ, cellSize, cols, rows, minY: min, maxY: max, scale: 0.01, encoding: 'u16le',
    file: 'world/terrain-test.bin', baseElevation: 100, verticalDatum: 'test', source: 'synthetic', attribution: '',
  };
  return new Heightfield(meta, data);
}

/**
 * How far a draped mesh strays from the ground: for six points inside every triangle, |interpolated y - offset -
 * heightAt|. Returns the mean, the 95th percentile and the maximum.
 */
export function drapeError(m: MeshData, hf: Heightfield, offset: number): { mean: number; p95: number; max: number; samples: number } {
  const errs: number[] = [];
  const p = m.positions, ix = m.indices;
  const bary = [[1 / 3, 1 / 3], [0.5, 0.5], [0.5, 0], [0, 0.5], [0.2, 0.6], [0.6, 0.2]];
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
    for (const [u, v] of bary) {
      const w = 1 - u - v;
      const x = p[a] * w + p[b] * u + p[c] * v, y = p[a + 1] * w + p[b + 1] * u + p[c + 1] * v, z = p[a + 2] * w + p[b + 2] * u + p[c + 2] * v;
      errs.push(Math.abs(y - offset - hf.heightAt(x, z)));
    }
  }
  errs.sort((x, y) => x - y);
  const sum = errs.reduce((s, e) => s + e, 0);
  return { mean: sum / Math.max(1, errs.length), p95: errs[Math.floor(errs.length * 0.95)] ?? 0, max: errs[errs.length - 1] ?? 0, samples: errs.length };
}

/** Sum of the plan-view (xz) areas of a mesh's triangles, and whether every triangle faces up. */
export function planArea(m: MeshData): { area: number; allUp: boolean } {
  let area = 0, allUp = true;
  const p = m.positions, ix = m.indices;
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
    const up = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);   // normal.y * 2A
    if (up < -1e-3) allUp = false;   // zero-area slivers (float32 rounding) are not 'down'
    area += Math.abs(up) / 2;
  }
  return { area, allUp };
}

export function ringArea(ring: ReadonlyArray<readonly [number, number]>): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s / 2);
}
