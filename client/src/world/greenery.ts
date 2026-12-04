// Trees from the lidar (world/<zone>.trees.json, tools/blender/procgen/trees.py) drawn with the
// greenery library's models (models/greenery/*.glb + manifest.json, tools/blender/greenery/).
//
// Every tree has a position, height and crown radius measured from the lidar canopy and, where the
// UCLA botanical database or the LA street-tree inventory has it, a species. Each model holds three
// variants x three LODs (hero / mid / 3-plane impostor). One InstancedMesh per (model, variant, LOD,
// part); every LOD_TICK seconds the trees are re-bucketed by distance to the player.

import * as THREE from 'three';
import { mulberry32 } from '../core/math.ts';
import type { CollisionGrid } from './collision.ts';
import { coveredGroundAt, modelFloorAt } from './covered.ts';
import { capTextures, gltfLoader, releaseModelImages } from './landmarks.ts';
import { releaseGeometryAfterUpload } from './gpuRelease.ts';
import type { Terrain } from './terrain.ts';
import { loadJson, requireJson } from '../data/json.ts';
import type { ZoneId } from '../../../shared/types.ts';
import { queuedDownload, type DownloadSpot } from './downloads.ts';

export interface TreeFile {
  models: string[];
  species: string[];
  /** [x, z, height, crownRadius, speciesIndex, modelIndex] */
  trees: number[][];
}

interface ManifestVariant { seed: number; lods: { node: string; tris: number }[]; height: number; crownRadius: number; collisionRadius: number }
interface ManifestSpecies { file: string; lodDistances: [number, number]; variants: ManifestVariant[] }
interface Manifest { species: Record<string, ManifestSpecies> }

/** LOD distances are the library's, scaled (the campus has ~12k trees; the library assumed fewer up close). */
export const LOD_SCALE = 0.7;
const LOD_TICK = 0.4;

interface Bucket { meshes: THREE.InstancedMesh[]; count: number }
interface Instance { x: number; z: number; matrix: THREE.Matrix4; bucket: Bucket[]; lod: number; /** model index (LOD distances) */ mi: number }

/**
 * Metres added to a tree model's place in the download queue: the files are big (1-4 MB) and a grove's cell holds the
 * player for 250 m around, so the ground and buildings at the same distance go first.
 */
export const TREE_BIAS = 100;
/** Grove cell (m): a species' trees are grouped by these squares for the download queue. */
export const GROVE_CELL = 250;
/** Pure: per model, one circle round each GROVE_CELL square that holds its trees (where its GLB is needed). */
export function speciesGroves(file: Pick<TreeFile, 'models' | 'trees'>, zone: ZoneId): DownloadSpot[][] {
  const cells = file.models.map(() => new Set<string>());
  for (const t of file.trees) cells[t[5]]?.add(`${Math.floor(t[0] / GROVE_CELL)},${Math.floor(t[1] / GROVE_CELL)}`);
  const r = (GROVE_CELL * Math.SQRT2) / 2;
  return cells.map((set) => [...set].map((key) => {
    const [i, j] = key.split(',').map(Number);
    return { zone, x: (i + 0.5) * GROVE_CELL, z: (j + 0.5) * GROVE_CELL, r };
  }));
}

/** Pure: which LOD a tree at distance d uses (0 hero, 1 mid, 2 impostor). */
export function treeLod(d: number, lodDistances: readonly [number, number], scale = LOD_SCALE): number {
  return d < lodDistances[0] * scale ? 0 : d < lodDistances[1] * scale ? 1 : 2;
}

/** three.js flips normals of back faces on double-sided materials; leaf cards have crown normals, so keep them. */
function keepCardNormals(mat: THREE.Material): void {
  if (mat.side !== THREE.DoubleSide) return;
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;');
  };
  mat.customProgramCacheKey = () => 'greenery-cards';
}

