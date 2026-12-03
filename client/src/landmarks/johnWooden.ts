// JOHN WOODEN CENTER (way/422876578) — procedural exterior landmark.
// Warm tan/beige chamfered California modernist recreation center facing Bruin Plaza:
//   - Stepped tan precast concrete fascia tiers following the diagonal/octagonal OSM footprint
//   - Ground-floor dark recessed glass entry colonnade supported by round tan concrete columns
//   - Wide concrete entry steps flanked by red-brick planter beds with lush greenery
//   - Second-floor overhanging terrace lined with lush rooftop planter shrubs and recessed glazing
//   - "JOHN WOODEN CENTER" fascia sign over the main Bruin Plaza entry.
//
// Pure TypeScript / Three.js (no Blender required). Supersedes the generated lidar slab
// (world/landmarks/gen/john_wooden_center.json, way/422876578) via PROCEDURAL_SUPERSEDES.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkInput, LandmarkSolid } from './types.ts';
import { GeoBatch, canvasTexture, countStats, disposeTree, hash01, pushOutside, ringArea, ringBBox, yawToward } from './_rooms_util.ts';
import { GlowSet, pickBuilding, usableBuilding, type TheaterModel } from './_rooms_theater.ts';

export const WOODEN_CENTER_OSM_ID = 'way/422876578';
export const WOODEN_CENTER_HEIGHT = 13.0;
const WOODEN_INSIDE_HINT: XZ = [-123.0, -65.6];
const NAME_RE = /^john wooden center$/i;

const COL = {
  tan: 0xc8bda5,        // warm tan/beige precast concrete fascia & walls
  tanLight: 0xd6ccb6,   // sunlit upper concrete band
  tanDark: 0xafa38b,    // recessed concrete shadow & soffit trim
  column: 0xd8d0be,     // round tan concrete colonnade columns
  recess: 0x1e2126,     // deep shadowed entry portico & glass doors
  glassDay: 0x242e38,   // dark bronze-tinted upper terrace glazing
  iron: 0x26292e,       // mullions, stair handrails, light poles
  brick: 0x9b4f3d,      // red-brick flanking planter walls at the entry steps
  steps: 0xcbc7be,      // wide concrete Bruin Plaza entry steps
  roof: 0x8f8a80,       // flat roof membrane
  foliage: 0x3b692e,    // lush terrace & entry planter greenery
  foliageLight: 0x56843d,
};

const SKIRT_BOTTOM = -3.5;
const TIER1_TOP = 6.2;       // overhanging 2nd-floor terrace parapet
const TIER2_TOP = 10.6;      // upper recessed pavilion fascia
const CORE_TOP = WOODEN_CENTER_HEIGHT; // 13.0 m main gym hall roof

