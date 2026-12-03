// ACKERMAN UNION / UCLA STORE STAIRS OVERLAY — procedural Three.js architectural detail.
// Enhances the existing Ackerman Union GLB (models/ackerman_union.glb) at its Bruin Plaza /
// UCLA Store wraparound stair plaza, reading the exact ramp bounds directly from
// client/src/world/landmarks/ackerman_union.json:
//   - 14 crisp concrete steps with dark shadow nosing strips on the north archway flight,
//     the west flight, and the wraparound L-shaped corner steps
//   - Three sloped concrete cheek walls with dark steel handrails and stanchion posts
//   - Two hanging blue-and-gold UCLA banners framing the archway at the top of the stairs
//   - "UCLA STORE" entrance sign plaque and flanking potted evergreens beside the store doors.
//
// Does NOT replace ackerman_union.glb (`replaces: []`, `solids: []`); collision and walkable
// ramp heights continue to come directly from ackerman_union.json.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkInput, LandmarkModel } from './types.ts';
import ackermanManifest from '../world/landmarks/ackerman_union.json';
import { GeoBatch, canvasTexture, disposeTree, yawToward } from './_rooms_util.ts';

export const ACKERMAN_OSM_ID = 'way/422876518';

const COL = {
  tread: 0xcbc6bc,       // light weathered concrete stair treads
  riser: 0xb2aca1,       // slightly darker concrete stair risers
  nosing: 0x6f6a61,      // crisp dark step-edge nosing shadow line
  cheek: 0xc5bfb3,       // sloped precast concrete cheek walls / curbs
  cheekCap: 0xd6d1c6,    // light cheek wall top cap
  rail: 0x26292f,        // dark steel tubular handrails & posts
  bannerBlue: 0x1d4f91,  // UCLA archway banner blue
  bannerGold: 0xf2c12e,  // UCLA archway banner gold emblem
  planter: 0xbcb6aa,     // concrete rectangular store planters
  foliage: 0x2f5a29,     // lush upright evergreen shrubs flanking UCLA Store doors
  foliageLight: 0x437037,
};

