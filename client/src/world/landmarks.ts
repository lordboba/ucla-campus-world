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
}

export interface Landmark {
  zone: ZoneId;
  /** OSM id of the building the model replaces. */
  buildingId: string;
  /** Model URL relative to the page (the GLB is authored in world coordinates). */
  url: string;
  solids: Solid[];
  /** The manifest's walkable ramps (steps, landings, rows), as authored (groundAt() serves them). */
  ramps: readonly Ramp[];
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
const LAZY: Partial<Record<ZoneId, Array<() => Promise<LandmarkManifest>>>> = {
  rosebowl: Object.values(lazyManifests),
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
    p = Promise.all((LAZY[zone] ?? []).map((load) => load().then((m) => { LANDMARKS.push(landmarkFromManifest(m)); })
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

/** Free a loaded model's GPU resources (geometry, materials, textures). */
export function disposeModel(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const std = m as THREE.MeshStandardMaterial;
      for (const t of [std.map, std.normalMap, std.aoMap, std.roughnessMap, std.metalnessMap]) t?.dispose();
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

/**
 * Campus-wide corrections to the generated models' kit materials (by name), checked against the
 * real-photo benchmark: UCLA's flat roofs are light gravel / white membrane (the kit's warm tar read
 * brown from above), and windows read as pale reflective glass, not black holes.
 */
function retune(m: THREE.MeshStandardMaterial): void {
  if (m.name === 'ucla_flatroof') m.color.setRGB(0.72, 0.70, 0.66, THREE.SRGBColorSpace);
  else if (m.name === 'ucla_glass') { m.color.setScalar(3.2); m.roughness = 0.3; }
}

/** Load a landmark model, ready to add to the scene (static, shadow casting and receiving). */
export async function loadLandmarkModel(lm: Landmark, anisotropy = 8, url = lm.url): Promise<THREE.Group> {
  const gltf = await gltfLoader().loadAsync(url);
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
