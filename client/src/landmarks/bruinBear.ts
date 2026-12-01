// BRUIN BEAR — an original stylised low-poly bronze grizzly walking on all fours on a stone plinth,
// at the statue node in Bruin Plaza (POI node/566579946). See _outdoor_bearShape.ts for the form.
import * as THREE from 'three';
import type { Poi } from '../../../shared/types.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel } from './types.ts';
import { addBear, addBearLow, BEAR_AUTHORED_X, BEAR_DIMENSIONS } from './_outdoor_bearShape.ts';
import { Disposables, makeMottleTexture, OutdoorMesh, PAL, texturedMaterial } from './_outdoor_mesh.ts';
import { finiteGround, pointInRing, rectRing, yawOf } from './_outdoor_util.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export const BRUIN_BEAR_POI_ID = 'node/566579946';
export const BRUIN_BEAR_FALLBACK_POS: [number, number] = [-93.4, 6.5];

export interface BruinBearOptions {
  /** Direction the bear walks toward, as a three.js yaw (0 = north, +π/2 = west, -π/2 = east). Default: east, toward Bruin Walk. */
  headingYaw?: number;
}

export interface BruinBearModel extends LandmarkModel {
  baseY: number;
  /** Bronze dimensions in metres. */
  dimensions: { length: number; height: number; width: number };
  plinthHeight: number;
  triangles: number;
}

function findBear(pois: Poi[]): Poi | undefined {
  return pois.find((p) => p.id === BRUIN_BEAR_POI_ID) ?? pois.find((p) => p.kind === 'statue' && /bruin bear/i.test(p.name ?? ''));
}

export function createBruinBear(input: LandmarkInput, opts: BruinBearOptions = {}): BruinBearModel {
  const q = input.quality;
  const poi = findBear(input.pois);
  const at = poi?.pos;
  const [cx, cz] = at && Number.isFinite(at[0]) && Number.isFinite(at[1]) ? at : BRUIN_BEAR_FALLBACK_POS;
  const heading = Number.isFinite(opts.headingYaw) ? opts.headingYaw! : -Math.PI / 2;
  // unit vector the bear faces (yaw 0 = -z)
  const fx = -Math.sin(heading), fz = -Math.cos(heading);

  const plinthL = 4.0, plinthW = 1.7, plinthH = 0.6, skirt = 0.8;
  let baseY = 0;
  const ground = finiteGround(input.groundAt);
  if (ground) {
    baseY = ground(cx, cz);
    for (const p of rectRing(cx, cz, plinthL / 2, plinthW / 2, fx, fz)) baseY = Math.max(baseY, ground(p[0], p[1]));
  }

  const res = new Disposables();
  const bronze = new OutdoorMesh();
  bronze.uvScaleU = bronze.uvScaleV = 0.9;
  const stone = new OutdoorMesh();
  stone.uvScaleU = stone.uvScaleV = 1.4;

  // plinth: rough two-course stone block with a bronze name plate on the long sides
  stone.box(0, -skirt, 0, plinthL + 0.3, skirt + 0.22, plinthW + 0.3, PAL.stoneDark);
  stone.box(0, 0.22, 0, plinthL, plinthH - 0.22, plinthW, PAL.stone);
  for (const s of [-1, 1]) stone.box(0, 0.3, s * (plinthW / 2 + 0.012), 1.1, 0.22, 0.03, PAL.plaque);

  // bear: scale the authored nose-to-tail length to the documented one, centre on the plinth
  const authoredLength = BEAR_AUTHORED_X[1] - BEAR_AUTHORED_X[0], authoredCentre = (BEAR_AUTHORED_X[0] + BEAR_AUTHORED_X[1]) / 2;
  const sx = BEAR_DIMENSIONS.length / authoredLength;
  const local = new THREE.Matrix4().makeScale(sx, 1, 1).setPosition(-authoredCentre * sx, plinthH, 0);
  addBear(bronze, q, local);

  const root = new THREE.Group();
  root.position.set(cx, baseY, cz);
  // local +x must point along (fx, fz): rotation.y = φ maps +x to (cos φ, -sin φ)
  root.rotation.y = Math.atan2(-fz, fx);
  const bronzeMat = res.add(texturedMaterial(res.add(makeMottleTexture(566, 0.26)), 0.5, 0.35));
  const stoneMat = res.add(texturedMaterial(res.add(makeMottleTexture(579, 0.28)), 0.95));
  const triangles = bronze.triangleCount + stone.triangleCount;
  const mBear = new THREE.Mesh(res.add(bronze.build()), bronzeMat);
  mBear.name = 'bruin-bear-bronze';
  const mStone = new THREE.Mesh(res.add(stone.build()), stoneMat);
  mStone.name = 'bruin-bear-plinth';
  mBear.castShadow = mBear.receiveShadow = true;
  mStone.castShadow = mStone.receiveShadow = true;
  root.add(mBear, mStone);
  const group = new THREE.Group();
  group.name = 'landmark:bruin-bear';
  group.add(root);

  const low = new OutdoorMesh();
  low.box(0, -skirt, 0, plinthL, plinthH + skirt, plinthW, PAL.stone);
  addBearLow(low, local);
  const lowMesh = new THREE.Mesh(res.add(low.build()), res.add(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true })));
  lowMesh.position.copy(root.position);
  lowMesh.rotation.copy(root.rotation);
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:bruin-bear:low';
  lowGroup.add(lowMesh);

  const plinthRing = rectRing(cx, cz, plinthL / 2, plinthW / 2, fx, fz);
  const bodyRing = rectRing(cx, cz, BEAR_DIMENSIONS.length / 2 - 0.1, 0.42, fx, fz);
  const bearTop = baseY + plinthH + BEAR_DIMENSIONS.height;
  // plaque stands off the bear's left flank, facing outward
  const sideX = fz, sideZ = -fx;
  return {
    id: 'bruin-bear',
    name: poi?.name ?? 'Bruin Bear',
    group, lowGroup,
    lodDistance: 110,
    solids: [
      { ring: plinthRing, bottom: baseY - skirt, top: baseY + plinthH },
      { ring: bodyRing, bottom: baseY + plinthH, top: bearTop - 0.25 },
    ],
    surfaceAt: (x: number, z: number) => (pointInRing(x, z, bodyRing) ? bearTop - 0.25 : pointInRing(x, z, plinthRing) ? baseY + plinthH : undefined),
    grapplePoints: [[cx + fx * 0.45, bearTop, cz + fz * 0.45]],
    plaque: { pos: [cx + sideX * (plinthW / 2 + 1.1), baseY + 1.0, cz + sideZ * (plinthW / 2 + 1.1)], facing: yawOf(sideX, sideZ) },
    replaces: [],
    dispose: () => res.dispose(),
    baseY,
    dimensions: { ...BEAR_DIMENSIONS },
    plinthHeight: plinthH,
    triangles,
  };
}

export const bruinBearFactory: LandmarkFactory = (input) => createBruinBear(input);
