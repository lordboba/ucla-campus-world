// TerrainTileBuilder (main-thread fallback: node has no Worker) and TerrainMesh (three.js objects only, no WebGL).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  TerrainMesh, TerrainTileBuilder, buildTerrainTile, extractTileHeights, flatTerrain,
  meshDataToGeometry, drapeRing, tileLayout, tileParams,
} from '../../src/terrain/index.ts';
import { sameBytes, syntheticHeightfield, uclaTerrain } from './helpers.ts';

async function settle(mesh: TerrainMesh, cam: { x: number; y: number; z: number }): Promise<void> {
  for (let i = 0; i < 400; i++) {
    mesh.update(cam);
    if (mesh.settled) return;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error('terrain mesh did not settle');
}

describe('TerrainTileBuilder', () => {
  it('falls back to the main thread without Workers, returns the same arrays as the pure builder, rejects invalid and post-dispose jobs', async () => {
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
      expect(sameBytes(data.positions, expected.positions)).toBe(true);
      expect(sameBytes(data.normals, expected.normals)).toBe(true);
      expect(Array.from(data.indices)).toEqual(Array.from(expected.indices));
    });
    // invalid jobs reject; dispose rejects everything pending and every later job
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

  it('teleporting back and forth never accumulates geometries or in-flight builds', async () => {
    const hf = uclaTerrain().heightfield;
    const mesh = new TerrainMesh(hf, { quality: 'laptop', useWorker: false });
    const tiles = mesh.stats().tiles;
    // every geometry a tile holds (private field: this is a leak check)
    const liveGeometries = (): number => (mesh as unknown as { tiles: Array<{ geoms: unknown[] }> }).tiles.reduce((n, t) => n + t.geoms.filter(Boolean).length, 0);
    const spots = [{ x: 42, y: 6, z: -132 }, { x: -600, y: 40, z: -150 }, { x: 300, y: 5, z: 800 }, { x: 1e7, y: 1e7, z: 1e7 }, { x: NaN, y: NaN, z: NaN }];
    for (let round = 0; round < 3; round++) {
      for (const s of spots) {
        mesh.update(s);            // move on before the builds land
        mesh.update(spots[0]);
        mesh.update(s);
        if (Number.isFinite(s.x)) await settle(mesh, s);
        expect(liveGeometries()).toBeLessThanOrEqual(2 * tiles);   // current + coarsest fallback at most
        for (const child of mesh.group.children) expect((child as THREE.Mesh).geometry).toBeTruthy();
      }
    }
    await settle(mesh, spots[3]);
    expect(mesh.stats().tilesPerLod).toEqual([0, 0, tiles]);
    expect(liveGeometries()).toBe(tiles);
    expect(mesh.stats().pendingBuilds).toBe(0);
    mesh.dispose();
  });

  it('dispose with builds in flight, double dispose, and update after dispose are all safe; a shared builder survives', async () => {
    const hf = uclaTerrain().heightfield;
    const shared = new TerrainTileBuilder({ worker: false });
    const a = new TerrainMesh(hf, { useWorker: false });
    const b = new TerrainMesh(hf, { builder: shared, maxBuildsInFlight: 0 });
    a.update({ x: 0, y: 5, z: 0 });
    b.update({ x: 0, y: 5, z: 0 });
    expect(a.stats().pendingBuilds).toBeGreaterThan(0);
    expect(b.stats().pendingBuilds).toBe(1);        // maxBuildsInFlight is clamped to >= 1
    a.dispose(); b.dispose();
    a.dispose(); b.dispose();
    a.update({ x: 0, y: 5, z: 0 });
    expect(a.group.children).toHaveLength(0);
    expect(a.settled).toBe(true);
    await new Promise((r) => setTimeout(r, 20));   // let the shared builder deliver into the disposed mesh
    expect(b.group.children).toHaveLength(0);
    expect(shared.pending).toBe(0);
    const rect = tileLayout(hf, 64).tiles[0];
    await expect(shared.build(extractTileHeights(hf, rect), tileParams(hf, rect, 4))).resolves.toBeTruthy();
    shared.dispose();
  });

  it('odd configurations: one LOD, unsorted / missing / NaN distances, absurd tile sizes', async () => {
    const hf = syntheticHeightfield((x, z) => 6 * Math.sin(x / 9) + 0.2 * z);
    const one = new TerrainMesh(hf, { lodSteps: [2], lodDistances: [50, 60], useWorker: false });
    one.update({ x: 0, y: 2, z: 0 });
    expect(one.settled).toBe(true);
    expect(one.config.lodDistances).toEqual([]);
    one.dispose();
    const odd = new TerrainMesh(hf, { lodSteps: [1, 2, 4, 8], lodDistances: [NaN, 20], tileCells: 7, useWorker: false });
    const sane = (d: number[]): boolean => d.length === 3 && d.every((v, i) => Number.isFinite(v) && v > 0 && (i === 0 || v >= d[i - 1]));
    expect(sane(odd.config.lodDistances)).toBe(true);
    await settle(odd, { x: 0, y: 2, z: 0 });
    odd.setLodDistances([NaN, -5, 1e9, 4]);
    expect(sane(odd.config.lodDistances)).toBe(true);
    await settle(odd, { x: 0, y: 2, z: 0 });
    odd.dispose();
    const empty = new TerrainMesh(hf, { lodSteps: [], tileCells: NaN, useWorker: false });
    expect(empty.group.children.length).toBeGreaterThan(0);
    empty.update({ x: 0, y: 0, z: 0 });
    empty.dispose();
  });
});
