// INVERTED FOUNTAIN (south campus science court) — instead of shooting up, water wells up
// around the perimeter of a shallow bowl of rounded river rock, runs INWARD over the stones and plunges
// down a central well. Built from the OSM fountain ring (POI way/521857915); animated with a cheap
// custom shader (flow toward the centre, foam at the drop), stones are one InstancedMesh.
import * as THREE from 'three';
import type { Poi } from '../../../shared/types.ts';
import type { LandmarkFactory, LandmarkInput, LandmarkModel } from './types.ts';
import { INVERTED_FALLBACK_RING, INVERTED_POI_ID, invertedFountainGeom, usableFountainRing, type InvertedGeom } from './_outdoor_fountainGeom.ts';
import { Disposables, makeBrickTexture, makeMottleTexture, OutdoorMesh, PAL, texturedMaterial } from './_outdoor_mesh.ts';
import { createSpray, createWaterMaterial } from './_outdoor_water.ts';
import { byQuality, circleRing, finiteGround, makeRng } from './_outdoor_util.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export interface InvertedFountainModel extends LandmarkModel {
  geom: InvertedGeom;
  /** Height of the landmark base in the frame of `groundAt` (highest ground under the rim). */
  baseY: number;
  /** Number of instanced stones. */
  stoneCount: number;
  triangles: number;
  /** Terrain adjustment: keeps the ground mesh below the bowl and out of the well. */
  carveGround(x: number, z: number, groundY: number): number;
}

function findRing(pois: Poi[]): Poi | undefined {
  // a degenerate / absurd ring (collapsed, NaN, < 1.5 m radius) falls back to the built-in real outline
  return pois.find((p) => p.id === INVERTED_POI_ID && usableFountainRing(p.ring))
    ?? pois.find((p) => p.kind === 'fountain' && usableFountainRing(p.ring) && /inverted/i.test(p.name ?? ''));
}

