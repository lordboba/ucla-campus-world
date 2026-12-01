// The UCLA lidar terrain file (world/<zone>.terrain.json + .bin) decoded like world/terrain.ts, for node scripts.
import { readFileSync } from 'node:fs';
import { Terrain, type TerrainMeta } from '../src/world/terrain.ts';

const WORLD = new URL('../public/world/', import.meta.url);

export function loadLidar(id: string): Terrain | null {
  try {
    const meta = JSON.parse(readFileSync(new URL(`${id}.terrain.json`, WORLD).pathname, 'utf8')) as TerrainMeta;
    const bytes = readFileSync(new URL(meta.file, WORLD).pathname);
    const raw = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const h = new Float32Array(raw.length);
    for (let k = 0; k < raw.length; k++) h[k] = raw[k] * meta.scale;
    return new Terrain(meta, h);
  } catch { return null; }
}
