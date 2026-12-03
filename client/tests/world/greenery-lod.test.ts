import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Greenery, type GreeneryModel, type ManifestSpecies, type TreeFile } from '../../src/world/greenery.ts';

/** A one-species library: one variant with three LOD nodes (a different triangle count each), offset in the file. */
function model(sharedLeaves = false): GreeneryModel {
  const scene = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const leaves = new THREE.BoxGeometry(1, 1, 1);
  const lods = ['oak_s1_lod0', 'oak_s1_lod1', 'oak_s1_lod2'].map((name, li) => {
    const node = new THREE.Group();
    node.name = name; node.position.set(li * 10, 0, 0);
    const bark = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 2, 8 >> li), mat);
    bark.name = 'bark'; bark.position.y = 1;
    node.add(bark);
    if (li === 0 || sharedLeaves) { const l = new THREE.Mesh(sharedLeaves ? leaves : leaves.clone(), mat); l.name = 'leaves'; l.position.y = 2; node.add(l); }
    scene.add(node);
    return { node: name, tris: 0 };
  });
  const spec: ManifestSpecies = { file: 'oak.glb', lodDistances: [20, 60], variants: [{ seed: 1, lods, height: 4, crownRadius: 2, collisionRadius: 0.3 }] };
  return { spec, scene };
}

const file = (): TreeFile => ({ models: ['oak'], species: ['oak'], trees: [[0, 0, 4, 2, 0, 0], [5, 0, 6, 2.5, 0, 0], [200, 0, 4, 2, 0, 0]] });
const terrain = { heightAt: () => 3 };
const lod0 = (g: Greenery) => g.group.children.filter((o) => o.name.startsWith('oak_s1_lod0')) as THREE.InstancedMesh[];
const placed = (g: Greenery) => g.group.children
  .map((o) => o as THREE.InstancedMesh)
  .filter((im) => im.count > 0)
  .map((im) => ({ name: im.name, count: im.count, m: Array.from({ length: im.count }, (_, i) => { const m = new THREE.Matrix4(); im.getMatrixAt(i, m); return m.elements.map((e) => +e.toFixed(4)); }) }))
  .sort((a, b) => a.name.localeCompare(b.name));

describe('greenery LOD buckets', () => {
  it('builds no hero (LOD0) meshes while minLod is 1, and builds them when minLod drops to 0', () => {
    const g = Greenery.build(file(), [model()], terrain, undefined, { minLod: 1, lodScale: 1 });
    expect(lod0(g)).toHaveLength(0);
    expect(g.group.children.map((o) => o.name).sort()).toEqual(['oak_s1_lod1:bark', 'oak_s1_lod2:bark']);
    g.update(1, 0, 0);
    expect(lod0(g)).toHaveLength(0);
    g.minLod = 0;
    g.update(1, 0, 0);
    expect(lod0(g).map((o) => [o.name, o.count, o.visible])).toEqual([['oak_s1_lod0:bark', 2, true], ['oak_s1_lod0:leaves', 2, true]]);
  });

  it('builds one missing bucket per tick, the waiting trees on the next coarser LOD meanwhile', () => {
    const two = model()!;
    two.spec.variants.push({ ...two.spec.variants[0], seed: 2 }); // a second variant: its own buckets
    const f: TreeFile = { models: ['oak'], species: ['oak'], trees: Array.from({ length: 12 }, (_, i) => [i * 0.5, 0, 4, 2, 0, 0]) };
    const g = Greenery.build(f, [two], terrain, undefined, { minLod: 1, lodScale: 1 });
    g.update(1, 0, 0);
    const total = () => g.group.children.reduce((n, o) => n + (o.name.endsWith(':bark') && o.visible ? (o as THREE.InstancedMesh).count : 0), 0);
    g.minLod = 0;
    g.update(1, 0, 0);
    expect(lod0(g).filter((o) => o.name.endsWith(':bark'))).toHaveLength(1);
    expect(total()).toBe(12); // every tree still drawn once
    g.update(1, 0, 0); // standing still: the second hero bucket comes next tick
    expect(lod0(g).filter((o) => o.name.endsWith(':bark'))).toHaveLength(2);
    expect(total()).toBe(12);
    expect(g.group.children.filter((o) => o.name.includes('lod1') && o.visible)).toHaveLength(0);
  });

  it('places every tree exactly as an eagerly built library does', () => {
    const lazy = Greenery.build(file(), [model()], terrain, undefined, { minLod: 1, lodScale: 1 });
    const eager = Greenery.build(file(), [model()], terrain, undefined, { minLod: 0, lodScale: 1 });
    expect(lod0(eager)).toHaveLength(2);
    lazy.minLod = 0;
    lazy.update(1, 0, 0); eager.update(1, 0, 0);
    expect(placed(lazy)).toEqual(placed(eager));
    // and the part geometry is in the LOD node's frame (the node offset is gone, the mesh offset kept)
    const bark = lazy.group.getObjectByName('oak_s1_lod1:bark') as THREE.InstancedMesh;
    bark.geometry.computeBoundingBox();
    expect(bark.geometry.boundingBox!.min.y).toBeCloseTo(0);
    expect(bark.geometry.boundingBox!.max.x).toBeLessThan(1);
  });

  it('draws every built bucket for one tick (its programs compile up-front), then hides the empty ones', () => {
    const g = Greenery.build(file(), [model()], terrain, undefined, { minLod: 0, lodScale: 1 });
    for (const o of g.group.children) expect(o.visible).toBe(true);
    g.update(1, 0, 0);
    for (const o of g.group.children) expect(o.visible).toBe(true);
    g.update(1, 0, 0); // standing still: the empties are hidden anyway
    const vis = () => Object.fromEntries(g.group.children.map((o) => [o.name, o.visible]));
    expect(vis()).toEqual({ 'oak_s1_lod0:bark': true, 'oak_s1_lod0:leaves': true, 'oak_s1_lod1:bark': false, 'oak_s1_lod2:bark': true });
    g.maxDistance = 10;
    g.update(1, 0, 0);
    expect(vis()['oak_s1_lod2:bark']).toBe(false);
  });

  it('copies a geometry two meshes share instead of transforming it twice', () => {
    const m = model(true);
    const g = Greenery.build(file(), [m], terrain, undefined, { minLod: 0, lodScale: 1 });
    const leaves = g.group.children.filter((o) => o.name.endsWith(':leaves')) as THREE.InstancedMesh[];
    expect(leaves).toHaveLength(3);
    for (const im of leaves) {
      im.geometry.computeBoundingBox();
      expect(im.geometry.boundingBox!.min.y).toBeCloseTo(1.5);
    }
  });
});
