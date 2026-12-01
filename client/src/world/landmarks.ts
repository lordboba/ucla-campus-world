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
import { romanesqueOverride } from './landmarkTextures.ts';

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
  /** Light model shown at a distance; when set, `url` is loaded only near the player. */
  farUrl?: string;
  center?: [number, number];
  radius?: number;
  /** Floor height at (x, z) on the landmark's grounds, or null when not on them. */
  groundAt(x: number, z: number): number | null;
}

export function rampHeight(r: Ramp, x: number, z: number): number | null {
  if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) return null;
  const a = r.axis === 'x' ? x : z;
  const t = r.a1 === r.a0 ? 1 : Math.min(1, Math.max(0, (a - r.a0) / (r.a1 - r.a0)));
  return r.h0 + (r.h1 - r.h0) * t;
}

export function landmarkFromManifest(m: LandmarkManifest): Landmark {
  return {
    zone: m.zone,
    buildingId: m.buildingId,
    url: m.url,
    solids: m.solids,
    farUrl: m.farUrl,
    center: m.center,
    radius: m.radius,
    groundAt(x, z) {
      let best: number | null = null;
      for (const r of m.ramps) {
        const h = rampHeight(r, x, z);
        if (h !== null && (best === null || h > best)) best = h;
      }
      return best;
    },
  };
}

// Every exported building drops a manifest next to this file; nothing to register by hand.
const manifests = import.meta.glob<LandmarkManifest>(['./landmarks/*.json', './landmarks/gen/*.json'], { eager: true, import: 'default' });

export const LANDMARKS: Landmark[] = Object.keys(manifests).sort().map((k) => landmarkFromManifest(manifests[k]));

export function landmarkById(buildingId: string): Landmark | undefined {
  return LANDMARKS.find((l) => l.buildingId === buildingId);
}

export function landmarksFor(zone: ZoneId, buildingIds: Iterable<string>): Landmark[] {
  const ids = new Set(buildingIds);
  return LANDMARKS.filter((l) => l.zone === zone && ids.has(l.buildingId));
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
  const romanesque = romanesqueOverride(url);   // Royce / Powell only (see landmarkTextures.ts); null otherwise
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
  await romanesque?.(gltf.scene, anisotropy);
  group.updateMatrixWorld(true);
  group.traverse((o) => { o.matrixAutoUpdate = false; });
  return group;
}
