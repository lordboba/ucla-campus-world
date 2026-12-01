// Landmarks: procedural Blender models (tools/blender/buildings/*.py built with the ucla_arch kit,
// exported by `tools/blender/arch build <spec> --export`) that replace the extruded OSM block of a
// specific building. Each export writes models/<slug>.glb plus ./landmarks/<slug>.json, which is
// picked up here automatically. The OSM footprint still provides the
// building's collision, label, entrances and interior; the landmark adds the model,
// extra solids for its grounds (hedges, stair walls) and a walkable height field
// for stairs and landings.

import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ZoneId } from '../../../shared/types.ts';
import { COURTYARD_BUILDINGS } from '../courtyards/apply.ts';

/** Axis-aligned solid: [minX, maxX, minZ, maxZ, top]. */
export type Solid = [number, number, number, number, number];

/** Walkable height field over a rectangle: height goes h0 -> h1 as `axis` goes a0 -> a1 (clamped). */
export interface Ramp { x0: number; x1: number; z0: number; z1: number; axis: 'x' | 'z'; a0: number; a1: number; h0: number; h1: number }

/** What tools/blender/arch writes to client/src/world/landmarks/<slug>.json on export. */
export interface LandmarkManifest {
  slug: string;
  name: string;
  zone: ZoneId;
  buildingId: string;
  url: string;
  solids: Solid[];
  ramps: Ramp[];
  /** Generated buildings (tools/blender/procgen): a light model for distance; `url` is then the
   *  full-detail one, loaded only when the player comes near (see lodWantsNear). */
  farUrl?: string;
  /** Blender-free footprint centre (game x, z) and radius, for the distance test. */
  center?: [number, number];
  radius?: number;
  /** Parts of the footprint open to the sky (courtyards), rings of [x, z]. Informational: the zone's own
   *  Building.holes already open the collider there; exporters repeat them so a spec can add more. */
  holes?: [number, number][][];
  /** Walk-under boxes (bridges): inside one the footprint collider starts `under` metres above the base. */
  clearances?: Clearance[];
}

/** See LandmarkManifest.clearances (game x / z, `under` above the manifest base). */
export interface Clearance { x0: number; x1: number; z0: number; z1: number; under: number }

/**
 * Height above its base at which a building's footprint collider starts, from its landmark's clearances: the
 * lowest soffit of the boxes that contain the whole footprint (a bridge part), or undefined when none does.
 */
export function clearanceLift(footprint: ReadonlyArray<readonly [number, number]>, clearances: ReadonlyArray<Clearance> | undefined, margin = 1.5): number | undefined {
  let lift: number | undefined;
  for (const c of clearances ?? []) {
    if (!(c.under > 0) || !Number.isFinite(c.under)) continue;
    if (footprint.every(([x, z]) => x >= c.x0 - margin && x <= c.x1 + margin && z >= c.z0 - margin && z <= c.z1 + margin)) lift = Math.min(lift ?? Infinity, c.under);
  }
  return lift;
}

/** A solid of any outline (a wall along its real line): ring of [x, z], solid from `bottom` (default: far below the ground) to `top`, both above the base. */
export interface LandmarkWall { ring: [number, number][]; top: number; bottom?: number }

export interface Landmark {
  zone: ZoneId;
  /** OSM id of the building the model replaces. */
  buildingId: string;
  /** Model URL relative to the page (the GLB is authored in world coordinates). */
  url: string;
  solids: Solid[];
  /** Solids the manifest's boxes cannot express, added by game code when the manifest is loaded (the Rose Bowl: rosebowl/collision.ts). */
  walls?: LandmarkWall[];
  /** Indices into `solids` of the boxes that `walls` stand in for: listed as authored, but NOT in the scene's collider. */
  replacedSolids?: ReadonlySet<number>;
  /** The manifest's walkable ramps (steps, landings, rows), as authored (groundAt() serves them). */
  ramps: readonly Ramp[];
  /** Walk-under boxes of the manifest (see LandmarkManifest.clearances). */
  clearances?: ReadonlyArray<Clearance>;
  /** Light model shown at a distance; when set, `url` is loaded only near the player. */
  farUrl?: string;
  center?: [number, number];
  radius?: number;
  /** Floor height at (x, z) on the landmark's grounds, or null when not on them. */
  groundAt(x: number, z: number): number | null;
  /**
   * The model IS the place people walk in (a stadium: seating rows and aisles as ramps inside the footprint), not a
   * dressed-up building: the footprint is no collision prism (the manifest's solids are), and the model is loaded on
   * every graphics setting — without it there would be nothing to stand on. Manifests with STRUCTURAL_RAMPS or more ramps.
   */
  structural: boolean;
}

