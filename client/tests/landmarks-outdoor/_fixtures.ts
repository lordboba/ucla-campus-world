// Loads the real published world data for the outdoor-landmark tests (node fs, no network).
import { readFileSync } from 'node:fs';
import type { Poi, PoiFile, TerrainFile } from '../../../shared/types.ts';
import { decodeTerrain, type Heightfield } from '../../../shared/terrain.ts';
import type { LandmarkInput } from '../../src/landmarks/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';

const WORLD = new URL('../../public/world/', import.meta.url);
const bytes = (f: string): Uint8Array => readFileSync(new URL(f, WORLD));
const text = (f: string): string => new TextDecoder().decode(bytes(f));

let pois: Poi[] | null = null;
export function uclaPois(): Poi[] {
  if (!pois) pois = (JSON.parse(text('pois.json')) as PoiFile).pois.filter((p) => p.zone === 'ucla');
  return pois;
}

let hf: Heightfield | null = null;
export function uclaTerrain(): Heightfield {
  if (!hf) {
    const tf = JSON.parse(text('terrain-ucla.json')) as TerrainFile;
    hf = decodeTerrain(tf.meta, bytes('terrain-ucla.bin'));
  }
  return hf;
}

export function input(quality: QualityPreset, ids?: string[]): LandmarkInput {
  const t = uclaTerrain();
  const all = uclaPois();
  return { quality, buildings: [], pois: ids ? all.filter((p) => ids.includes(p.id)) : all, groundAt: (x, z) => t.heightAt(x, z) };
}

export const QUALITIES: QualityPreset[] = ['phone', 'laptop', 'desktop'];
