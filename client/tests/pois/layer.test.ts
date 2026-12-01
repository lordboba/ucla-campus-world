// PoiLayer without WebGL: three.js objects are built in node (no canvas => no sign atlas), then driven through
// update / night / wind / stats / dispose with hostile arguments.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { PoiFile, TerrainMeta, Zone } from '../../../shared/types.ts';
import { decodeTerrain } from '../../../shared/terrain.ts';
import { createPoiLayers, DEFAULT_EXCLUDE, PoiLayer, PROP_TYPES } from '../../src/pois/index.ts';

interface Fs { readFileSync(p: URL): Uint8Array; readFileSync(p: URL, enc: 'utf8'): string }
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as Fs;
const world = (f: string): URL => new URL(`../../public/world/${f}`, import.meta.url);
const file = JSON.parse(fs.readFileSync(world('pois.json'), 'utf8')) as PoiFile;
const zone = JSON.parse(fs.readFileSync(world('ucla.json'), 'utf8')) as Zone;
const tj = JSON.parse(fs.readFileSync(world('terrain-ucla.json'), 'utf8')) as { meta: TerrainMeta };
const hf = decodeTerrain(tj.meta, fs.readFileSync(world('terrain-ucla.bin')));
const groundAt = (x: number, z: number): number => hf.heightAt(x, z);
const make = (quality: 'phone' | 'laptop' | 'desktop'): PoiLayer => new PoiLayer(file.pois, {
  zone: 'ucla', quality, exclude: DEFAULT_EXCLUDE, groundAt, paths: [...zone.paths, ...zone.roads], buildings: zone.buildings,
});
const camAt = (x: number, y: number, z: number): THREE.PerspectiveCamera => {
  const c = new THREE.PerspectiveCamera(60, 1.6, 0.5, 3000);
  c.position.set(x, y, z);
  c.updateMatrixWorld(true);
  return c;
};