/** See Landmark.structural (Powell and Kerckhoff have 2 ramps: their front steps; Drake Stadium 76; the Rose Bowl 13,278). */
export const STRUCTURAL_RAMPS = 8;
/** Ramp lists longer than this are looked up through a uniform grid instead of one by one. */
const INDEX_RAMPS = 24, INDEX_CELL = 4;

export function rampHeight(r: Ramp, x: number, z: number): number | null {
  if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) return null;
  const a = r.axis === 'x' ? x : z;
  const t = r.a1 === r.a0 ? 1 : Math.min(1, Math.max(0, (a - r.a0) / (r.a1 - r.a0)));
  return r.h0 + (r.h1 - r.h0) * t;
}

export function landmarkFromManifest(m: LandmarkManifest): Landmark {
  const ramps = m.ramps;
  // many ramps (a stadium's rows): a uniform grid of the ramps touching each cell, built on first use
  let grid: Map<number, Ramp[]> | null = null, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const cellOf = (x: number, z: number): number => (Math.floor(x / INDEX_CELL) + 32768) * 65536 + (Math.floor(z / INDEX_CELL) + 32768);
  const build = (): Map<number, Ramp[]> => {
    const g = new Map<number, Ramp[]>();
    for (const r of ramps) {
      minX = Math.min(minX, r.x0); maxX = Math.max(maxX, r.x1); minZ = Math.min(minZ, r.z0); maxZ = Math.max(maxZ, r.z1);
      for (let i = Math.floor(r.x0 / INDEX_CELL); i <= Math.floor(r.x1 / INDEX_CELL); i++) {
        for (let j = Math.floor(r.z0 / INDEX_CELL); j <= Math.floor(r.z1 / INDEX_CELL); j++) {
          const k = (i + 32768) * 65536 + (j + 32768), list = g.get(k);
          if (list) list.push(r); else g.set(k, [r]);
        }
      }
    }
    return g;
  };
  return {
    zone: m.zone,
    buildingId: m.buildingId,
    url: m.url,
    solids: m.solids,
    ramps,
    clearances: m.clearances,
    farUrl: m.farUrl,
    center: m.center,
    radius: m.radius,
    structural: !!m.buildingId && ramps.length >= STRUCTURAL_RAMPS,
    groundAt(x, z) {
      let list: Ramp[] | undefined = ramps;
      if (ramps.length > INDEX_RAMPS) {
        grid ??= build();
        if (x < minX || x > maxX || z < minZ || z > maxZ) return null;
        list = grid.get(cellOf(x, z));
        if (!list) return null;
      }
      let best: number | null = null;
      for (let i = 0; i < list.length; i++) {
        const h = rampHeight(list[i], x, z);
        if (h !== null && (best === null || h > best)) best = h;
      }
      return best;
    },
  };
}

// Every exported building drops a manifest next to this file; nothing to register by hand.
// (Except the manifests of other zones' big models, LAZY below: megabytes of ramps that the start zone never needs.)
const manifests = import.meta.glob<LandmarkManifest>(['./landmarks/*.json', './landmarks/gen/*.json', '!./landmarks/rose_bowl.json'], { eager: true, import: 'default' });

export const LANDMARKS: Landmark[] = Object.keys(manifests).sort().map((k) => landmarkFromManifest(manifests[k]));

