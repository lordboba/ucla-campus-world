// Shared fixtures for the landmarks-venues tests: real world data from client/public/world.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { Building, Poi, PoiFile, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkModel, LandmarkSolid } from '../../src/landmarks/types.ts';
import { pointInRing, ringBBox } from '../../src/landmarks/_venue_math.ts';

const load = <T>(f: string): T => JSON.parse(new TextDecoder().decode(readFileSync(new URL(`../../public/world/${f}`, import.meta.url)))) as T;
export const ucla = load<Zone>('ucla.json');
export const rosebowl = load<Zone>('rosebowl.json');
export const pois: Poi[] = load<PoiFile>('pois.json').pois;
export const QUALITIES: QualityPreset[] = ['phone', 'laptop', 'desktop'];
export const building = (zone: Zone, id: string): Building => {
  const b = zone.buildings.find(x => x.id === id);
  if (!b) throw new Error(`fixture: building ${id} missing`);
  return b;
};

export function groupBox(m: LandmarkModel): THREE.Box3 { return new THREE.Box3().setFromObject(m.group); }

/** True when the model's bounding box lies inside the ring's bounding box grown by `margin` metres. */
export function boxInside(m: LandmarkModel, ring: readonly XZ[], margin: number): boolean {
  const b = groupBox(m), r = ringBBox(ring);
  return b.min.x >= r.minX - margin && b.max.x <= r.maxX + margin && b.min.z >= r.minZ - margin && b.max.z <= r.maxZ + margin;
}

/** FNV-1a over every vertex position of every mesh in the group: equal hashes = identical geometry. */
export function geometryHash(m: LandmarkModel): string {
  let h = 0x811c9dc5, count = 0;
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (const g of [m.group, m.lowGroup]) g.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const a = mesh.geometry.getAttribute('position').array as Float32Array;
    for (let i = 0; i < a.length; i++) { f[0] = a[i]; h = Math.imul(h ^ u[0], 0x01000193) >>> 0; count++; }
  });
  return `${count}:${h.toString(16)}`;
}

export function solidContaining(solids: LandmarkSolid[], x: number, y: number, z: number): LandmarkSolid | undefined {
  return solids.find(s => y + 1 > s.bottom && y + 0.2 < s.top && pointInRing(x, z, s.ring));
}

export function meshCount(m: LandmarkModel): number {
  let n = 0;
  m.group.traverse(o => { if ((o as THREE.Mesh).isMesh) n++; });
  return n;
}

/** Common LandmarkModel contract checks shared by all four venues. */
export function contractProblems(m: LandmarkModel): string[] {
  const out: string[] = [];
  if (!m.id || !m.name) out.push('id/name');
  if (!(m.lodDistance > 0)) out.push('lodDistance');
  if (m.group.children.length === 0 || m.lowGroup.children.length === 0) out.push('empty group');
  for (const s of m.solids) {
    if (s.ring.length < 3 || !(s.top > s.bottom)) out.push('degenerate solid');
    for (const p of s.ring) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) out.push('NaN solid');
  }
  for (const g of m.grapplePoints) if (!g.every(Number.isFinite) || g[1] < 2) out.push(`grapple ${g}`);
  if (!m.plaque.pos.every(Number.isFinite) || !Number.isFinite(m.plaque.facing)) out.push('plaque');
  m.group.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const a = mesh.geometry.getAttribute('position').array as Float32Array;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { out.push(`NaN vertex in ${mesh.name}`); break; }
  });
  return out;
}
