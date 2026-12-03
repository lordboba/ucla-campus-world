// ARTHUR ASHE STUDENT HEALTH AND WELLNESS CENTER (way/422876522) — procedural exterior landmark.
// Captures the iconic Bruin Plaza / Bruin Walk focal tower & surrounding promenade:
//   - Signature white / warm-cream 4-story Bruin Walk tower at the south end of Ashe Center with
//     deeply recessed open-air central stairwell bay, two cantilevered angular balconies with dark
//     iron railings, open-frame gabled/pyramidal white roof, lush climbing ivy, and the
//     "ARTHUR ASHE STUDENT HEALTH AND WELLNESS CENTER" entrance sign panel
//   - Main clinical wing extending north with horizontal dark ribbon windows
//   - Bruin Walk promenade inlays (walkable red-brick squares), low brick-capped Meyerhoff Park
//     sitting wall, and the storm-felled Bruin Plaza pine stump + memorial plaque at (-49.5, -7.1).
//
// Pure TypeScript / Three.js (no Blender required). Supersedes the generated lidar slab
// (world/landmarks/gen/ashe_student_health_center.json, way/422876522) via PROCEDURAL_SUPERSEDES.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkInput, LandmarkSolid } from './types.ts';
import { GeoBatch, canvasTexture, countStats, disposeTree, hash01, pushOutside, ringArea, ringBBox, yawToward } from './_rooms_util.ts';
import { GlowSet, pickBuilding, usableBuilding, type TheaterModel } from './_rooms_theater.ts';

export const ASHE_OSM_ID = 'way/422876522';
export const ASHE_WING_HEIGHT = 13.8;
export const ASHE_TOWER_HEIGHT = 18.8;
const ASHE_INSIDE_HINT: XZ = [-75.5, -59.0];
const NAME_RE = /ashe/i;

/** Exact location of the iconic Bruin Plaza / SAC pine tree stump (fell in a brutal storm). */
export const FALLEN_PINE_POS: XZ = [-49.5, -7.1];
export const FALLEN_PINE_NOTE = 'Here stood the giant Bruin Plaza pine. It fell in a brutal winter storm, leaving this stump behind.';

const COL = {
  cream: 0xebe6dc,       // warm off-white stucco tower & clinical wing
  creamShade: 0xd5cec1,  // shaded soffit / pier recess
  recess: 0x22262b,      // deep shadowed central stairwell recess
  iron: 0x24282d,        // dark metal balcony railings, mullions, trash bins
  glassDay: 0x28333e,    // dark tinted clinical ribbon glass
  roof: 0x8e8b84,        // flat roof membrane
  ivy: 0x3b632d,         // lush ivy climbing the east flank & west base
  ivyLight: 0x527a39,    // sunlit ivy highlights
  brick: 0x9b4f3d,       // Bruin Walk red-brick inlays & Meyerhoff Park cap
  concrete: 0xc8c2b7,    // retaining wall base & stepped platform
  blueBox: 0x2a66a8,     // Bruin Walk newsrack
  bark: 0x5d432e,        // pine stump bark
  woodCut: 0xd4b483,     // fresh cut pine heartwood
  woodRing: 0xa88252,    // concentric growth ring accent
  bronze: 0x5e4930,      // memorial plaque post & plate
};

const SKIRT_BOTTOM = -3.5;

export function findAsheBuilding(buildings: Building[]): Building | undefined {
  return pickBuilding(buildings, ASHE_OSM_ID, NAME_RE, ASHE_INSIDE_HINT);
}

function edgeBasis(a: XZ, b: XZ, outerSign: number): {
  len: number; tx: number; tz: number; nx: number; nz: number; yaw: number;
} {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1;
  const tx = dx / len, tz = dz / len;
  const nx = (dz * outerSign) / len, nz = (-dx * outerSign) / len;
  const yaw = Math.atan2(-tz, tx);
  return { len, tx, tz, nx, nz, yaw };
}

function wallBox(
  batch: GeoBatch,
  a: XZ,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  yaw: number,
  u: number,
  cy: number,
  out: number,
  w: number,
  h: number,
  d: number,
  color: THREE.ColorRepresentation,
): void {
  batch.box(a[0] + tx * u + nx * out, cy, a[1] + tz * u + nz * out, w, h, d, color, yaw, 0, 0);
}