/** Manifests fetched when their zone is first loaded (loadZoneLandmarks), per zone. */
const lazyManifests = import.meta.glob<LandmarkManifest>('./landmarks/rose_bowl.json', { import: 'default' });
const LAZY: Partial<Record<ZoneId, Array<() => Promise<Landmark>>>> = {
  // the Rose Bowl's walls that run diagonally, its fence and its pavilion: rosebowl/collision.ts (loaded with the manifest)
  rosebowl: Object.values(lazyManifests).map((load) => async () => {
    const [m, fix] = await Promise.all([load(), import('../rosebowl/collision.ts')]);
    return fix.withRoseBowlCollision(landmarkFromManifest(m));
  }),
};
const lazyLoads = new Map<ZoneId, Promise<void>>();
/**
 * Make a zone's landmarks known before its exterior scene is built (Game.setZone / preloadZone await this): adds
 * the zone's lazily loaded manifests to LANDMARKS. Never rejects — a manifest that fails to load is reported and
 * its building stays an extruded block.
 */
export function loadZoneLandmarks(zone: ZoneId): Promise<void> {
  let p = lazyLoads.get(zone);
  if (!p) {
    p = Promise.all((LAZY[zone] ?? []).map((load) => load().then((lm) => { LANDMARKS.push(lm); })
      .catch((err) => console.warn(`[landmarks] a manifest of zone ${zone} failed to load`, err)))).then(() => undefined);
    lazyLoads.set(zone, p);
  }
  return p;
}

export function landmarkById(buildingId: string): Landmark | undefined {
  return LANDMARKS.find((l) => l.buildingId === buildingId);
}

export function landmarksFor(zone: ZoneId, buildingIds: Iterable<string>): Landmark[] {
  const ids = new Set(buildingIds);
  // Generated (procgen, farUrl) forms have no courtyard voids: their part polygons cover the courts OSM maps as holes
  // (courtyard audit 2026-12). Buildings with an open court (courtyards/apply.ts) keep their holed extrusion instead.
  return LANDMARKS.filter((l) => l.zone === zone && ids.has(l.buildingId) && !(l.farUrl && COURTYARD_BUILDINGS.has(l.buildingId)));
}

/** Distance LOD with hysteresis: full detail inside NEAR_IN metres of the building's edge, back to
 *  the light model beyond NEAR_OUT, unchanged in between (so walking along the boundary doesn't
 *  reload it every frame). */
export const NEAR_IN = 180;
export const NEAR_OUT = 260;
export function lodWantsNear(lm: Pick<Landmark, 'center' | 'radius'>, x: number, z: number, isNear: boolean): boolean {
  if (!lm.center) return true;
  const d = Math.hypot(x - lm.center[0], z - lm.center[1]) - (lm.radius ?? 0);
  return isNear ? d < NEAR_OUT : d < NEAR_IN;
}

// ---------------------------------------------------------------- distance streaming of building landmark models
// The exterior scene keeps a building landmark's GLB only while the player is near it (exteriorScene.ts
// updateLandmarkStreaming); beyond that the building is its plain extrusion. Collision and walk surfaces never depend
// on it. The decisions are pure and live here: tests/world/landmark-streaming.test.ts.

/** Distances (m, from the building's bounding circle) at which a landmark model is fetched / freed. */
export interface StreamRadii {
  /** Fetch inside this, free beyond `unload`; unchanged in between (hysteresis). */
  load: number; unload: number;
  /** The same for Landmark.structural models (walked IN: they must be there well before the player arrives). */
  structuralLoad: number; structuralUnload: number;
}
/** How much further out than `load` a model is freed again. */
export const STREAM_HYSTERESIS = 120;
/** How much earlier a structural model (parking deck, stadium) is fetched than an ordinary one. */
export const STRUCTURAL_EXTRA = 150;
/** GLB downloads / decodes running at once (each decodes Draco geometry and up to 4096 px atlases). */
export const MAX_LANDMARK_LOADS = 2;

/**
 * Radii from the preset's draw distance: half of it, never under 250 m (the phone preset's fog starts there) nor
 * over 700 m (phone 500 -> 250, laptop 1000 -> 500, desktop 2000 -> 700).
 */
export function streamRadii(drawDistance: number): StreamRadii {
  const load = Math.min(700, Math.max(250, drawDistance * 0.5));
  return { load, unload: load + STREAM_HYSTERESIS, structuralLoad: load + STRUCTURAL_EXTRA, structuralUnload: load + STRUCTURAL_EXTRA + STREAM_HYSTERESIS };
}