export function findJohnWoodenBuilding(buildings: Building[]): Building | undefined {
  return pickBuilding(buildings, WOODEN_CENTER_OSM_ID, NAME_RE, WOODEN_INSIDE_HINT);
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

/** Builds the "JOHN WOODEN CENTER" fascia sign mesh over the Bruin Plaza entry (no-op under Node). */
function buildWoodenSign(a: XZ, tx: number, tz: number, nx: number, nz: number, u: number, cy: number, out: number): THREE.Mesh | null {
  const tex = canvasTexture(512, 64, (g) => {
    g.fillStyle = '#c8bda5';
    g.fillRect(0, 0, 512, 64);
    g.fillStyle = '#2b2822';
    g.font = 'bold 24px system-ui, -apple-system, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('JOHN WOODEN CENTER', 256, 34);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.04 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.7), mat);
  mesh.position.set(a[0] + tx * u + nx * out, cy, a[1] + tz * u + nz * out);
  mesh.rotation.y = Math.atan2(nx, nz);
  return mesh;
}

/** Adds the stepped tan concrete tiers, recessed glass bands, terrace planter greenery, and Bruin Plaza entrance colonnade. */
function addWoodenFacades(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  ring: XZ[],
  outerSign: number,
  entryEdgeIdx: number,
  detailed: boolean,
  groundAt: (x: number, z: number) => number,
): void {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len < 4.5) continue;

    const isFront = i === entryEdgeIdx || i === 16 || i === 17;

    // 1. Projecting 2nd-floor terrace concrete fascia band (y = 3.9..6.2 m)
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 5.05, 0.25, len + 0.22, 2.3, 0.52, COL.tan);
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, TIER1_TOP + 0.06, 0.28, len + 0.26, 0.14, 0.58, COL.tanDark);

    // 2. Upper pavilion recessed dark ribbon glazing (y = 6.2..8.6 m) + upper tan fascia (y = 8.6..10.6 m)
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 9.6, 0.18, len + 0.16, 2.0, 0.38, COL.tanLight);
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, TIER2_TOP + 0.06, 0.2, len + 0.18, 0.12, 0.42, COL.tanDark);

    const bays = Math.max(2, Math.floor((len - 1.6) / (detailed ? 3.8 : 5.5)));
    const bayW = (len - 1.6) / bays;
    for (let k = 0; k < bays; k++) {
      const u = 0.8 + (k + 0.5) * bayW;
      const lit = isFront ? hash01(i * 19, k * 7) < 0.45 : hash01(i * 19, k * 7) < 0.22;
      // Clean depth separation: dark frame at 0.04, glass at 0.10
      wallBox(batch, a, tx, tz, nx, nz, yaw, u, 7.4, 0.04, bayW - 0.3, 2.15, 0.08, COL.iron);
      const target = lit ? glowBatch : batch;
      target.box(
        a[0] + tx * u + nx * 0.10,
        7.4,
        a[1] + tz * u + nz * 0.10,
        bayW - 0.46,
        1.95,
        0.06,
        lit ? 0xffe4b3 : COL.glassDay,
        yaw,
      );
    }

    // 3. Lush rooftop terrace planter shrubs along the south/southeast Bruin Plaza frontage (matching photo!)
    if (isFront && detailed) {
      const shrubCount = Math.max(3, Math.floor(len / 2.6));
      for (let k = 0; k < shrubCount; k++) {
        const u = ((k + 0.5) / shrubCount) * len;
        const sx = a[0] + tx * u + nx * 0.25;
        const sz = a[1] + tz * u + nz * 0.25;
        const r = 0.48 + hash01(i * 31, k * 13) * 0.32;
        batch.sphere(sx, TIER1_TOP + 0.42, sz, r, k % 2 === 0 ? COL.foliage : COL.foliageLight, 1);
      }
    }

    // 4. Main Bruin Plaza entry colonnade, wide concrete steps & red-brick flanking planters on edge 17 (south-east front)
    if (i === entryEdgeIdx) {
      const entryU = len * 0.35;
      const portW = Math.min(20, len * 0.46);
      // Dark recessed entrance doors & warm lobby glow
      wallBox(batch, a, tx, tz, nx, nz, yaw, entryU, 1.9, 0.04, portW, 3.8, 0.10, COL.recess);
      wallBox(glowBatch, a, tx, tz, nx, nz, yaw, entryU, 1.8, 0.11, portW * 0.62, 2.9, 0.06, 0xffdfa3);

      // Round tan concrete columns supporting the overhanging 2nd-floor terrace (photo foreground)
      const cols = 5;
      for (let k = 0; k < cols; k++) {
        const cu = entryU - portW * 0.48 + (k / (cols - 1)) * (portW * 0.96);
        const cx = a[0] + tx * cu + nx * 0.65;
        const cz = a[1] + tz * cu + nz * 0.65;
        const cGy = groundAt(cx, cz);
        batch.cyl(cx, (cGy + 3.9) * 0.5, cz, 0.34, 0.36, Math.max(3.6, 3.9 - cGy), 10, COL.column);
      }

      // Wide Bruin Plaza concrete entry steps + flanking red-brick planter beds seated on local terrain
      const stepW = portW * 0.72;
      const stepX = a[0] + tx * entryU + nx * 2.4;
      const stepZ = a[1] + tz * entryU + nz * 2.4;
      const sGy = groundAt(stepX, stepZ);
      for (let st = 0; st < 4; st++) {
        const out = 1.2 + st * 0.65;
        const h = Math.max(0.14, 0.78 - st * 0.18);
        wallBox(batch, a, tx, tz, nx, nz, yaw, entryU, sGy + h * 0.5 - 0.15, out, stepW, h + 0.3, 0.72, COL.steps);
      }
      // Flanking red-brick planter beds with lush greenery
      for (const side of [-1, 1]) {
        const pu = entryU + side * (stepW * 0.5 + 3.2);
        const px = a[0] + tx * pu + nx * 2.3;
        const pz = a[1] + tz * pu + nz * 2.3;
        const pGy = groundAt(px, pz);
        wallBox(batch, a, tx, tz, nx, nz, yaw, pu, pGy + 0.32, 2.3, 5.6, 0.92, 2.4, COL.brick);
        if (detailed) {
          for (let k = -2; k <= 2; k++) {
            const sx = a[0] + tx * (pu + k * 1.05) + nx * 2.3;
            const sz = a[1] + tz * (pu + k * 1.05) + nz * 2.3;
            batch.sphere(sx, pGy + 1.05, sz, 0.58 + hash01(side + 2, k + 5) * 0.22, k % 2 === 0 ? COL.foliage : COL.foliageLight, 1);
          }
        }
      }
    }
  }
}