/** Builds the white "ARTHUR ASHE STUDENT HEALTH AND WELLNESS CENTER" sign panel (no-op under Node). */
function buildAsheSign(x: number, y: number, z: number, facingYaw: number): THREE.Mesh | null {
  const tex = canvasTexture(512, 256, (g) => {
    g.fillStyle = '#f2efe9';
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#2d3338';
    g.font = 'bold 42px system-ui, -apple-system, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('ARTHUR ASHE', 256, 108);
    g.font = 'bold 20px system-ui, -apple-system, sans-serif';
    g.fillStyle = '#4a5258';
    g.fillText('STUDENT HEALTH AND WELLNESS CENTER', 256, 158);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.02 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = facingYaw;
  return mesh;
}

/**
 * Builds the iconic 4-story cream/white Arthur Ashe tower at the south end of the building (facing Bruin Plaza
 * to the south and Bruin Walk to the east):
 *   - Deeply recessed central stairwell opening flanked by thick white piers
 *   - Two cantilevered angular balconies with dark iron railings on floors 2 & 3
 *   - Stepped parapet + open-frame gabled/pyramidal white roof frame at the top
 *   - Lush climbing ivy covering the east (right) pier and lower west corner.
 */
function addAsheTower(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  cx: number,
  cz: number,
  detailed: boolean,
): void {
  const halfX = 5.1;
  const halfZ = 4.6;
  const eaveY = 15.8;
  const apexY = ASHE_TOWER_HEIGHT;

  // Back/core mass of the tower
  batch.box(cx, (SKIRT_BOTTOM + eaveY) * 0.5, cz - 1.0, halfX * 2, eaveY - SKIRT_BOTTOM, halfZ * 1.4, COL.cream);

  // Two thick front (south, +z) flanking stucco piers creating the dramatic deep central recess
  const pierW = 2.6;
  for (const sx of [-1, 1]) {
    batch.box(
      cx + sx * (halfX - pierW * 0.5),
      (SKIRT_BOTTOM + eaveY) * 0.5,
      cz + halfZ - 1.3,
      pierW,
      eaveY - SKIRT_BOTTOM,
      2.6,
      COL.cream,
    );
  }
  // Upper lintel beam spanning across the top of the central recess
  batch.box(cx, eaveY - 1.35, cz + halfZ - 0.9, halfX * 2, 2.7, 1.8, COL.cream);

  // Deep recessed dark stairwell back wall + ground-floor entry door
  const bayW = halfX * 2 - pierW * 2;
  batch.box(cx, (eaveY - 2.7) * 0.5, cz + halfZ - 2.35, bayW + 0.1, eaveY - 2.7, 0.3, COL.recess);
  batch.box(cx, 1.35, cz + halfZ - 2.1, 2.2, 2.7, 0.2, COL.iron);
  glowBatch.box(cx, 6.2, cz + halfZ - 2.15, 1.6, 1.5, 0.1, 0xffe4b3);
  glowBatch.box(cx, 10.6, cz + halfZ - 2.15, 1.6, 1.5, 0.1, 0xffe4b3);

  // Two cantilevered angular open-air balconies (floors 2 & 3) with dark iron railings (matching photo!)
  for (const by of [4.8, 9.1]) {
    // Projecting dark slab + underside bracket
    batch.box(cx, by, cz + halfZ - 0.85, bayW + 0.4, 0.34, 2.4, COL.creamShade);
    // Dark iron perimeter railing
    batch.box(cx, by + 1.05, cz + halfZ + 0.3, bayW + 0.35, 0.08, 0.08, COL.iron);
    batch.box(cx, by + 0.55, cz + halfZ + 0.3, bayW + 0.35, 0.06, 0.06, COL.iron);
    if (detailed) {
      for (let k = -3; k <= 3; k++) {
        batch.box(cx + (k * bayW) / 6.5, by + 0.55, cz + halfZ + 0.3, 0.05, 1.05, 0.05, COL.iron);
      }
    }
  }

  // Open-frame gabled / pitched white roof frame above the stepped parapet (signature silhouette!)
  const roofBase = eaveY;
  // Stepped corner parapet blocks + center vertical post
  for (const sx of [-1, 1]) {
    batch.box(cx + sx * (halfX - 1.1), roofBase + 0.9, cz + halfZ - 0.7, 2.2, 1.8, 1.4, COL.cream);
    batch.box(cx + sx * (halfX - 1.1), roofBase + 0.9, cz - halfZ + 0.7, 2.2, 1.8, 1.4, COL.cream);
  }
  // Center ridge beam & open roof rafters sloping down to east and west eaves
  batch.box(cx, apexY - 0.18, cz, 0.45, 0.42, halfZ * 2 + 0.4, COL.cream);
  batch.box(cx, roofBase + (apexY - roofBase) * 0.5, cz + halfZ - 0.5, 0.42, apexY - roofBase, 0.42, COL.cream);
  const slopeLen = Math.hypot(halfX + 0.2, apexY - roofBase - 0.3);
  const slopeAng = Math.atan2(apexY - roofBase - 0.3, halfX + 0.2);
  for (const sx of [-1, 1]) {
    // Roof plane & front open frame beam
    batch.box(cx + sx * (halfX * 0.5), (roofBase + apexY) * 0.5, cz - 0.4, slopeLen, 0.24, halfZ * 1.85, COL.creamShade, 0, 0, -sx * slopeAng);
    batch.box(cx + sx * (halfX * 0.5), (roofBase + apexY) * 0.5, cz + halfZ - 0.3, slopeLen, 0.34, 0.34, COL.cream, 0, 0, -sx * slopeAng);
  }

  // Lush climbing ivy covering the right (east, +x) pier and lower left (west, -x) flank (matching photo!)
  if (detailed) {
    for (let i = 0; i < 24; i++) {
      const h = 0.7 + hash01(i, 5) * 11.4;
      const dx = (hash01(i, 11) - 0.5) * 2.1;
      const dz = (hash01(i, 17) - 0.5) * 2.2;
      const r = 0.52 + hash01(i, 23) * 0.48;
      batch.sphere(cx + halfX - 1.1 + dx, h, cz + halfZ - 0.4 + dz * 0.45, r, i % 3 === 0 ? COL.ivyLight : COL.ivy, 1);
    }
    for (let i = 0; i < 10; i++) {
      const h = 0.6 + hash01(i, 41) * 5.8;
      const dz = (hash01(i, 47) - 0.5) * 1.8;
      batch.sphere(cx - halfX + 0.3, h, cz + halfZ - 0.8 + dz, 0.55 + hash01(i, 53) * 0.4, COL.ivy, 1);
    }
  }
}

/** Adds horizontal ribbon windows to the north clinical wing of Ashe Center (clean depth separation). */
function addClinicalWingFacades(batch: GeoBatch, glowBatch: GeoBatch, ring: XZ[], outerSign: number, detailed: boolean): void {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len < 4.5) continue;
    // Skip the south tower footprint edges (z > -40)
    if (a[1] > -40 && b[1] > -40) continue;

    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, ASHE_WING_HEIGHT + 0.14, 0.16, len + 0.18, 0.32, 0.36, COL.creamShade);
    const bays = Math.max(1, Math.floor((len - 1.4) / (detailed ? 3.8 : 5.5)));
    const bayW = (len - 1.4) / bays;
    for (const wy of [5.4, 9.8]) {
      for (let k = 0; k < bays; k++) {
        const u = 0.7 + (k + 0.5) * bayW;
        const lit = hash01(i * 17 + wy, k * 9) < 0.3;
        wallBox(batch, a, tx, tz, nx, nz, yaw, u, wy, 0.05, bayW - 0.4, 1.75, 0.10, COL.iron);
        const target = lit ? glowBatch : batch;
        target.box(
          a[0] + tx * u + nx * 0.11,
          wy,
          a[1] + tz * u + nz * 0.11,
          bayW - 0.58,
          1.55,
          0.06,
          lit ? 0xffe4b3 : COL.glassDay,
          yaw,
        );
      }
    }
  }
}

