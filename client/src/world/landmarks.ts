// Landmarks: hand-built models (Blender → GLB, see tools/blender/) that replace the
// extruded OSM block of a specific building. The OSM footprint still provides the
// building's collision, label, entrances and interior; the landmark adds the model,
// extra solids for its grounds (hedges, stair walls) and a walkable height field
// for stairs and landings.

import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ZoneId } from '../../../shared/types.ts';

/** Axis-aligned solid: [minX, maxX, minZ, maxZ, top]. */
export type Solid = [number, number, number, number, number];

export interface Landmark {
  zone: ZoneId;
  /** OSM id of the building the model replaces. */
  buildingId: string;
  /** Model URL relative to the page (the GLB is authored in world coordinates). */
  url: string;
  solids: Solid[];
  /** Floor height at (x, z) on the landmark's grounds, or null when not on them. */
  groundAt(x: number, z: number): number | null;
}

// ---------------------------------------------------------------- Powell Library
// Entrance stair on the north front (tools/blender/powell.py): 10 risers of 0.15 m between
// z = -108.5 (foot) and z = -103.5, then a landing at +1.5 m up to the portal.
const STAIR = { x0: 160.5, x1: 175.4, foot: -108.5, top: -103.5, landing: -100.4, height: 1.5 } as const;

export function powellGround(x: number, z: number): number | null {
  if (x < STAIR.x0 || x > STAIR.x1 || z < STAIR.foot || z > STAIR.landing) return null;
  if (z >= STAIR.top) return STAIR.height;
  return STAIR.height * (z - STAIR.foot) / (STAIR.top - STAIR.foot);
}

const lampPosts: Solid[] = [118, 132, 146].flatMap((n): Solid[] => [
  [158.7, 159.1, -n - 0.2, -n + 0.2, 4.9],
  [176.2, 176.6, -n - 0.2, -n + 0.2, 4.9],
]);

export const POWELL: Landmark = {
  zone: 'ucla',
  buildingId: 'way/422876626',
  url: 'models/powell.glb',
  solids: [
    [134.4, 159.9, -103.87, -99.0, 1.3],   // hedge, west of the stair
    [176.0, 201.4, -103.87, -99.0, 1.3],   // hedge, east of the stair
    [159.9, 160.5, -108.95, -100.4, 2.25], // stair cheek walls
    [175.4, 176.0, -108.95, -100.4, 2.25],
    [165.4, 166.45, -101.2, -100.4, 9.0],  // portal piers
    [169.45, 170.5, -101.2, -100.4, 9.0],
    ...lampPosts,
  ],
  groundAt: powellGround,
};

export const LANDMARKS: Landmark[] = [POWELL];

export function landmarksFor(zone: ZoneId, buildingIds: Iterable<string>): Landmark[] {
  const ids = new Set(buildingIds);
  return LANDMARKS.filter((l) => l.zone === zone && ids.has(l.buildingId));
}

let loader: GLTFLoader | null = null;
function gltfLoader(): GLTFLoader {
  if (!loader) {
    const draco = new DRACOLoader();
    draco.setDecoderPath('draco/');
    loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
  }
  return loader;
}

/** Load a landmark model, ready to add to the scene (static, shadow casting and receiving). */
export async function loadLandmarkModel(lm: Landmark, anisotropy = 8): Promise<THREE.Group> {
  const gltf = await gltfLoader().loadAsync(lm.url);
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
    }
  });
  group.updateMatrixWorld(true);
  group.traverse((o) => { o.matrixAutoUpdate = false; });
  return group;
}