/** Distance from (x, z) to a bounding circle's edge (negative inside). */
export function edgeDistance(center: readonly [number, number], radius: number, x: number, z: number): number {
  return Math.hypot(x - center[0], z - center[1]) - radius;
}

/** Should the model be present? `held` = it is loaded or being loaded now (the hysteresis memory). */
export function streamWants(dist: number, structural: boolean, held: boolean, r: StreamRadii): boolean {
  return dist < (structural ? (held ? r.structuralUnload : r.structuralLoad) : (held ? r.unload : r.load));
}

export interface StreamItem<K> { key: K; dist: number; structural: boolean; state: 'unloaded' | 'loading' | 'loaded' }
/**
 * What to do this tick: `unload` every loaded model that is no longer wanted; `load` the wanted unloaded ones,
 * nearest first, but only as many as keep the number of running loads within `maxLoads`.
 */
export function planStreaming<K>(items: ReadonlyArray<StreamItem<K>>, r: StreamRadii, maxLoads = MAX_LANDMARK_LOADS): { load: K[]; unload: K[] } {
  const unload: K[] = [], want: StreamItem<K>[] = [];
  let running = 0;
  for (const it of items) {
    if (it.state === 'loading') running++;
    else if (it.state === 'loaded') { if (!streamWants(it.dist, it.structural, true, r)) unload.push(it.key); }
    else if (streamWants(it.dist, it.structural, false, r)) want.push(it);
  }
  want.sort((a, b) => a.dist - b.dist);
  return { load: want.slice(0, Math.max(0, maxLoads - running)).map((it) => it.key), unload };
}

// ---------------------------------------------------------------- texture size cap
/** Size a w x h image is drawn down to so that its longer side is at most `cap` (aspect kept); null = as it is. */
export function cappedSize(w: number, h: number, cap: number): [number, number] | null {
  const m = Math.max(w, h);
  if (!(cap > 0) || !Number.isFinite(cap) || m <= cap) return null;
  const k = cap / m;
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

const TEXTURE_SLOTS = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap'] as const;
/** Every texture of a model, once each. */
export function modelTextures(root: THREE.Object3D): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const std = m as THREE.MeshStandardMaterial;
      for (const k of TEXTURE_SLOTS) { const t = std[k]; if (t) out.add(t); }
    }
  });
  return out;
}

/** GPU bytes of a model's textures (RGBA8 with a full mip chain), an estimate for reports and tests. */
export function modelTextureBytes(root: THREE.Object3D): number {
  let bytes = 0;
  for (const t of modelTextures(root)) {
    const img = t.image as { width?: number; height?: number } | undefined;
    if (img?.width && img.height) bytes += img.width * img.height * 4 * (t.generateMipmaps ? 4 / 3 : 1);
  }
  return Math.round(bytes);
}

/**
 * Draw every image of the model that is larger than `cap` down to it BEFORE the texture is first uploaded (the
 * atlases are authored at up to 4096 px: 85 MB each on the GPU with mips; a phone gets 1024 px = 5 MB).
 * The files are not touched. Returns the number of images made smaller.
 */
async function capTextures(root: THREE.Object3D, cap: number): Promise<number> {
  if (!Number.isFinite(cap) || cap <= 0) return 0;
  const done = new Map<unknown, unknown>();
  let n = 0;
  for (const t of modelTextures(root)) {
    const img = t.image as (ImageBitmap | HTMLImageElement | HTMLCanvasElement) | undefined;
    const size = img && cappedSize(img.width, img.height, cap);
    if (!img || !size) continue;
    let small = done.get(img);
    if (!small) {
      try {
        small = await createImageBitmap(img, { resizeWidth: size[0], resizeHeight: size[1], resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      } catch {
        const canvas = document.createElement('canvas');
        canvas.width = size[0]; canvas.height = size[1];
        canvas.getContext('2d')!.drawImage(img, 0, 0, size[0], size[1]);
        small = canvas;
      }
      done.set(img, small);
      n++;
    }
    t.image = small;
    t.needsUpdate = true;
  }
  for (const img of done.keys()) (img as { close?: () => void }).close?.();
  return n;
}

/** Free a loaded model's GPU resources (geometry, materials, textures). */
export function disposeModel(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const std = m as THREE.MeshStandardMaterial;
      for (const k of TEXTURE_SLOTS) {
        const t = std[k];
        if (!t) continue;
        // GPU side only. The decoded ImageBitmap is NOT closed here: three.js uploads a disposed texture again if
        // its mesh is ever drawn again (a kept scene after a zone change, a shared material), and a closed bitmap
        // then fails the upload ("source data has been detached"). Unreferenced bitmaps are collected.
        t.dispose();
      }
      m.dispose();
    }
  });
}