/**
 * Adds the Bruin Walk promenade inlays, Meyerhoff Park brick-capped sitting wall, and the
 * storm-felled Bruin Plaza pine stump + memorial plaque at (-49.5, -7.1).
 */
function addBruinWalkAndFallenPine(
  batch: GeoBatch,
  detailed: boolean,
  groundAt: (x: number, z: number) => number,
): void {
  // 1. Paired square red-brick inlays along Bruin Walk (walkable, no collision)
  const zAt = (x: number): number => 3.0 - ((32 - x) / (32 + 162)) * 2.7;
  const step = detailed ? 9.5 : 19;
  for (let x = 32; x >= -156; x -= step) {
    const zc = zAt(x);
    for (const dz of [-2.4, 2.4]) {
      const z = zc + dz;
      const gy = groundAt(x, z);
      batch.box(x, gy + 0.03, z, 2.1, 0.06, 2.1, COL.brick);
    }
  }

  // 2. Low red-brick-capped Meyerhoff Park sitting wall along south side of Bruin Walk
  const wallSegs = detailed ? 14 : 7;
  const wx0 = 26, wx1 = -38;
  const segLen = (wx0 - wx1) / wallSegs;
  for (let i = 0; i < wallSegs; i++) {
    const x = wx0 - (i + 0.5) * segLen;
    const z = zAt(x) + 6.4;
    const gy = groundAt(x, z);
    batch.box(x, gy - 0.15, z, segLen + 0.08, 1.35, 0.72, COL.concrete);
    batch.box(x, gy + 0.58, z, segLen + 0.1, 0.18, 0.82, COL.brick);
  }

  if (detailed) {
    for (const bx of [22, -18, -72]) {
      const bz = zAt(bx) + 5.45;
      const gy = groundAt(bx, bz);
      batch.cyl(bx, gy + 0.45, bz, 0.32, 0.28, 0.9, 10, COL.iron);
      batch.cyl(bx - 0.78, gy + 0.45, bz, 0.32, 0.28, 0.9, 10, COL.iron);
    }
    const nx = -22, nz = zAt(nx) - 4.2;
    const nGy = groundAt(nx, nz);
    batch.box(nx, nGy + 0.55, nz, 0.62, 1.1, 0.52, COL.blueBox);
    batch.box(nx, nGy + 0.78, nz + 0.28, 0.48, 0.42, 0.04, COL.cream);
  }

  // 3. Easter Egg: Storm-felled Bruin Plaza pine stump + memorial plaque at (-49.5, -7.1)
  const [sx, sz] = FALLEN_PINE_POS;
  const sGy = groundAt(sx, sz);
  // Wide flared root base + weathered bark stump trunk
  batch.cyl(sx, sGy + 0.14, sz, 0.78, 1.05, 0.42, 10, COL.bark);
  batch.cyl(sx, sGy + 0.46, sz, 0.66, 0.76, 0.52, 10, COL.bark);
  // Fresh-cut heartwood top with concentric growth ring
  batch.cyl(sx, sGy + 0.73, sz, 0.60, 0.62, 0.04, 12, COL.woodCut);
  batch.cyl(sx, sGy + 0.75, sz, 0.34, 0.36, 0.03, 10, COL.woodRing);
  // Splintered storm-break wood shard on one side of the stump
  batch.box(sx + 0.42, sGy + 0.84, sz - 0.18, 0.24, 0.34, 0.22, COL.woodCut, 0.4, 0.28, -0.32);
  // Exposed radiating surface roots
  for (let k = 0; k < 5; k++) {
    const ang = (k / 5) * Math.PI * 2 + 0.3;
    batch.box(sx + Math.cos(ang) * 0.92, sGy + 0.08, sz + Math.sin(ang) * 0.92, 0.65, 0.18, 0.22, COL.bark, -ang);
  }
  // Small bronze memorial plaque on a post right next to the stump
  const px = sx - 1.25, pz = sz + 1.05;
  const pGy = groundAt(px, pz);
  batch.cyl(px, pGy + 0.45, pz, 0.04, 0.04, 0.95, 6, COL.iron);
  batch.box(px, pGy + 0.94, pz, 0.56, 0.08, 0.38, COL.bronze, 0.35, 0.45, 0);
}