/** Builds a crisp "UCLA STORE" curved/angled entrance plaque mesh (no-op under Node). */
function buildUclaStoreSign(x: number, y: number, z: number, rotY: number): THREE.Mesh | null {
  const tex = canvasTexture(512, 160, (g) => {
    g.fillStyle = '#d7d5cf';
    g.fillRect(0, 0, 512, 160);
    g.strokeStyle = '#9aa0a8';
    g.lineWidth = 6;
    g.strokeRect(6, 6, 500, 148);
    g.fillStyle = '#1b4e8f';
    g.font = 'italic bold 92px system-ui, -apple-system, sans-serif';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText('UCLA', 44, 84);
    g.fillStyle = '#536275';
    g.font = 'bold 34px system-ui, -apple-system, sans-serif';
    g.fillText('STORE', 322, 98);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65, metalness: 0.12 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.12), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotY;
  return mesh;
}

/** Builds a sloped concrete cheek wall + dark steel handrail along a stair run. */
function addCheekAndRail(
  batch: GeoBatch,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  width: number,
  detailed: boolean,
): void {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  const horiz = Math.hypot(dx, dz) || 1;
  const len3 = Math.hypot(horiz, dy);
  const yaw = Math.atan2(-dz, dx);
  const pitch = Math.atan2(dy, horiz);
  const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5, mz = (z0 + z1) * 0.5;

  // Sloped precast concrete cheek curb (extends down into steps so it never floats)
  batch.box(mx, my - 0.18, mz, len3 + 0.15, 0.72, width, COL.cheek, yaw, 0, pitch);
  batch.box(mx, my + 0.21, mz, len3 + 0.18, 0.08, width + 0.06, COL.cheekCap, yaw, 0, pitch);

  // Dark steel tubular handrail above the cheek wall + vertical stanchions
  const railOffY = 1.02;
  batch.box(mx, my + railOffY, mz, len3 + 0.1, 0.06, 0.06, COL.rail, yaw, 0, pitch);
  batch.box(mx, my + railOffY - 0.42, mz, len3, 0.04, 0.04, COL.rail, yaw, 0, pitch);
  const posts = detailed ? 5 : 3;
  for (let i = 0; i < posts; i++) {
    const t = i / (posts - 1);
    const px = x0 + dx * t, py = y0 + dy * t, pz = z0 + dz * t;
    batch.cyl(px, py + railOffY * 0.5 + 0.1, pz, 0.03, 0.03, railOffY - 0.15, 6, COL.rail);
  }
}

export function findAckermanBuilding(buildings: Building[]): Building | undefined {
  return buildings.find((b) => b.id === ACKERMAN_OSM_ID) ?? buildings.find((b) => /ackerman union/i.test(b.name ?? ''));
}

export function buildAckermanStairs(input: LandmarkInput): LandmarkModel {
  const northRamp = ackermanManifest.ramps[0]!;
  const westRamp = ackermanManifest.ramps[1]!;
  const landing = ackermanManifest.ramps[2]!;
  const detailed = input.quality !== 'phone';

  const group = new THREE.Group();
  group.name = 'landmark:ackerman-store-stairs';
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:ackerman-store-stairs:low';

  const batch = new GeoBatch();
  const steps = detailed ? 14 : 8;
  const h0 = northRamp.h0;
  const h1 = northRamp.h1;
  const rise = (h1 - h0) / steps;

  // 1. North stair flight (rising south along +z from z0 -> z1)
  const nW = northRamp.x1 - northRamp.x0;
  const nCx = (northRamp.x0 + northRamp.x1) * 0.5;
  const nRun = (northRamp.z1 - northRamp.z0) / steps;
  for (let i = 0; i < steps; i++) {
    const topY = h0 + (i + 1) * rise + 0.04;
    const zFront = northRamp.z0 + i * nRun;
    const depth = northRamp.z1 - zFront;
    const zMid = zFront + depth * 0.5;
    // Step tread slab + crisp dark nosing strip along the leading edge
    batch.box(nCx, topY - rise * 0.5, zMid, nW, rise + 0.04, depth, i % 2 === 0 ? COL.tread : COL.riser);
    batch.box(nCx, topY + 0.015, zFront + 0.04, nW + 0.02, 0.025, 0.07, COL.nosing);
  }

  // 2. West stair flight (rising east along +x from x0 -> x1)
  const wD = westRamp.z1 - westRamp.z0;
  const wCz = (westRamp.z0 + westRamp.z1) * 0.5;
  const wRun = (westRamp.x1 - westRamp.x0) / steps;
  for (let i = 0; i < steps; i++) {
    const topY = h0 + (i + 1) * rise + 0.04;
    const xFront = westRamp.x0 + i * wRun;
    const width = westRamp.x1 - xFront;
    const xMid = xFront + width * 0.5;
    batch.box(xMid, topY - rise * 0.5, wCz, width, rise + 0.04, wD, i % 2 === 0 ? COL.tread : COL.riser);
    batch.box(xFront + 0.04, topY + 0.015, wCz, 0.07, 0.025, wD + 0.02, COL.nosing);
  }

  // 3. Wraparound L-shaped mitered corner steps connecting the north & west flights (deck quadrant)
  const cX0 = westRamp.x0, cX1 = westRamp.x1;
  const cZ0 = northRamp.z0, cZ1 = northRamp.z1;
  for (let i = 0; i < steps; i++) {
    const topY = h0 + (i + 1) * rise + 0.04;
    const xFront = cX0 + i * wRun;
    const zFront = cZ0 + i * nRun;
    const sx = cX1 - xFront;
    const sz = cZ1 - zFront;
    batch.box(xFront + sx * 0.5, topY - rise * 0.5, zFront + sz * 0.5, sx, rise + 0.04, sz, i % 2 === 0 ? COL.tread : COL.riser);
    batch.box(xFront + sx * 0.5, topY + 0.015, zFront + 0.04, sx + 0.02, 0.025, 0.07, COL.nosing);
    batch.box(xFront + 0.04, topY + 0.015, zFront + sz * 0.5, 0.07, 0.025, sz + 0.02, COL.nosing);
  }

  // 4. Upper terrace landing slab connecting cleanly at h1
  batch.box(
    (landing.x0 + landing.x1) * 0.5,
    h1 - 0.04,
    (landing.z0 + landing.z1) * 0.5,
    landing.x1 - landing.x0,
    0.16,
    landing.z1 - landing.z0,
    COL.tread,
  );

  // 5. Three sloped concrete cheek walls & tubular handrails (matching the photo!)
  //    - Left (east) edge of the north archway flight
  addCheekAndRail(batch, northRamp.x1 - 0.25, h0, northRamp.z0, northRamp.x1 - 0.25, h1, northRamp.z1, 0.36, detailed);
  //    - Center divider between the archway flight and the wide corner/west flight
  const midX = northRamp.x0 + nW * 0.48;
  addCheekAndRail(batch, midX, h0, northRamp.z0, midX, h1, northRamp.z1, 0.42, detailed);
  //    - Far-right (south/west) edge of the west flight
  addCheekAndRail(batch, westRamp.x0, h0, westRamp.z1 - 0.25, westRamp.x1, h1, westRamp.z1 - 0.25, 0.38, detailed);

  // 6. Two hanging blue-and-gold UCLA banners framing the archway at the top of the stairs
  const archCx = (midX + northRamp.x1) * 0.5;
  const archZ = northRamp.z1 + 0.45;
  for (const dx of [-1.85, 1.85]) {
    batch.box(archCx + dx, h1 + 3.55, archZ, 0.82, 1.95, 0.06, COL.bannerBlue);
    batch.cyl(archCx + dx, h1 + 4.1, archZ - 0.04, 0.26, 0.26, 0.04, 10, COL.bannerGold);
  }

  // 7. Flanking potted evergreens beside the UCLA Store entrance just east of the stairs
  if (detailed) {
    const storeZ = northRamp.z0 + 1.8;
    for (const px of [northRamp.x1 + 1.2, northRamp.x1 + 6.4]) {
      batch.box(px, h0 + 0.35, storeZ, 1.35, 0.72, 0.85, COL.planter);
      batch.cyl(px, h0 + 1.55, storeZ, 0.22, 0.62, 1.9, 8, COL.foliage);
      batch.sphere(px, h0 + 1.45, storeZ, 0.55, COL.foliageLight, 1);
    }
  }

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.05 });
  const mesh = new THREE.Mesh(batch.build(), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  // "UCLA STORE" sign plaque above the white-framed store doors facing north (-z toward Bruin Plaza)
  const storeSign = buildUclaStoreSign(northRamp.x1 + 3.8, h0 + 3.85, northRamp.z0 + 2.35, Math.PI);
  if (storeSign) group.add(storeSign);

  const plaquePos: XZ = [nCx, northRamp.z0 - 1.5];
  let disposed = false;
  return {
    id: 'ackerman-store-stairs',
    name: 'UCLA Store Stairs',
    group,
    lowGroup,
    lodDistance: 180,
    solids: [],
    grapplePoints: [],
    plaque: { pos: [plaquePos[0], 0, plaquePos[1]], facing: yawToward(0, -1) },
    replaces: [],
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeTree(group);
      disposeTree(lowGroup);
    },
  };
}