let loader: GLTFLoader | null = null;
export function gltfLoader(): GLTFLoader {
  if (!loader) {
    const draco = new DRACOLoader();
    draco.setDecoderPath('draco/');
    loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
  }
  return loader;
}

/** Total size of the GLB files kept in memory as downloaded (compressed; every landmark of the campus is 27 MB). */
export const MODEL_CACHE_BYTES = 32 * 1024 * 1024;
/**
 * Least-recently-used byte cache, pure (tests/world/landmark-streaming.test.ts): the streamed models are freed from
 * the GPU when the player leaves and parsed again from these bytes when they come back — walking back and forth
 * does not download a file twice.
 */
export class ByteCache<V extends { byteLength: number }> {
  private map = new Map<string, V>();
  bytes = 0;
  constructor(readonly limit: number) {}
  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v) { this.map.delete(key); this.map.set(key, v); } // newest last
    return v;
  }
  set(key: string, v: V): void {
    const old = this.map.get(key);
    if (old) { this.bytes -= old.byteLength; this.map.delete(key); }
    if (v.byteLength > this.limit) return;
    this.map.set(key, v); this.bytes += v.byteLength;
    for (const [k, o] of this.map) {
      if (this.bytes <= this.limit) break;
      this.map.delete(k); this.bytes -= o.byteLength;
    }
  }
  get size(): number { return this.map.size; }
}
const modelBytes = new ByteCache<ArrayBuffer>(MODEL_CACHE_BYTES);
const modelFetches = new Map<string, Promise<ArrayBuffer>>();
/** The file of a model: from memory, from a download already running, or fetched now. */
function fetchModel(url: string): Promise<ArrayBuffer> {
  const hit = modelBytes.get(url);
  if (hit) return Promise.resolve(hit);
  let p = modelFetches.get(url);
  if (!p) {
    p = fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.arrayBuffer(); })
      .then((buf) => { modelBytes.set(url, buf); return buf; })
      .finally(() => { modelFetches.delete(url); });
    modelFetches.set(url, p);
  }
  return p;
}

/**
 * Campus-wide corrections to the generated models' kit materials (by name), checked against the
 * real-photo benchmark: UCLA's flat roofs are light gravel / white membrane (the kit's warm tar read
 * brown from above), and windows read as pale reflective glass, not black holes.
 */
function retune(m: THREE.MeshStandardMaterial): void {
  if (m.name === 'ucla_flatroof') m.color.setRGB(0.72, 0.70, 0.66, THREE.SRGBColorSpace);
  else if (m.name === 'ucla_glass') { m.color.setScalar(3.2); m.roughness = 0.3; }
}

/**
 * Load a landmark model, ready to add to the scene (static, shadow casting and receiving).
 * `maxTextureSize`: longest side (px) its textures are uploaded at (WorldQuality.landmarkTextureSize); larger
 * images are drawn down at load time.
 */
export async function loadLandmarkModel(lm: Landmark, anisotropy = 8, url = lm.url, maxTextureSize = Infinity): Promise<THREE.Group> {
  const gltf = await gltfLoader().parseAsync(await fetchModel(url), THREE.LoaderUtils.extractUrlBase(url));
  await capTextures(gltf.scene, maxTextureSize);
  const group = new THREE.Group();
  group.name = `landmark:${lm.buildingId}`;
  group.add(gltf.scene);
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const std = m as THREE.MeshStandardMaterial;
      for (const t of [std.map, std.normalMap, std.aoMap]) if (t) t.anisotropy = anisotropy;
      retune(std);
    }
  });
  group.updateMatrixWorld(true);
  group.traverse((o) => { o.matrixAutoUpdate = false; });
  return group;
}
