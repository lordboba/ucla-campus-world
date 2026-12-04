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

export interface ManifestVariant { seed: number; lods: { node: string; tris: number }[]; height: number; crownRadius: number; collisionRadius: number }
export interface ManifestSpecies { file: string; lodDistances: [number, number]; variants: ManifestVariant[] }
interface Manifest { species: Record<string, ManifestSpecies> }

/** LOD distances are the library's, scaled (the campus has ~12k trees; the library assumed fewer up close). */
export const LOD_SCALE = 0.7;
const LOD_TICK = 0.4;

/** One mesh of a LOD node, kept until its bucket is built: geometry in the node's frame once `matrix` is applied. */
export interface BucketPart { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; matrix: THREE.Matrix4; name: string; shared: boolean }
/**
 * One (model, variant, LOD): an InstancedMesh per part, sized for every tree of the variant. Built on first use
 * (`parts` is non-null until then): phones and laptops never show the hero LOD (minLod 1), so its 14k-65k triangle
 * meshes are neither copied nor uploaded there unless the graphics settings later lower minLod.
 */
export interface Bucket { meshes: THREE.InstancedMesh[]; count: number; capacity: number; lod: number; parts: BucketPart[] | null }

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

/** The meshes under `node`, each with its matrix into the node's frame; `uses` counts each geometry's meshes in the whole file. */
function collectParts(node: THREE.Object3D, uses: Map<THREE.BufferGeometry, number>): BucketPart[] {
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const parts: BucketPart[] = [];
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    parts.push({ geometry: mesh.geometry, material: mesh.material, matrix: new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld), name: `${node.name}:${mesh.name}`, shared: (uses.get(mesh.geometry) ?? 0) > 1 });
  });
  return parts;
}

/**
 * Build a bucket's InstancedMeshes into `group` (once; later calls do nothing). A part's geometry is transformed in
 * place unless another mesh of the file uses it too, then it is copied; the bucket then drops its parts, so the
 * decoded source is not kept twice.
 */
export function buildBucket(b: Bucket, group: THREE.Group): void {
  const parts = b.parts;
  if (!parts) return;
  b.parts = null;
  for (const part of parts) {
    const geo = (part.shared ? part.geometry.clone() : part.geometry).applyMatrix4(part.matrix);
    const mats = Array.isArray(part.material) ? part.material : [part.material];
    mats.forEach(keepCardNormals);
    const im = new THREE.InstancedMesh(geo, part.material, b.capacity);
    im.count = b.count;
    // shown until Greenery.update decides: the first frames compile its programs (shadow depth too) even while empty
    im.visible = true;
    im.frustumCulled = false;
    im.castShadow = b.lod < 2; im.receiveShadow = b.lod < 2;
    im.name = part.name;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    b.meshes.push(im);
    group.add(im);
  }
}

/** The models of a greenery file once downloaded (a parsed GLB scene per model, null where the manifest has none). */
export type GreeneryModel = { id?: string; spec: ManifestSpecies; scene: THREE.Object3D } | null;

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
  /** True until the first re-bucketing: it keeps the empty buckets drawn one LOD tick so their programs compile up-front. */
  private warming = true;
  /** Re-bucket on the next tick even when the player stands still (a bucket still to build, empties still to hide). */
  private again = false;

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
    // each species waits its turn in the download queue by its nearest grove (world/downloads.ts)
    const groves = speciesGroves(file, zone as ZoneId);
    const models = await Promise.all(file.models.map(async (id, mi): Promise<GreeneryModel> => {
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
    return Greenery.build(file, models, terrain, collider, opts);
  }

  /**
   * Places the trees of `file` with the downloaded `models` (Greenery.load). Only the LODs at or above `opts.minLod`
   * are built now; the others on first use (update()).
   */
  static build(file: TreeFile, models: readonly GreeneryModel[], terrain: Pick<Terrain, 'heightAt'>, collider?: CollisionGrid, opts: { lodScale?: number; minLod?: number } = {}): Greenery {
    const g = new Greenery(file);
    if (opts.lodScale !== undefined) g.lodScale = opts.lodScale;
    if (opts.minLod !== undefined) g.minLod = opts.minLod;
    const uses = new Map<THREE.BufferGeometry, number>();
    for (const m of models) {
      if (!m) continue;
      m.scene.updateMatrixWorld(true);
      m.scene.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh) uses.set(mesh.geometry, (uses.get(mesh.geometry) ?? 0) + 1); });
    }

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
    const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    for (const [key, trees] of groups) {
      const [mi, vi] = key.split(':').map(Number);
      const m = models[mi]!;
      const variant = m.spec.variants[vi];
      g.lodDist[mi] = m.spec.lodDistances;
      // one bucket per LOD: an InstancedMesh per part (bark, leaves / impostor), sized for every tree
      const buckets: Bucket[] = variant.lods.map((lod, li) => {
        const node = m.scene.getObjectByName(lod.node);
        const b: Bucket = { meshes: [], count: 0, capacity: trees.length, lod: li, parts: node ? collectParts(node, uses) : null };
        if (li >= g.minLod) buildBucket(b, g.group);
        return b;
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
    if (!this.again && Math.hypot(px - last[0], pz - last[1]) < 1.5 && last[2] === this.lodScale && last[3] === this.minLod && last[4] === this.maxDistance) return;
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
    // a LOD not built yet (graphics settings lowered minLod, or the debug top-down capture): one bucket per tick, the
    // trees waiting for theirs use the next coarser LOD meanwhile (a hero bucket copies and uploads up to 65k triangles)
    let built = false, deferred = false;
    for (let i = 0; i < list.length; i++) {
      const inst = list[i];
      let lod = inst.lod, b = inst.bucket[lod];
      while (b?.parts) {
        if (!built) { buildBucket(b, this.group); built = true; break; }
        deferred = true; b = inst.bucket[++lod];
      }
      if (!b) continue;
      for (const im of b.meshes) im.setMatrixAt(b.count, inst.matrix);
      b.count++;
    }
    const keepEmpty = this.warming;
    for (const b of touched) {
      // (an empty bucket is hidden: a zero-instance InstancedMesh still costs the renderer a draw call's work)
      for (const im of b.meshes) { im.count = b.count; im.visible = keepEmpty || b.count > 0; im.instanceMatrix.needsUpdate = true; }
    }
    this.again = deferred || keepEmpty;
    this.warming = false;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (m.isInstancedMesh) { m.geometry.dispose(); m.dispose(); }
    });
  }
}