describe('PoiLayer (node, no WebGL)', () => {
  it('builds every preset within its budget (phone cheapest) with cullable meshes and one draw object per prop type per chunk', () => {
    const tris: number[] = [], meshes: number[] = [];
    for (const q of ['phone', 'laptop', 'desktop'] as const) {
      const layer = make(q);
      const s = layer.stats();
      tris.push(s.triangles); meshes.push(s.meshes);
      expect(s.signs).toBe(0);                                  // no DOM canvas in node
      expect(layer.signSpecs.length).toBeGreaterThan(300);      // but the sign anchors are still planned
      // geometry is finite and every mesh has a usable bounding sphere for culling
      layer.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const bs = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).boundingSphere! : m.geometry.boundingSphere!;
        expect(Number.isFinite(bs.radius) && bs.radius > 0, m.name).toBe(true);
        expect(Number.isFinite(bs.center.x + bs.center.y + bs.center.z), m.name).toBe(true);
      });
      if (q === 'desktop') {
        // one draw object per prop type per chunk at most; instance totals match the plan
        const perChunk = new Map<string, number>();
        let instanced = 0;
        layer.group.traverse((o) => {
          const m = o as THREE.InstancedMesh;
          if (!m.isInstancedMesh) return;
          perChunk.set(m.name, (perChunk.get(m.name) ?? 0) + 1);
          if (/^poi-(?!glow|flag|fountain-water)/.test(m.name)) instanced += m.count;
        });
        for (const [name, n] of perChunk) expect(n, name).toBe(1);
        const planned = PROP_TYPES.reduce((n, t) => n + layer.plan.propCounts[t], 0);
        expect(instanced).toBeLessThanOrEqual(planned);              // the rest (<= 2 per chunk) is baked into the chunk mesh
        expect(instanced).toBeGreaterThan(planned * 0.7);
      }
      layer.dispose();
    }
    expect(tris[0]).toBeLessThan(tris[1]);
    expect(tris[1]).toBeLessThanOrEqual(tris[2]);
    expect(tris[0]).toBeLessThan(130_000);
    expect(tris[2]).toBeLessThan(350_000);
    expect(meshes[0]).toBeLessThan(meshes[2]);
  });

  it('update culls by distance, survives negative / NaN / huge dt and is idempotent', () => {
    const layer = make('laptop');
    const total = layer.stats().meshes;
    const near = camAt(-60, groundAt(-60, 120) + 10, 120);
    for (const dt of [1 / 60, -1, NaN, 1e9]) layer.update(dt, 12.5, near);
    const a = layer.stats();
    expect(a.visibleMeshes).toBeGreaterThan(5);
    expect(a.visibleMeshes).toBeLessThan(total * 0.5);          // most of the campus is distance-culled
    expect(a.visibleTriangles).toBeLessThan(a.triangles * 0.6);
    layer.update(1 / 60, 12.6, near);
    expect(layer.stats().visibleMeshes).toBe(a.visibleMeshes);
    layer.update(1 / 60, 13, camAt(1e6, 50, 1e6));
    expect(layer.stats().visibleMeshes).toBe(0);
    layer.update(1 / 60, NaN, camAt(NaN, NaN, NaN));            // must not throw
    expect(layer.stats().visibleMeshes).toBe(0);
    // night-only halos appear with the night level and go again
    layer.setNight(1); layer.update(0.016, 14, near);
    const night = layer.stats().visibleMeshes;
    expect(night).toBeGreaterThan(a.visibleMeshes);
    layer.setNight(-5); layer.update(0.016, 15, near);
    expect(layer.uniforms.night.value).toBe(0);
    expect(layer.stats().visibleMeshes).toBe(a.visibleMeshes);
    layer.setNight(99);
    expect(layer.uniforms.night.value).toBe(1);
    layer.dispose();
  });

  it('wind: owns its uniforms unless the sky supplies them', () => {
    const own = make('phone');
    own.setWind(0, 1, 0.8);
    own.update(0.1, 3, camAt(0, 100, 0));
    expect(own.uniforms.wind.dir.value.y).toBe(1);
    expect(own.uniforms.wind.time.value).toBe(3);
    own.dispose();
    const wind = { dir: { value: new THREE.Vector2(1, 0) }, strength: { value: 0.2 }, time: { value: 77 } };
    const shared = new PoiLayer(file.pois, { zone: 'ucla', quality: 'phone', wind });
    shared.update(0.1, 3, camAt(0, 100, 0));
    expect(shared.uniforms.wind).toBe(wind);
    expect(wind.time.value).toBe(77);                           // the sky module advances its own clock
    shared.dispose();
  });

  it('dispose releases everything, is repeatable, and the layer is inert afterwards', () => {
    const layer = make('desktop');
    const parent = new THREE.Group();
    parent.add(layer.group);
    let disposed = 0;
    const geoms = new Set<THREE.BufferGeometry>(), mats = new Set<THREE.Material>();
    layer.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { geoms.add(m.geometry); mats.add(m.material as THREE.Material); } });
    for (const g of geoms) g.addEventListener('dispose', () => { disposed++; });
    for (const m of mats) m.addEventListener('dispose', () => { disposed++; });
    expect(geoms.size).toBeGreaterThan(30);
    layer.dispose();
    expect(disposed).toBe(geoms.size + mats.size);
    expect(parent.children.length).toBe(0);
    expect(layer.group.children.length).toBe(0);
    layer.dispose();
    layer.update(0.016, 1, camAt(0, 0, 0));
    expect(layer.stats().visibleMeshes).toBe(0);
    expect(disposed).toBe(geoms.size + mats.size);
  });

  it('surfaceAt / solids / interactables are consistent with the plan; the bridge railings leave the valley free', () => {
    const layer = make('laptop');
    expect(layer.solids).toBe(layer.plan.solids);
    const high = layer.plan.corridors.find((c) => c.id === 'way/673035536')!;       // 85 m footbridge over a valley
    expect(high).toBeTruthy();
    let mid = high.pts[0], best = -Infinity;                                        // deepest point under the span
    for (let i = 1; i < high.pts.length; i++) for (let t = 0; t <= 1; t += 0.05) {
      const a = high.pts[i - 1], b = high.pts[i], x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      const gap = (layer.surfaceAt(x, z) ?? -Infinity) - groundAt(x, z);
      if (gap > best) { best = gap; mid = [x, z]; }
    }
    const ground = groundAt(mid[0], mid[1]);
    const deck = layer.surfaceAt(mid[0], mid[1])!;
    expect(deck - ground).toBeGreaterThan(5);
    expect(layer.surfaceAt(mid[0], mid[1], ground)).toBeUndefined();
    expect(layer.surfaceAt(mid[0], mid[1], deck + 0.1)).toBe(deck);
    const rails = layer.solids.filter((s) => s.poiId === high.id);
    expect(rails.length).toBeGreaterThan(10);
    for (const r of rails) expect(r.top - r.bottom).toBeLessThan(3.5);              // a rail, not a curtain wall
    const its = layer.interactables();
    expect(its.length).toBeGreaterThan(150);
    for (const it of its) expect(Number.isFinite(it.x + it.z)).toBe(true);
    layer.dispose();
  });

  it('createPoiLayers shares one directory; an empty zone gives an empty, usable layer', () => {
    const { directory, layers } = createPoiLayers(file, ['ucla', 'rosebowl'], () => ({ quality: 'phone' }));
    expect(layers.get('ucla')!.directory).toBe(directory);
    expect(layers.get('rosebowl')!.directory).toBe(directory);
    expect(layers.get('rosebowl')!.stats().triangles).toBeGreaterThan(0);
    for (const l of layers.values()) l.dispose();
    const empty = new PoiLayer([], { zone: 'ucla', quality: 'desktop' });
    empty.update(0.016, 0, camAt(0, 0, 0));
    expect(empty.stats().meshes).toBe(0);
    expect(empty.surfaceAt(0, 0)).toBeUndefined();
    expect(empty.interactables()).toEqual([]);
    empty.dispose();
  });
});
