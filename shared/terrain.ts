// Terrain heightfield sampling shared by tools, server and client.
// Pure TypeScript: no Node, DOM or three.js imports. Types only from ./types.ts.
//
// Grid layout (see TerrainMeta in shared/types.ts): heights are stored at grid NODES. Node (col, row) sits at
//   x = originX + col * cellSize   (col 0 = west edge, x grows east)
//   z = originZ + row * cellSize   (row 0 = north edge, z grows south)
// and its game-space height is  y = minY + data[row * cols + col] * scale  (metres, y up, 0 at the zone spawn).
// Real-world elevation (metres, NAVD 88) = y + baseElevation.
import type { TerrainMeta } from './types.ts';

export type Vec3 = [number, number, number];

export class Heightfield {
  readonly meta: TerrainMeta;
  readonly data: Uint16Array;
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  /** Extent of the grid in zone-local metres (first to last node). */
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;

  constructor(meta: TerrainMeta, data: Uint16Array) {
    if (data.length !== meta.cols * meta.rows) {
      throw new Error(`terrain ${meta.zone}: expected ${meta.cols * meta.rows} samples, got ${data.length}`);
    }
    if (meta.cols < 2 || meta.rows < 2) throw new Error(`terrain ${meta.zone}: grid must be at least 2x2`);
    this.meta = meta;
    this.data = data;
    this.cols = meta.cols;
    this.rows = meta.rows;
    this.cellSize = meta.cellSize;
    this.minX = meta.originX;
    this.minZ = meta.originZ;
    this.maxX = meta.originX + (meta.cols - 1) * meta.cellSize;
    this.maxZ = meta.originZ + (meta.rows - 1) * meta.cellSize;
  }

  /** True when (x, z) lies inside the grid (heightAt clamps outside it). */
  contains(x: number, z: number): boolean {
    return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ;
  }

  /** Game-space height of node (col, row); indices are clamped to the grid. */
  nodeHeight(col: number, row: number): number {
    const c = col < 0 ? 0 : col >= this.cols ? this.cols - 1 : col;
    const r = row < 0 ? 0 : row >= this.rows ? this.rows - 1 : row;
    return this.meta.minY + this.data[r * this.cols + c] * this.meta.scale;
  }

  /** Bilinear game-space height (metres, y up) at zone-local (x, z). Clamped to the edge value outside the grid. */
  heightAt(x: number, z: number): number {
    const cols = this.cols, rows = this.rows;
    let fx = (x - this.meta.originX) / this.cellSize;
    let fz = (z - this.meta.originZ) / this.cellSize;
    if (!(fx > 0)) fx = 0; else if (fx > cols - 1) fx = cols - 1;   // !(a > 0) also catches NaN
    if (!(fz > 0)) fz = 0; else if (fz > rows - 1) fz = rows - 1;
    let c0 = Math.floor(fx), r0 = Math.floor(fz);
    if (c0 > cols - 2) c0 = cols - 2;
    if (r0 > rows - 2) r0 = rows - 2;
    const tx = fx - c0, tz = fz - r0;
    const d = this.data, i = r0 * cols + c0;
    const top = d[i] + (d[i + 1] - d[i]) * tx;
    const bot = d[i + cols] + (d[i + cols + 1] - d[i + cols]) * tx;
    return this.meta.minY + (top + (bot - top) * tz) * this.meta.scale;
  }

  /** Real-world elevation in metres above the vertical datum (NAVD 88) at (x, z). */
  elevationAt(x: number, z: number): number {
    return this.heightAt(x, z) + this.meta.baseElevation;
  }

  /**
   * Terrain gradient [dy/dx, dy/dz] (metres per metre) by central differences over one cell
   * (step defaults to cellSize / 2 either side), so it is continuous across cell borders.
   */
  gradientAt(x: number, z: number, step: number = this.cellSize / 2): [number, number] {
    const gx = (this.heightAt(x + step, z) - this.heightAt(x - step, z)) / (2 * step);
    const gz = (this.heightAt(x, z + step) - this.heightAt(x, z - step)) / (2 * step);
    return [gx, gz];
  }

  /** Unit surface normal [nx, ny, nz] (ny > 0). Flat ground => [0, 1, 0]. */
  normalAt(x: number, z: number, step?: number): Vec3 {
    const [gx, gz] = this.gradientAt(x, z, step);
    const inv = 1 / Math.hypot(gx, 1, gz);
    return [-gx * inv, inv, -gz * inv];
  }

  /** Steepness as rise over run (0 = flat, 1 = 45 degrees). Use Math.atan(slope) for radians. */
  slopeAt(x: number, z: number, step?: number): number {
    const [gx, gz] = this.gradientAt(x, z, step);
    return Math.hypot(gx, gz);
  }

  /**
   * Heights along the straight segment (x0, z0) -> (x1, z1), both ends included.
   * Returns [x, y, z] points spaced at most `maxStep` metres apart (default: cellSize); always >= 2 points.
   */
  sampleLine(x0: number, z0: number, x1: number, z1: number, maxStep: number = this.cellSize): Vec3[] {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.ceil(len / (maxStep > 0 ? maxStep : this.cellSize)));
    const out: Vec3[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      out.push([x, this.heightAt(x, z), z]);
    }
    return out;
  }

  /** Lowest and highest height over a set of [x, z] points (e.g. a building footprint). */
  rangeOver(points: ReadonlyArray<readonly [number, number]>): { min: number; max: number } {
    let min = Infinity, max = -Infinity;
    for (const p of points) {
      const y = this.heightAt(p[0], p[1]);
      if (y < min) min = y;
      if (y > max) max = y;
    }
    return { min, max };
  }
}

/**
 * Decode the published binary (TerrainMeta.file; little-endian uint16, row-major, rows north -> south,
 * columns west -> east) into a Heightfield. Accepts the ArrayBuffer from fetch() or a Node Buffer / Uint8Array.
 */
export function decodeTerrain(meta: TerrainMeta, bin: ArrayBuffer | ArrayBufferView): Heightfield {
  if (meta.encoding !== 'u16le') throw new Error(`terrain ${meta.zone}: unsupported encoding ${meta.encoding}`);
  const bytes = bin instanceof ArrayBuffer
    ? new Uint8Array(bin)
    : new Uint8Array(bin.buffer, bin.byteOffset, bin.byteLength);
  const n = meta.cols * meta.rows;
  if (bytes.byteLength !== n * 2) {
    throw new Error(`terrain ${meta.zone}: expected ${n * 2} bytes (${meta.cols} x ${meta.rows} x 2), got ${bytes.byteLength}`);
  }
  const data = new Uint16Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 2) data[i] = bytes[j] | (bytes[j + 1] << 8);
  return new Heightfield(meta, data);
}

/** Inverse of decodeTerrain: the bytes to publish for a Uint16Array of samples. */
export function encodeTerrain(data: Uint16Array): Uint8Array {
  const out = new Uint8Array(data.length * 2);
  for (let i = 0, j = 0; i < data.length; i++, j += 2) { out[j] = data[i] & 0xff; out[j + 1] = data[i] >> 8; }
  return out;
}