export function createInvertedFountain(input: LandmarkInput): InvertedFountainModel {
  const q = input.quality;
  const poi = findRing(input.pois);
  const ring = poi?.ring ?? INVERTED_FALLBACK_RING;
  const geom = invertedFountainGeom(ring);
  const { cx, cz, rOuter, rBowl, rWell, rimHeight, bowlLip, wellDepth, bowlAt } = geom;

  // seat on the highest ground under the rim so the terrain never buries the bowl
  let baseY = 0;
  const ground = finiteGround(input.groundAt);
  if (ground) {
    baseY = ground(cx, cz);
    for (const p of ring) baseY = Math.max(baseY, ground(p[0], p[1]));
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      baseY = Math.max(baseY, ground(cx + Math.cos(a) * rOuter, cz + Math.sin(a) * rOuter));
    }
  }

  const res = new Disposables();
  const seg = byQuality(q, 24, 40, 56);
  const skirt = 1.3;
  const brick = new OutdoorMesh();
  const plain = new OutdoorMesh();
  plain.uvScaleU = plain.uvScaleV = 1.8;
  const v2 = (r: number, y: number): THREE.Vector2 => new THREE.Vector2(r, y);
  const lathe = (pts: THREE.Vector2[], target: OutdoorMesh, color: number, smooth = true): void => {
    const g = new THREE.LatheGeometry(pts, seg);
    target.add(g, null, color, smooth);
    g.dispose();
  };

  // rim: brick outside, concrete seat on top, plastered inner face down to the bowl
  lathe([v2(rOuter, -skirt), v2(rOuter, rimHeight - 0.1)], brick, PAL.brick);
  lathe([v2(rOuter + 0.05, rimHeight - 0.1), v2(rOuter + 0.05, rimHeight)], plain, PAL.concrete);
  lathe([v2(rOuter + 0.05, rimHeight), v2(rBowl - 0.05, rimHeight)], plain, PAL.concrete, false);
  lathe([v2(rBowl - 0.05, rimHeight), v2(rBowl - 0.05, geom.bowlEdge - 0.12)], plain, PAL.concreteDark);
  // dark wet bed under the stones
  const bedSteps = byQuality(q, 3, 5, 6);
  const bed: THREE.Vector2[] = [];
  for (let i = 0; i <= bedSteps; i++) { const r = rBowl - ((rBowl - rWell) * i) / bedSteps; bed.push(v2(r, bowlAt(r) - 0.02)); }
  lathe(bed, plain, 0x4b4a43);
  // collar of the well
  lathe([v2(rWell + 0.02, bowlLip - 0.02), v2(rWell, bowlLip - 0.3)], plain, 0x3a3a35);

  // ------------------------------------------------------------ stones (one instanced draw call)
  const stoneCount = byQuality(q, 300, 650, 1100);
  const sizeBoost = byQuality(q, 1.55, 1.22, 1.0);
  const stoneGeo = res.add(new THREE.SphereGeometry(1, byQuality(q, 6, 7, 8), 2, 0, Math.PI * 2, 0, Math.PI * 0.55));
  const stoneMat = res.add(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.0 }));
  const stones = new THREE.InstancedMesh(stoneGeo, stoneMat, stoneCount);
  stones.name = 'inverted-stones';
  {
    const rnd = makeRng(521857915);
    const m = new THREE.Matrix4(), qt = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    const eul = new THREE.Euler(), col = new THREE.Color();
    const tones = [0x8f8a80, 0x6f6c66, 0xa39a88, 0x7d7468, 0x5d5b58, 0x9a8b78, 0xb3ab9c, 0x6a5f55];
    const lipStones = Math.min(stoneCount, byQuality(q, 10, 14, 18));
    const r0 = rWell + 0.2, r1 = rBowl - 0.12;
    for (let i = 0; i < stoneCount; i++) {
      let r: number, a: number, rad: number;
      if (i < lipStones) { // a ring of bigger stones crowding the lip
        a = ((i + rnd() * 0.5) / lipStones) * Math.PI * 2;
        r = rWell + 0.16 + rnd() * 0.12;
        rad = 0.24 + rnd() * 0.1;
      } else {
        a = rnd() * Math.PI * 2;
        r = Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * rnd());
        const u = rnd();
        rad = (0.12 + 0.22 * u * u) * sizeBoost;
      }
      const sy = rad * (0.5 + rnd() * 0.4);
      pos.set(Math.cos(a) * r, bowlAt(r) - sy * 0.22, Math.sin(a) * r);
      eul.set((rnd() - 0.5) * 0.3, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.3);
      scl.set(rad * (1 + rnd() * 0.5), sy, rad);
      m.compose(pos, qt.setFromEuler(eul), scl);
      stones.setMatrixAt(i, m);
      col.set(tones[Math.floor(rnd() * tones.length)]!).multiplyScalar(0.8 + rnd() * 0.35);
      stones.setColorAt(i, col);
    }
    stones.instanceMatrix.needsUpdate = true;
    if (stones.instanceColor) stones.instanceColor.needsUpdate = true;
    stones.computeBoundingSphere();
  }

  // ------------------------------------------------------------ water
  const waterLift = 0.075;
  const wSteps = byQuality(q, 4, 6, 8);
  const wPts: THREE.Vector2[] = [];
  for (let i = 0; i <= wSteps; i++) { const r = rBowl - 0.04 - ((rBowl - 0.04 - (rWell - 0.03)) * i) / wSteps; wPts.push(v2(r, bowlAt(r) + waterLift * (i === wSteps ? 0.4 : 1))); }
  const sheetMat = res.add(createWaterMaterial('inward', { radius: rBowl, inner: rWell, speed: 1, deep: 0x173c46, shallow: 0x4f97a3 }));
  const sheet = new THREE.Mesh(res.add(new THREE.LatheGeometry(wPts, seg)), sheetMat);
  sheet.name = 'inverted-water';
  sheet.renderOrder = 2;
  const fallMat = res.add(createWaterMaterial('fall', { speed: 1, deep: 0x16363d, shallow: 0x4f97a3 }));
  const fallGeo = res.add(new THREE.CylinderGeometry(rWell - 0.02, rWell - 0.02, wellDepth, seg, 1, true));
  fallGeo.translate(0, bowlLip + waterLift * 0.4 - wellDepth / 2, 0);
  const fall = new THREE.Mesh(fallGeo, fallMat);
  fall.name = 'inverted-fall';
  const poolMat = res.add(createWaterMaterial('pool', { radius: rWell, speed: 1, deep: 0x16363d }));
  const poolGeo = res.add(new THREE.CircleGeometry(rWell, Math.max(12, seg / 2)));
  poolGeo.rotateX(-Math.PI / 2);
  poolGeo.translate(0, bowlLip - wellDepth + 0.25, 0);
  const pool = new THREE.Mesh(poolGeo, poolMat);
  pool.name = 'inverted-pool';
  const animated: THREE.ShaderMaterial[] = [sheetMat, fallMat, poolMat];

  // ------------------------------------------------------------ assemble (root is centred on the fountain axis)
  const root = new THREE.Group();
  root.position.set(cx, baseY, cz);
  const brickMat = res.add(texturedMaterial(res.add(makeBrickTexture()), 0.92));
  const plainMat = res.add(texturedMaterial(res.add(makeMottleTexture(521, 0.2)), 0.85));
  let triangles = brick.triangleCount + plain.triangleCount + stoneCount * (stoneGeo.index ? stoneGeo.index.count / 3 : 0)
    + (sheet.geometry.index ? sheet.geometry.index.count / 3 : 0) + (fallGeo.index ? fallGeo.index.count / 3 : 0) + (poolGeo.index ? poolGeo.index.count / 3 : 0);
  const mBrick = new THREE.Mesh(res.add(brick.build()), brickMat);
  const mPlain = new THREE.Mesh(res.add(plain.build()), plainMat);
  mBrick.castShadow = mBrick.receiveShadow = true;
  mPlain.receiveShadow = true;
  stones.receiveShadow = true;
  root.add(mBrick, mPlain, stones, pool, fall, sheet);
  if (q === 'desktop') {
    const mist = createSpray([{ origin: [0, bowlLip - 0.5, 0], velocity: [0, 0.55, 0], spread: 0.22, jitter: rWell * 0.6, count: 44, life: 3.4 }],
      { gravity: -0.12, size: 1.0, opacity: 0.085, soft: true, color: 0xf2fbff, seed: 99 });
    mist.renderOrder = 3;
    res.add(mist.geometry); res.add(mist.material);
    animated.push(mist.material);
    root.add(mist);
  }
  triangles = Math.round(triangles);
  const group = new THREE.Group();
  group.name = 'landmark:inverted-fountain';
  group.add(root);

  // far LOD: rim + flat tinted disc
  const low = new OutdoorMesh();
  const lowSeg = 14;
  const lg1 = new THREE.CylinderGeometry(rOuter, rOuter, rimHeight + skirt, lowSeg, 1, true);
  low.add(lg1, new THREE.Matrix4().makeTranslation(0, (rimHeight - skirt) / 2, 0), PAL.brick, true);
  lg1.dispose();
  const lg2 = new THREE.RingGeometry(rWell, rOuter, lowSeg, 1);
  lg2.rotateX(-Math.PI / 2);
  low.add(lg2, new THREE.Matrix4().makeTranslation(0, rimHeight * 0.8, 0), 0x6f8f8f, false);
  lg2.dispose();
  const lg3 = new THREE.CircleGeometry(rWell, lowSeg);
  lg3.rotateX(-Math.PI / 2);
  low.add(lg3, new THREE.Matrix4().makeTranslation(0, rimHeight * 0.8, 0), 0x16363d, false);
  lg3.dispose();
  const lowMesh = new THREE.Mesh(res.add(low.build()), res.add(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true })));
  lowMesh.position.copy(root.position);
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:inverted-fountain:low';
  lowGroup.add(lowMesh);

  const surfaceAt = (x: number, z: number): number | undefined => {
    const r = Math.hypot(x - cx, z - cz);
    if (r > rOuter + 0.05) return undefined;
    if (r >= rBowl - 0.05) return baseY + rimHeight;
    // the well is covered by an invisible grate at lip height so nobody can fall in and get stuck
    return baseY + (r > rWell ? bowlAt(r) : bowlLip);
  };
  const carveGround = (x: number, z: number, groundY: number): number => {
    const r = Math.hypot(x - cx, z - cz);
    if (r >= rOuter) return groundY;
    if (r <= rBowl - 1) return Math.min(groundY, baseY - wellDepth - 0.6);
    return Math.min(groundY, baseY - 0.05);
  };

  return {
    id: 'inverted-fountain',
    name: poi?.name ?? 'Inverted Fountain',
    group, lowGroup,
    lodDistance: 140,
    // The rim is a 0.5 m seat the player steps onto via surfaceAt (the real fountain is walked into);
    // it is deliberately not a collision solid so nobody is ever fenced inside the bowl.
    solids: [],
    surfaceAt,
    grapplePoints: [],
    plaque: { pos: [cx, baseY + 1.0, cz + rOuter + 1.4], facing: Math.PI },
    replaces: [],
    update: (_dt: number, time: number) => {
      const t = Number.isFinite(time) ? time % 3600 : 0;
      for (let i = 0; i < animated.length; i++) animated[i]!.uniforms.uTime!.value = t;
    },
    dispose: () => { stones.dispose(); res.dispose(); },
    geom, baseY, stoneCount, triangles, carveGround,
  };
}

/** Collision-free rim outline, exported for integrators that want to draw it on a minimap. */
export function invertedFountainOutline(model: InvertedFountainModel, segments = 24): [number, number][] {
  return circleRing(model.geom.cx, model.geom.cz, model.geom.rOuter, segments);
}

export const invertedFountainFactory: LandmarkFactory = (input) => createInvertedFountain(input);
