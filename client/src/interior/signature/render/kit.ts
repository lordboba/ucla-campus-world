// What a customPart() callback receives (browser only). `THREE` is a curated subset of
// three.js, not the namespace: handing out `import * as THREE` as a value defeats
// tree-shaking and put the whole library (~150 kB minified) into the main chunk.
// Add a member here when a building needs one that is missing.

import {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry,
  DoubleSide, Euler, ExtrudeGeometry, Float32BufferAttribute, FrontSide, Group, IcosahedronGeometry, LatheGeometry, Matrix3, Matrix4,
  Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, Path, PlaneGeometry, Quaternion, RepeatWrapping, SRGBColorSpace, Shape,
  ShapeGeometry, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import type { SpaceRec } from '../types.ts';
import type { Batch } from './batch.ts';
import type { MaterialKit } from './materials.ts';

export const KIT_THREE = {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry,
  DoubleSide, Euler, ExtrudeGeometry, Float32BufferAttribute, FrontSide, Group, IcosahedronGeometry, LatheGeometry, Matrix3, Matrix4,
  Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, Path, PlaneGeometry, Quaternion, RepeatWrapping, SRGBColorSpace, Shape,
  ShapeGeometry, SphereGeometry, TorusGeometry, Vector2, Vector3,
} as const;
export type KitThree = typeof KIT_THREE;

/** Argument of a customPart() callback: three.js subset, the interior's merge batch and material cache, and the space. */
export interface RenderKit { THREE: KitThree; batch: Batch; kit: MaterialKit; space: SpaceRec }