export class Greenery {
  readonly group = new THREE.Group();
  readonly count: number;
  private instances: Instance[] = [];
  private timer = LOD_TICK;
  private lodDist: [number, number][] = [];
  /** Multiplies the LOD distances (debug: a large value keeps every tree at full detail). */
  lodScale = LOD_SCALE;
  /** Graphics settings: the best LOD ever shown (1 = no hero models, they are 14k-65k triangles each). */
  minLod = 0;
  /** Graphics settings: trees further than this (beyond the fog) are not drawn at all. */
  maxDistance = Infinity;
  private bucketed: [number, number, number, number, number] = [Infinity, Infinity, NaN, NaN, NaN];
  private touched = new Set<Bucket>();

  private constructor(file: TreeFile) {
    this.group.name = 'greenery';
    this.count = file.trees.length;
  }

  /**
   * `opts.kind`: world/<zone>.<kind>.json, 'trees' (lidar trees, the default) or 'shrubs' (bed shrubs).
   * `opts.density`: share of the plants kept (graphics settings; decided per plant by a stable hash of its index).
   * `opts.maxTextureSize`: longest side (px) the models' images are uploaded at (the impostor atlases are up to
   * 3408 px, 27 MB each on the GPU; WorldQuality.landmarkTextureSize).
   */
  static async load(zone: string, terrain: Terrain, collider?: CollisionGrid, opts: { kind?: 'trees' | 'shrubs'; density?: number; lodScale?: number; minLod?: number; maxTextureSize?: number } = {}): Promise<Greenery | null> {
    const shared = await loadJson<TreeFile>(`world/${zone}.${opts.kind ?? 'trees'}.json`);
    if (!shared) return null;
    const file: TreeFile = { ...shared }; // the parsed file is shared (data/json.ts): the filtered list below is this layer's own
    // (plants the lidar saw on a lid do not stand on the street below it: world/covered.ts)
    file.trees = file.trees.filter((t) => !coveredGroundAt(zone, t[0], t[1]));
    // (bed shrubs the lidar classes put where a landmark model now has its own floor; the trees stay)
    if (opts.kind === 'shrubs') file.trees = file.trees.filter((t) => !modelFloorAt(zone, t[0], t[1]));
    const density = opts.density ?? 1;
    if (density < 1) file.trees = file.trees.filter((_t, i) => (Math.imul(i + 1, 0x9e3779b1) >>> 0) / 4294967296 < density);
    const manifest = await requireJson<Manifest>('models/greenery/manifest.json');
    const g = new Greenery(file);
    if (opts.lodScale !== undefined) g.lodScale = opts.lodScale;
    if (opts.minLod !== undefined) g.minLod = opts.minLod;
    // each species waits its turn in the download queue by its nearest grove (world/downloads.ts)
    const groves = speciesGroves(file, zone as ZoneId);
    const models = await Promise.all(file.models.map(async (id, mi) => {
      const spec = manifest.species[id];
      if (!spec) return null;
      const url = `models/greenery/${spec.file}`;
      const gltf = await gltfLoader(opts.maxTextureSize ?? Infinity).parseAsync(await queuedDownload(url, groves[mi].length ? groves[mi] : 'here', (r) => r.arrayBuffer(), TREE_BIAS), THREE.LoaderUtils.extractUrlBase(url));
      // (the capped loader decodes the images at the cap in a worker, world/cappedImages.ts: capTextures is the fallback)
      await capTextures(gltf.scene, opts.maxTextureSize ?? Infinity);
      // the decoded images go once on the GPU (world/gpuRelease.ts); fetched again (browser cache) only if needed twice
      releaseModelImages(gltf, () => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.arrayBuffer(); }));
      gltf.scene.updateMatrixWorld(true);
      return { id, spec, scene: gltf.scene };
    }));

    // which trees go to which (model, variant)
    const groups = new Map<string, number[][]>();
    const rnd = mulberry32(0x7ee5);
    for (const t of file.trees) {
      const m = models[t[5]];
      if (!m) continue;
      const v = Math.floor(rnd() * m.spec.variants.length);
      const key = `${t[5]}:${v}`;
      const list = groups.get(key);
      if (list) list.push(t); else groups.set(key, [t]);
    }
    const tmp = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0), inv = new THREE.Matrix4();
    for (const [key, trees] of groups) {
      const [mi, vi] = key.split(':').map(Number);
      const m = models[mi]!;
      const variant = m.spec.variants[vi];
      g.lodDist[mi] = m.spec.lodDistances;
      // one bucket per LOD: an InstancedMesh per part (bark, leaves / impostor), sized for every tree
      const buckets: Bucket[] = variant.lods.map((lod, li) => {
        const node = m.scene.getObjectByName(lod.node);
        const meshes: THREE.InstancedMesh[] = [];
        if (!node) return { meshes, count: 0 };
        inv.copy(node.matrixWorld).invert();
        node.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const geo = mesh.geometry.clone().applyMatrix4(tmp.multiplyMatrices(inv, mesh.matrixWorld));
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach(keepCardNormals);
          const im = new THREE.InstancedMesh(geo, mesh.material, trees.length);
          im.count = 0;
          im.frustumCulled = false;
          im.castShadow = li < 2; im.receiveShadow = li < 2;
          im.name = `${lod.node}:${mesh.name}`;
          im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          meshes.push(im);
          g.group.add(im);
        });
        return { meshes, count: 0 };
      });
      for (const t of trees) {
        const [x, z, h, r] = t;
        const sy = h / variant.height;
        // crown from the lidar, but keep the model's proportions within reason
        const sxz = THREE.MathUtils.clamp(r / variant.crownRadius, sy * 0.6, sy * 2.2);
        q.setFromAxisAngle(up, rnd() * Math.PI * 2);
        const matrix = new THREE.Matrix4().compose(p.set(x, terrain.heightAt(x, z) - 0.1, z), q, s.set(sxz, sy, sxz));
        g.instances.push({ x, z, matrix, bucket: buckets, lod: -1, mi });
        if (collider) {
          const cr = Math.max(0.2, variant.collisionRadius * sxz), y = terrain.heightAt(x, z);
          const ring: [number, number][] = [];
          for (let k = 0; k < 6; k++) ring.push([x + Math.cos((k / 6) * Math.PI * 2) * cr, z + Math.sin((k / 6) * Math.PI * 2) * cr]);
          collider.add(ring, undefined, y - 5, y + Math.min(h, 6), -1);
        }
      }
    }
    // the plant meshes never change after this (only their instance matrices, which keep their arrays): GPU only
    releaseGeometryAfterUpload(g.group);
    return g;
  }

  update(dt: number, px: number, pz: number): void {
    this.timer += dt;
    if (this.timer < LOD_TICK) return;
    this.timer = 0;
    // nothing changes LOD while the player stands (nearly) still: skip the re-bucketing and buffer uploads
    const last = this.bucketed;
    if (Math.hypot(px - last[0], pz - last[1]) < 1.5 && last[2] === this.lodScale && last[3] === this.minLod && last[4] === this.maxDistance) return;
    last[0] = px; last[1] = pz; last[2] = this.lodScale; last[3] = this.minLod; last[4] = this.maxDistance;
    // (12,000 plants every 0.4 s while walking: no per-call Set, no Math.hypot — a builtin call that boxes its result)
    const touched = this.touched, list = this.instances;
    touched.clear();
    for (let i = 0; i < list.length; i++) {
      const inst = list[i], dx = inst.x - px, dz = inst.z - pz, d = Math.sqrt(dx * dx + dz * dz);
      inst.lod = d > this.maxDistance ? -1 : Math.max(this.minLod, treeLod(d, this.lodDist[inst.mi], this.lodScale));
      const bs = inst.bucket;
      for (let k = 0; k < bs.length; k++) { const b = bs[k]; if (!touched.has(b)) { touched.add(b); b.count = 0; } }
    }
    for (let i = 0; i < list.length; i++) {
      const inst = list[i];
      const b = inst.bucket[inst.lod];
      if (!b) continue;
      for (const im of b.meshes) im.setMatrixAt(b.count, inst.matrix);
      b.count++;
    }
    for (const b of touched) {
      for (const im of b.meshes) { im.count = b.count; im.instanceMatrix.needsUpdate = true; }
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (m.isInstancedMesh) { m.geometry.dispose(); m.dispose(); }
    });
  }
}
