// Shared fixtures for the landmarks-venues tests: real world data from client/public/world.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import type { Building, Poi, PoiFile, XZ, Zone } from '../../../shared/types.ts';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import type { LandmarkModel, LandmarkSolid } from '../../src/landmarks/types.ts';
import { pointInRing, ringBBox } from '../../src/landmarks/_venue_math.ts';

const load = <T>(f: string): T => JSON.parse(new TextDecoder().decode(readFileSync(new URL(`../../public/world/${f}`, import.meta.url)))) as T;
export const ucla = load<Zone>('ucla.json');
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



/** Grid flood fill with a 0.6 m step-up limit: every free cell must be able to walk out of the venue, and be reachable from outside. */
export function walkability(m: LandmarkModel, pad: number, cell = 1): { trapped: number; unreachable: number; free: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const boxes = m.solids.map(s => ringBBox(s.ring));
  for (const b of boxes) { minX = Math.min(minX, b.minX); maxX = Math.max(maxX, b.maxX); minZ = Math.min(minZ, b.minZ); maxZ = Math.max(maxZ, b.maxZ); }
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const nx = Math.ceil((maxX - minX) / cell), nz = Math.ceil((maxZ - minZ) / cell);
  const H = new Float32Array(nx * nz), blocked = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell, k = j * nx + i, y = m.surfaceAt?.(x, z) ?? 0;
    H[k] = y;
    for (const [ox, oz] of [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]]) {
      const px = x + ox, pz = z + oz;
      for (let q = 0; q < m.solids.length && !blocked[k]; q++) {
        const b = boxes[q], s = m.solids[q];
        if (px < b.minX || px > b.maxX || pz < b.minZ || pz > b.maxZ) continue;
        if (y + 1 > s.bottom && y + 0.2 < s.top && pointInRing(px, pz, s.ring)) blocked[k] = 1;
      }
    }
  }
  const bfs = (reverse: boolean): Uint8Array => {
    const seen = new Uint8Array(nx * nz), q: number[] = [];
    for (let k = 0; k < nx * nz; k++) { const i = k % nx, j = (k - i) / nx; if ((i === 0 || j === 0 || i === nx - 1 || j === nz - 1) && !blocked[k]) { seen[k] = 1; q.push(k); } }
    while (q.length) {
      const k = q.pop()!, i = k % nx, j = (k - i) / nx;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const n = b * nx + a;
        if (seen[n] || blocked[n] || (reverse ? H[k] - H[n] : H[n] - H[k]) > 0.6) continue;
        seen[n] = 1; q.push(n);
      }
    }
    return seen;
  };
  const fwd = bfs(false), rev = bfs(true);
  let trapped = 0, unreachable = 0, free = 0;
  for (let k = 0; k < nx * nz; k++) { if (blocked[k]) continue; free++; if (!rev[k]) trapped++; if (!fwd[k]) unreachable++; }
  return { trapped, unreachable, free };
}

/** Gameplay data must not depend on the quality preset: solids, plaque and the walkable surface of every preset equal the desktop model's. */
export function presetDifferences(make: (q: QualityPreset) => LandmarkModel): string[] {
  const ms = QUALITIES.map(make), ref = ms[2], box = groupBox(ref), out: string[] = [];
  ms.forEach((m, i) => {
    const q = QUALITIES[i];
    if (JSON.stringify(m.solids) !== JSON.stringify(ref.solids)) out.push(`${q}: solids`);
    if (JSON.stringify(m.plaque) !== JSON.stringify(ref.plaque)) out.push(`${q}: plaque`);
    for (let x = box.min.x - 5; x <= box.max.x + 5; x += 9.7) for (let z = box.min.z - 5; z <= box.max.z + 5; z += 9.7) if (m.surfaceAt!(x, z) !== ref.surfaceAt!(x, z)) { out.push(`${q}: surfaceAt ${x},${z}`); return; }
  });
  for (const m of ms) m.dispose();
  return out;
}