export function buildJohnWooden(input: LandmarkInput): TheaterModel {
  const raw = findJohnWoodenBuilding(input.buildings);
  const b = usableBuilding(raw);
  const ring: XZ[] = b?.footprint ?? [
    [-174.2, -112.5], [-98.3, -112.8], [-85.8, -47.2], [-78.9, -30.7], [-91.7, -16.5], [-166.9, -11.5],
  ];
  const outerSign = ringArea(ring) >= 0 ? 1 : -1;
  const detailed = input.quality !== 'phone';
  const groundAt = input.groundAt ?? (() => 0);

  // Locate the main south Bruin Plaza entrance edge (edge 17: longest south-facing edge)
  let entryEdgeIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const e = edgeBasis(ring[i]!, ring[(i + 1) % ring.length]!, outerSign);
    if (e.nz * e.len > bestScore) { bestScore = e.nz * e.len; entryEdgeIdx = i; }
  }

  const group = new THREE.Group();
  group.name = 'landmark:john-wooden-center';
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:john-wooden-center:low';

  const glow = new GlowSet();
  const mainBatch = new GeoBatch();
  const glowBatch = new GeoBatch();
  const lowBatch = new GeoBatch();

  // 1. Stepped tan precast concrete building body + foundation skirt
  mainBatch.prism(ring, SKIRT_BOTTOM, TIER2_TOP, COL.tan, COL.roof, false, false);
  lowBatch.prism(ring, SKIRT_BOTTOM, TIER2_TOP, COL.tan, COL.roof, false, false);

  // Recessed upper gymnasium hall clerestory volume in the center of the roof
  const bb = ringBBox(ring);
  const hallCx = (bb.minX + bb.maxX) * 0.5;
  const hallCz = (bb.minZ + bb.maxZ) * 0.5 - 6;
  const hallW = (bb.maxX - bb.minX) * 0.58;
  const hallD = (bb.maxZ - bb.minZ) * 0.56;
  mainBatch.box(hallCx, (TIER2_TOP + CORE_TOP) * 0.5, hallCz, hallW, CORE_TOP - TIER2_TOP, hallD, COL.tanLight);
  lowBatch.box(hallCx, (TIER2_TOP + CORE_TOP) * 0.5, hallCz, hallW, CORE_TOP - TIER2_TOP, hallD, COL.tanLight);

  // 2. Facades, terrace greenery, colonnade, entry steps, and brick planters
  addWoodenFacades(mainBatch, glowBatch, ring, outerSign, entryEdgeIdx, detailed, groundAt);

  const matteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.03 });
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

  // "JOHN WOODEN CENTER" fascia sign over the main Bruin Plaza entry
  const ea = ring[entryEdgeIdx]!, eb = ring[(entryEdgeIdx + 1) % ring.length]!;
  const ee = edgeBasis(ea, eb, outerSign);
  const sign = buildWoodenSign(ea, ee.tx, ee.tz, ee.nx, ee.nz, ee.len * 0.35, 5.2, 0.55);
  if (sign) group.add(sign);

  const lowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const lowMesh = new THREE.Mesh(lowBatch.build(), lowMat);
  lowMesh.castShadow = true;
  lowMesh.receiveShadow = true;
  lowGroup.add(lowMesh);

  const solids: LandmarkSolid[] = [
    { ring, bottom: SKIRT_BOTTOM, top: TIER2_TOP },
  ];

  const plaqueRaw: XZ = [ea[0] + ee.tx * (ee.len * 0.35) + ee.nx * 5.2, ea[1] + ee.tz * (ee.len * 0.35) + ee.nz * 5.2];
  const plaqueXZ = pushOutside(plaqueRaw[0], plaqueRaw[1], ring, 2.0);
  const plaque = {
    pos: [plaqueXZ[0], 0, plaqueXZ[1]] as [number, number, number],
    facing: yawToward(ee.nx, ee.nz),
  };

  const grapplePoints: [number, number, number][] = [
    [hallCx, CORE_TOP, hallCz],
    [ea[0] + ee.tx * (ee.len * 0.35), TIER2_TOP, ea[1] + ee.tz * (ee.len * 0.35)],
    [bb.minX + 6, TIER2_TOP, bb.maxZ - 6],
  ];

  const stats = { high: countStats(group), low: countStats(lowGroup) };
  glow.apply(0);

  let disposed = false;
  const model: TheaterModel = {
    id: 'john-wooden-center',
    name: 'John Wooden Center',
    group,
    lowGroup,
    lodDistance: 240,
    solids,
    grapplePoints,
    plaque,
    replaces: b ? [b.id] : [],
    height: CORE_TOP,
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