export function buildAsheCenter(input: LandmarkInput): TheaterModel {
  const raw = findAsheBuilding(input.buildings);
  const b = usableBuilding(raw);
  const ring: XZ[] = b?.footprint ?? [
    [-86.7, -90.1], [-70.8, -90.1], [-64.6, -40.7], [-66.3, -29.5], [-75.7, -29.7], [-85.8, -47.2],
  ];
  const outerSign = ringArea(ring) >= 0 ? 1 : -1;
  const detailed = input.quality !== 'phone';
  const groundAt = input.groundAt ?? (() => 0);

  const group = new THREE.Group();
  group.name = 'landmark:ashe-center';
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:ashe-center:low';

  const glow = new GlowSet();
  const mainBatch = new GeoBatch();
  const glowBatch = new GeoBatch();
  const lowBatch = new GeoBatch();

  // 1. Main clinical wing body + foundation skirt
  mainBatch.prism(ring, SKIRT_BOTTOM, ASHE_WING_HEIGHT, COL.cream, COL.roof, false, false);
  lowBatch.prism(ring, SKIRT_BOTTOM, ASHE_WING_HEIGHT, COL.cream, COL.roof, false, false);

  // 2. Signature 4-story white Bruin Plaza / Bruin Walk tower at the south end (-71.0, -34.2)
  const bb = ringBBox(ring);
  const towerX = bb.maxX - 6.4;
  const towerZ = bb.maxZ - 4.7;
  addAsheTower(mainBatch, glowBatch, towerX, towerZ, detailed);
  lowBatch.box(towerX, ASHE_TOWER_HEIGHT * 0.46, towerZ, 10.2, ASHE_TOWER_HEIGHT * 0.92, 9.2, COL.cream);

  // 3. Clinical wing ribbon windows
  addClinicalWingFacades(mainBatch, glowBatch, ring, outerSign, detailed);

  // 4. Bruin Walk promenade & storm-felled Bruin Plaza pine stump
  addBruinWalkAndFallenPine(mainBatch, detailed, groundAt);

  const matteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.04 });
  const mainMesh = new THREE.Mesh(mainBatch.build(), matteMat);
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  group.add(mainMesh);

  if (!glowBatch.empty) {
    const winMat = glow.material(0xffe4b3, 0xffd180, 0.06, 0.9);
    winMat.vertexColors = true;
    const glowMesh = new THREE.Mesh(glowBatch.build(), winMat);
    group.add(glowMesh);
  }

  // "ARTHUR ASHE STUDENT HEALTH AND WELLNESS CENTER" sign on the right (east) front pier facing south (+z)
  const sign = buildAsheSign(towerX + 3.8, 4.1, towerZ + 4.72, 0);
  if (sign) group.add(sign);

  const lowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const lowMesh = new THREE.Mesh(lowBatch.build(), lowMat);
  lowMesh.castShadow = true;
  lowMesh.receiveShadow = true;
  lowGroup.add(lowMesh);

  const solids: LandmarkSolid[] = [
    { ring, bottom: SKIRT_BOTTOM, top: ASHE_WING_HEIGHT },
  ];

  const plaqueXZ = pushOutside(towerX, towerZ + 6.5, ring, 2.0);
  const plaque = {
    pos: [plaqueXZ[0], 0, plaqueXZ[1]] as [number, number, number],
    facing: yawToward(0, 1),
  };

  const grapplePoints: [number, number, number][] = [
    [towerX, ASHE_TOWER_HEIGHT, towerZ],
    [bb.minX + 3, ASHE_WING_HEIGHT, bb.minZ + 5],
    [bb.maxX - 3, ASHE_WING_HEIGHT, bb.minZ + 5],
  ];

  const stats = { high: countStats(group), low: countStats(lowGroup) };
  glow.apply(0);

  let disposed = false;
  const model: TheaterModel = {
    id: 'ashe-center',
    name: 'Arthur Ashe Student Health Center',
    group,
    lowGroup,
    lodDistance: 240,
    solids,
    grapplePoints,
    plaque,
    replaces: b ? [b.id] : [],
    height: ASHE_TOWER_HEIGHT,
    stats,
    get emissiveLevel() { return glow.level; },
    set emissiveLevel(v: number) { if (glow.setLevel(v)) glow.apply(0); },
    update(_dt: number, time: number) { glow.apply(time); },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeTree(group);
      disposeTree(lowGroup);
    },
  };
  return model;
}
