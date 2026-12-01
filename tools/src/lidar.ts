// The lidar terrain the game walks on (client/public/world/<zone>.terrain.json + .bin), sampled exactly like
// client/src/world/terrain.ts heightAt (two triangles per cell), plus the per-building base heights it publishes.
// (The game additionally grades the ground under its outdoor stair flights at load; that is not reproduced here.)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORLD_DIR } from './pois.ts';

export interface Lidar { heightAt(x: number, z: number): number; baseOf(id: string, at: [number, number]): number }

export function loadLidar(zone: string): Lidar | null {
  const metaFile = join(WORLD_DIR, `${zone}.terrain.json`);
  if (!existsSync(metaFile)) return null;
  const m = JSON.parse(readFileSync(metaFile, 'utf8')) as { file: string; cell: number; x0: number; z0: number; nx: number; nz: number; scale: number; bases?: Record<string, number> };
  const bytes = readFileSync(join(WORLD_DIR, m.file));
  const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const h = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) h[k] = raw[k] * m.scale;
  const heightAt = (x: number, z: number): number => {
    let fx = (x - m.x0) / m.cell, fz = (z - m.z0) / m.cell;
    fx = Math.max(0, Math.min(m.nx - 1, fx)); fz = Math.max(0, Math.min(m.nz - 1, fz));
    let i = Math.floor(fx), j = Math.floor(fz);
    if (i >= m.nx - 1) i = m.nx - 2;
    if (j >= m.nz - 1) j = m.nz - 2;
    const u = fx - i, v = fz - j, k = j * m.nx + i;
    const h00 = h[k], h10 = h[k + 1], h01 = h[k + m.nx], h11 = h[k + m.nx + 1];
    return u >= v ? h00 + u * (h10 - h00) + v * (h11 - h10) : h00 + v * (h01 - h00) + u * (h11 - h01);
  };
  return { heightAt, baseOf: (id, at) => m.bases?.[id] ?? heightAt(at[0], at[1]) };
}
