// buildBuildingMeshes().setSkip(): re-extruding only the chunks whose buildings changed gives exactly the meshes a
// full build with that skip set gives (the exterior scene uses it when features replace buildings at start-up).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Zone } from '../../../shared/types.ts';

vi.mock('../../src/world/textures.ts', async () => {
  const three = await import('three');
  const tex = new three.Texture();
  return { FACADE_BAYS: 8, FACADE_FLOORS: 8, facadeTexture: () => tex };
});
const { buildBuildingMeshes } = await import('../../src/world/buildings.ts');

const zone = JSON.parse(readFileSync(new URL('../../public/world/ucla.json', import.meta.url) as unknown as string, 'utf8')) as Zone;

const same = (a: Float32Array, b: Float32Array): boolean => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

function snapshot(group: THREE.Group): Map<string, { pos: Float32Array; color: Float32Array; uv: Float32Array | null }> {
  const out = new Map<string, { pos: Float32Array; color: Float32Array; uv: Float32Array | null }>();
  for (const m of group.children as THREE.Mesh[]) {
    const g = m.geometry;
    out.set(m.name, { pos: g.getAttribute('position').array as Float32Array, color: g.getAttribute('color').array as Float32Array, uv: (g.getAttribute('uv')?.array as Float32Array | undefined) ?? null });
  }
  return out;
}

describe('building chunks: incremental skip (world/buildings.ts)', () => {
  it('setSkip() equals a full rebuild, touching only the chunks that changed', () => {
    const ids = zone.buildings.map((b) => b.id);
    const first = new Set([ids[3], ids[400]]);
    const next = new Set([ids[400], ids[10], ids[11], ids[900], ids[1200]]);
    const live = buildBuildingMeshes(zone, first);
    const before = snapshot(live.group);
    const rebuilt = live.setSkip(next);
    const full = buildBuildingMeshes(zone, next);
    const a = snapshot(live.group), b = snapshot(full.group);
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    for (const [name, x] of a) {
      const y = b.get(name)!;
      expect(x.pos.length, name).toBe(y.pos.length);
      expect(same(x.pos, y.pos), name).toBe(true);
      expect(same(x.color, y.color), name).toBe(true);
      expect(x.uv === null ? y.uv === null : same(x.uv, y.uv!), name).toBe(true);
    }
    expect(live.triangles).toBe(full.triangles);
    expect(live.chunkCount).toBe(full.chunkCount);
    // 5 buildings changed state: at most 5 chunks were extruded again, every other mesh is the same object as before
    expect(rebuilt).toBeGreaterThan(0);
    expect(rebuilt).toBeLessThanOrEqual(5);
    let kept = 0;
    for (const [name, x] of a) if (before.get(name)?.pos === x.pos) kept++;
    expect(kept).toBeGreaterThanOrEqual(a.size - rebuilt * 2);
    expect(live.setSkip(next)).toBe(0); // the same set again: nothing to do
  });

  it('a chunk whose buildings are all skipped disappears and comes back', () => {
    const one = { buildings: zone.buildings.slice(0, 1) };
    const m = buildBuildingMeshes(one);
    const n = m.group.children.length, tris = m.triangles;
    expect(n).toBeGreaterThan(0);
    m.setSkip(new Set([one.buildings[0].id]));
    expect(m.group.children.length).toBe(0);
    expect(m.triangles).toBe(0);
    expect(m.chunkCount).toBe(0);
    m.setSkip(new Set());
    expect(m.group.children.length).toBe(n);
    expect(m.triangles).toBe(tris);
  });
});
