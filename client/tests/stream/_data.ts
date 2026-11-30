// Real published data for the stream tests (read from client/public/world; `node:fs` is typed by the shim that
// tests/terrain/node-shim.d.ts and tests/landmarks-outdoor/node-shim.d.ts already declare).
import { readFileSync } from 'node:fs';
import type { TerrainFile, Zone } from '../../../shared/types.ts';
import { Heightfield, decodeTerrain } from '../../../shared/terrain.ts';

const WORLD = new URL('../../public/world/', import.meta.url);
const text = (f: string): string => new TextDecoder().decode(readFileSync(new URL(f, WORLD)));

let zoneCache: Zone | null = null, terrainCache: TerrainFile | null = null, hfCache: Heightfield | null = null;
export function uclaZone(): Zone { return (zoneCache ??= JSON.parse(text('ucla.json')) as Zone); }
export function uclaTerrain(): TerrainFile { return (terrainCache ??= JSON.parse(text('terrain-ucla.json')) as TerrainFile); }
export function uclaHeightfield(): Heightfield {
  if (!hfCache) {
    const bytes = readFileSync(new URL('terrain-ucla.bin', WORLD));
    hfCache = decodeTerrain(uclaTerrain().meta, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  }
  return hfCache;
}
