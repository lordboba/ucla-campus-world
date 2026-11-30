// TerrainTileBuilder (main-thread fallback: node has no Worker) and TerrainMesh (three.js objects only, no WebGL).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  TERRAIN_LOD_PRESETS, TerrainMesh, TerrainTileBuilder, buildTerrainTile, extractTileHeights, flatTerrain,
  meshDataToGeometry, drapeRing, tileLayout, tileParams,
} from '../../src/terrain/index.ts';
import { syntheticHeightfield, uclaTerrain } from './helpers.ts';

async function settle(mesh: TerrainMesh, cam: { x: number; y: number; z: number }): Promise<void> {
  for (let i = 0; i < 400; i++) {
    mesh.update(cam);
    if (mesh.settled) return;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error('terrain mesh did not settle');
}

describe('TerrainTileBuilder', () => {
  it('falls back to the main thread without Workers and returns the same arrays as the pure builder', async () => {
    const hf = uclaTerrain().heightfield;
    const builder = new TerrainTileBuilder();
    expect(builder.mode).toBe('main');
    const rects = tileLayout(hf, 64).tiles.slice(30, 36);
    const jobs = rects.map((rect) => builder.build(extractTileHeights(hf, rect), tileParams(hf, rect, 2, { lodSteps: [1, 2, 4] })));
    expect(builder.pending).toBe(6);
    const results = await Promise.all(jobs);
    expect(builder.pending).toBe(0);
    results.forEach((data, i) => {
      const expected = buildTerrainTile(extractTileHeights(hf, rects[i]), tileParams(hf, rects[i], 2, { lodSteps: [1, 2, 4] }));
      expect(Buffer.from(data.positions.buffer).equals(Buffer.from(expected.positions.buffer))).toBe(true);
      expect(Buffer.from(data.normals.buffer).equals(Buffer.from(expected.normals.buffer))).toBe(true);
      expect(Array.from(data.indices)).toEqual(Array.from(expected.indices));
    });
    builder.dispose();
  });

  it('rejects invalid jobs and everything pending at dispose', async () => {
    const builder = new TerrainTileBuilder({ worker: false });
    await expect(builder.build(new Float32Array(3), { nodesX: 4, nodesZ: 4, cellSize: 1, originX: 0, originZ: 0, step: 1 })).rejects.toThrow(/expected 36 heights/);
    const flat = syntheticHeightfield(() => 0);
    const rect = tileLayout(flat, 16).tiles[0];
    const p = builder.build(extractTileHeights(flat, rect), tileParams(flat, rect, 1));
    builder.dispose();
    await expect(p).rejects.toThrow(/disposed/);
    await expect(builder.build(extractTileHeights(flat, rect), tileParams(flat, rect, 1))).rejects.toThrow(/disposed/);
  });
});

describe('TerrainMesh', () => {
  it('has ground everywhere immediately (coarsest LOD), then refines around the camera', async () => {
    const hf = uclaTerrain().heightfield;
    const mesh = new TerrainMesh(hf, { quality: 'laptop', useWorker: false });
    const coarse = mesh.stats();
    expect(coarse.tiles).toBe(168);
    expect(coarse.tilesPerLod).toEqual([0, 0, 168]);
    expect(mesh.group.children).toHaveLength(168);
    expect(coarse.builder).toBe('main');

    // camera at eye height at the foot of Janss Steps
    const cam = { x: 42.7, y: hf.heightAt(42.7, -132.2) + 1.7, z: -132.2 };
    await settle(mesh, cam);
    const s = mesh.stats();
    expect(s.tilesPerLod[0]).toBeGreaterThanOrEqual(4);
    expect(s.tilesPerLod[0]).toBeLessThan(25);
    expect(s.tilesPerLod[1]).toBeGreaterThan(s.tilesPerLod[0]);
    expect(s.tilesPerLod[2]).toBeGreaterThan(50);
    expect(s.tilesPerLod[0] + s.tilesPerLod[1] + s.tilesPerLod[2]).toBe(168);
    expect(s.triangles).toBeGreaterThan(coarse.triangles);
    expect(s.triangles).toBeLessThan(400000);
    expect(s.pendingBuilds).toBe(0);

    // the tile under the camera is at full detail, has exact bounds, and is a plain frustum-cullable mesh
    const under = mesh.group.children.find((c) => {
      const box = (c as THREE.Mesh).geometry.boundingBox!;
      return cam.x >= box.min.x && cam.x <= box.max.x && cam.z >= box.min.z && cam.z <= box.max.z;
    }) as THREE.Mesh;
    expect(under.geometry.getAttribute('position').count).toBe(65 * 65 + 8 * 65);
    expect(under.frustumCulled).toBe(true);
    expect(under.geometry.boundingSphere!.radius).toBeGreaterThan(100);
    expect(under.geometry.boundingBox!.max.y).toBeGreaterThan(cam.y);     // the slope above the steps
    expect(under.geometry.getAttribute('color')).toBeDefined();
    expect(under.geometry.getAttribute('uv')).toBeDefined();
    expect(under.material).toBe(mesh.material);

    // walking far away coarsens it again and frees the fine geometry
    let disposed = 0;
    under.geometry.addEventListener('dispose', () => { disposed++; });
    await settle(mesh, { x: -900, y: 40, z: 900 });
    expect(under.geometry.getAttribute('position').count).toBe(17 * 17 + 8 * 17);
    expect(disposed).toBe(1);

    mesh.dispose();
    expect(mesh.group.children).toHaveLength(0);
    mesh.update(cam);   // no-op after dispose
  });

  it('phone preset uses a fraction of the triangles', async () => {
    const hf = uclaTerrain().heightfield;
    const cam = { x: 42.7, y: hf.heightAt(42.7, -132.2) + 1.7, z: -132.2 };
    const tri: Record<string, number> = {};
    for (const quality of ['phone', 'laptop', 'desktop'] as const) {
      const mesh = new TerrainMesh(hf, { quality, useWorker: false, colorMode: 'none' });
      await settle(mesh, cam);
      tri[quality] = mesh.stats().triangles;
      expect(mesh.config.lodSteps).toEqual(TERRAIN_LOD_PRESETS[quality].lodSteps);
      mesh.dispose();
    }
    expect(tri.phone).toBeLessThan(tri.laptop / 2.5);
    expect(tri.laptop).toBeLessThan(tri.desktop);
    expect(tri.phone).toBeLessThan(90000);
    expect(tri.desktop).toBeLessThan(700000);
  });

  it('works on the flat fallback and with an integrator material it does not own', async () => {
    const t = flatTerrain('rosebowl', { minX: -600, maxX: 600, minZ: -400, maxZ: 400 });
    const material = new THREE.MeshBasicMaterial();
    let materialDisposed = false;
    material.addEventListener('dispose', () => { materialDisposed = true; });
    const mesh = new TerrainMesh(t.heightfield, { material, useWorker: false });
    expect(mesh.stats().tiles).toBe(1);
    await settle(mesh, { x: 0, y: 2, z: 0 });
    const tile = mesh.group.children[0] as THREE.Mesh;
    expect(tile.material).toBe(material);
    expect(tile.geometry.boundingBox!.min.x).toBe(-600);
    expect(tile.geometry.boundingBox!.max.y).toBe(0);
    mesh.dispose();
    expect(materialDisposed).toBe(false);
    material.dispose();
  });

  it('meshDataToGeometry wraps draped meshes', () => {
    const flat = syntheticHeightfield(() => 0);
    const g = meshDataToGeometry(drapeRing([[0, 0], [20, 0], [20, 20], [0, 20]], flat, { maxEdge: 5 }));
    expect(g.getAttribute('position').count).toBeGreaterThan(4);
    expect(g.index!.array).toBeInstanceOf(Uint16Array);
    expect(g.boundingBox!.max.x).toBe(20);
    g.dispose();
  });
});
