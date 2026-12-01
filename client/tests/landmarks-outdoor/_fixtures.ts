import { expect } from 'vitest';
import type * as THREE from 'three';
// Loads the real published world data for the outdoor-landmark tests (node fs, no network).
import { readFileSync } from 'node:fs';
import type { Poi, PoiFile, TerrainFile } from '../../../shared/types.ts';
import { decodeTerrain, type Heightfield } from '../../../shared/terrain.ts';
import type { LandmarkInput, LandmarkModel } from '../../src/landmarks/types.ts';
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

function nonFiniteVertices(m: LandmarkModel): number {
  let bad = 0;
  for (const root of [m.group, m.lowGroup]) root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    const pa = g?.getAttribute('position');
    if (pa) for (let i = 0; i < pa.array.length; i++) if (!Number.isFinite(pa.array[i]!)) bad++;
    const im = o as THREE.InstancedMesh;
    if (im.isInstancedMesh) for (let i = 0; i < im.instanceMatrix.array.length; i++) if (!Number.isFinite(im.instanceMatrix.array[i]!)) bad++;
    for (const v of [o.position.x, o.position.y, o.position.z]) if (!Number.isFinite(v)) bad++;
  });
  return bad;
}
export function contractIsFinite(m: LandmarkModel): void {
  expect(nonFiniteVertices(m)).toBe(0);
  for (const s of m.solids) {
    expect(Number.isFinite(s.bottom) && Number.isFinite(s.top)).toBe(true);
    expect(s.top).toBeGreaterThan(s.bottom);
    expect(s.ring.length).toBeGreaterThanOrEqual(3);
    for (const p of s.ring) expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
  }
  for (const g of m.grapplePoints) for (const v of g) expect(Number.isFinite(v)).toBe(true);
  for (const v of m.plaque.pos) expect(Number.isFinite(v)).toBe(true);
  expect(Number.isFinite(m.plaque.facing)).toBe(true);
}

export const fakePoi = (id: string, extra: Partial<Poi>): Poi => ({ id, kind: 'fountain', zone: 'ucla', pos: [0, 0], ...extra } as Poi);
