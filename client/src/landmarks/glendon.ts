// THE GLENDON (1010 Glendon Ave, Westwood Village) — procedural exterior landmark.
// Four-story Spanish / Mediterranean Revival mixed-use building on Glendon Ave:
//   - Warm tan ground-floor retail podium with terracotta-trimmed arched colonnade along the driveway
//   - Cream stucco upper residential stories with recessed windows, Juliet wrought-iron balconies,
//     stepped parapets and terracotta Mission-tile eaves
//   - Signature curved corner tower (two stacked semi-circular balconies with dark iron railings,
//     sloped terracotta canopy, stepped attic gable with three small square windows)
//   - Corner cafe storefront (Ministry of Coffee) with fenced outdoor patio and yellow umbrellas
//   - Recessed parking garage wing with wide arched entries, terracotta awning ledge, diamond
//     breeze-block screen openings and upper loggia colonnade
//   - Both interior courtyards from the OSM footprint kept open to the sky.
//
// Pure TypeScript / Three.js (no Blender required). Replaces the flat 32.5 m OSM extrusion
// (relation/6317800) with realistic 4-story massing (~16.4 m main roof, ~19.2 m corner gable).
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkInput, LandmarkSolid } from './types.ts';
import { GeoBatch, countStats, disposeTree, hash01, pushOutside, ringArea, ringBBox, yawToward } from './_rooms_util.ts';
import { GlowSet, pickBuilding, usableBuilding, type TheaterModel } from './_rooms_theater.ts';

export const GLENDON_OSM_ID = 'relation/6317800';
export const GLENDON_MAIN_HEIGHT = 16.2;
export const GLENDON_CORNER_HEIGHT = 19.2;
const GLENDON_INSIDE_HINT: XZ = [39.6, 1013.5];
const NAME_RE = /^the glendon$/i;

// Mediterranean / Spanish Revival palette matching 1010 Glendon Ave
const COL = {
  podium: 0xb7a68d,       // warm taupe/tan ground-floor stucco
  podiumTrim: 0xa49279,   // darker taupe cornice band
  stucco: 0xeae3d5,       // warm cream upper residential stucco
  stuccoShadow: 0xdad0be, // slightly deeper cream for recessed bands / soffits
  terracotta: 0x9e5438,   // Mission barrel-tile roofs, eaves, brick arch trim
  terracottaDark: 0x7e3f28,
  roof: 0x9b9286,         // flat roof membrane inside parapets
  iron: 0x26292d,         // dark wrought-iron railings, mullions, frames
  wood: 0x7a5136,         // warm wood door frames, patio rail top
  glassDay: 0x2a3542,     // shaded recessed window glass
  garageDark: 0x16181c,   // deep garage entry interior
  signBlue: 0x234078,     // parking arch blue accent band
  signGold: 0xd4a63a,     // parking arch gold accent trim
  umbrella: 0xe4be3c,     // bright yellow cafe patio umbrellas
  umbrellaAlt: 0xd7af30,  // slight shade variation
  foliage: 0x3f6b36,      // potted patio greenery
  pot: 0x8f5d43,          // terracotta planters
  bronze: 0x4b3b2c,       // storefront fascia lettering / sign bar
};

const PODIUM_H = 4.5;
const FLOOR_H = 3.55;
const PARAPET_TOP = GLENDON_MAIN_HEIGHT; // 16.2 m
const SKIRT_BOTTOM = -2.5;               // covers sloped Glendon Ave terrain with no gaps

export function findGlendonBuilding(buildings: Building[]): Building | undefined {
  return pickBuilding(buildings, GLENDON_OSM_ID, NAME_RE, GLENDON_INSIDE_HINT);
}

/**
 * Adds a vertical prism with optional interior courtyard holes to `batch`.
 * Outer ring walls face outward; hole walls face inward into the courtyards.
 */
function addHollowPrism(
  batch: GeoBatch,
  ring: XZ[],
  holes: XZ[][] | undefined,
  bottom: number,
  top: number,
  sideColor: THREE.ColorRepresentation,
  topColor: THREE.ColorRepresentation,
  noTop = false,
): void {
  const outerSign = ringArea(ring) >= 0 ? 1 : -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    if (dx * dx + dz * dz < 1e-8) continue;
    batch.quad(
      [a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], top, b[1]], [a[0], top, a[1]],
      dz * outerSign, 0, -dx * outerSign, sideColor,
    );
  }
  const holeList = holes ?? [];
  for (const h of holeList) {
    const hSign = ringArea(h) >= 0 ? -1 : 1; // inward into the hole
    for (let i = 0; i < h.length; i++) {
      const a = h[i]!, b = h[(i + 1) % h.length]!;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      if (dx * dx + dz * dz < 1e-8) continue;
      batch.quad(
        [a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], top, b[1]], [a[0], top, a[1]],
        dz * hSign, 0, -dx * hSign, sideColor,
      );
    }
  }
  if (noTop) return;

  const contour = ring.map((p) => new THREE.Vector2(p[0], p[1]));
  const holeContours = holeList.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
  const allPts: XZ[] = [...ring];
  for (const h of holeList) allPts.push(...h);
  const tris = THREE.ShapeUtils.triangulateShape(contour, holeContours);
  const capPos: number[] = [];
  for (const t of tris) {
    const a = allPts[t[0]!]!, b = allPts[t[1]!]!, c = allPts[t[2]!]!;
    const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
    const o = up ? [a, b, c] : [a, c, b];
    for (const p of o) capPos.push(p[0], top, p[1]);
  }
  if (capPos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
    g.computeVertexNormals();
    batch.addGeometry(g, topColor);
  }
}

/** Outward unit normal of edge a -> b for a ring with `outerSign = ringArea >= 0 ? 1 : -1`. */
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

/** Places a box oriented along an edge at distance `u` from `a`, height `cy`, outward offset `out`. */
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
  rotX = 0,
): void {
  const cx = a[0] + tx * u + nx * out;
  const cz = a[1] + tz * u + nz * out;
  batch.box(cx, cy, cz, w, h, d, color, yaw, rotX, 0);
}

/** Recessed dark arch opening with terracotta brick arch ring along an edge. */
function addArchedOpening(
  batch: GeoBatch,
  a: XZ,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  yaw: number,
  u: number,
  baseY: number,
  w: number,
  h: number,
  out: number,
  fillColor: THREE.ColorRepresentation,
  trimColor: THREE.ColorRepresentation,
  seg = 6,
): void {
  const r = w * 0.5;
  const springY = baseY + Math.max(0.4, h - r);
  // Rectangular lower recess
  wallBox(batch, a, tx, tz, nx, nz, yaw, u, baseY + (springY - baseY) * 0.5, out + 0.04, w, springY - baseY, 0.14, fillColor);
  // Stepped dark arch fill + terracotta voussoir ring
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI;
    const a1 = ((i + 1) / seg) * Math.PI;
    const am = (a0 + a1) * 0.5;
    const du = Math.cos(am) * (r + 0.11);
    const dy = Math.sin(am) * (r + 0.11);
    const chord = 2 * (r + 0.11) * Math.sin(Math.PI / (2 * seg)) + 0.08;
    // Inner dark arch fill slice
    const innerW = Math.cos(a0) * r - Math.cos(a1) * r;
    const sliceH = Math.sin(am) * r;
    if (sliceH > 0.05) {
      wallBox(batch, a, tx, tz, nx, nz, yaw, u + Math.cos(am) * r * 0.55, springY + sliceH * 0.5, out + 0.04, Math.abs(innerW) + 0.12, sliceH, 0.12, fillColor);
    }
    // Outer terracotta brick arch ring segment
    const cx = a[0] + tx * (u + du) + nx * (out + 0.12);
    const cz = a[1] + tz * (u + du) + nz * (out + 0.12);
    batch.box(cx, springY + dy, cz, chord, 0.2, 0.18, trimColor, yaw, 0, am - Math.PI / 2);
  }
}

/** Tall Mediterranean window with dark frame, mullions, sill, and optional Juliet balcony. */
function addWindow(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  a: XZ,
  tx: number,
  tz: number,
  nx: number,
  nz: number,
  yaw: number,
  u: number,
  sillY: number,
  w: number,
  h: number,
  juliet: boolean,
  arched: boolean,
  lit: boolean,
): void {
  const cy = sillY + h * 0.5;
  // Outer dark frame (front at 0.10) & glass clearly proud of frame (front at 0.14) to prevent z-fighting
  wallBox(batch, a, tx, tz, nx, nz, yaw, u, cy, 0.05, w + 0.14, h + 0.14, 0.10, COL.iron);
  if (lit) {
    wallBox(glowBatch, a, tx, tz, nx, nz, yaw, u, cy, 0.11, w - 0.06, h - 0.06, 0.06, 0xffe4b3);
  } else {
    wallBox(batch, a, tx, tz, nx, nz, yaw, u, cy, 0.11, w - 0.06, h - 0.06, 0.06, COL.glassDay);
  }
  // Center vertical mullion + horizontal transom clearly proud of glass (front at 0.18)
  wallBox(batch, a, tx, tz, nx, nz, yaw, u, cy, 0.15, 0.06, h, 0.06, COL.iron);
  wallBox(batch, a, tx, tz, nx, nz, yaw, u, sillY + h * 0.62, 0.15, w, 0.06, 0.06, COL.iron);
  // Stucco sill
  wallBox(batch, a, tx, tz, nx, nz, yaw, u, sillY - 0.08, 0.16, w + 0.28, 0.14, 0.24, COL.stuccoShadow);
  // Optional arched head cap
  if (arched) {
    wallBox(batch, a, tx, tz, nx, nz, yaw, u, sillY + h + 0.12, 0.14, w * 0.78, 0.22, 0.16, COL.stuccoShadow);
  }
  // Optional wrought-iron Juliet balcony railing
  if (juliet) {
    const railH = 0.85;
    wallBox(batch, a, tx, tz, nx, nz, yaw, u, sillY + railH, 0.28, w + 0.24, 0.06, 0.06, COL.iron);
    wallBox(batch, a, tx, tz, nx, nz, yaw, u, sillY + 0.04, 0.24, w + 0.24, 0.06, 0.16, COL.iron);
    for (let k = -2; k <= 2; k++) {
      wallBox(batch, a, tx, tz, nx, nz, yaw, u + (k * w) / 4.2, sillY + railH * 0.5, 0.28, 0.04, railH, 0.04, COL.iron);
    }
  }
}

/** Finds the curved corner balcony arc on the Glendon Ave side of the footprint. */
function findCornerArc(ring: XZ[]): { center: XZ; radius: number; westDir: XZ; northDir: XZ; glendonIdx: number } {
  // Default derived from relation/6317800 edges 20..25
  let cx = -3.8, cz = 1002.6, radius = 2.45;
  let glendonIdx = 18;
  // Detect the west-facing notch near the middle of the west side dynamically from the ring
  const bb = ringBBox(ring);
  const midZ = (bb.minZ + bb.maxZ) * 0.5;
  let bestDist = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    if (p[0] > bb.minX + 35) continue;
    const d = Math.hypot(p[0] - (-4.2), p[1] - midZ);
    if (d < bestDist) { bestDist = d; glendonIdx = i; }
  }
  // If this is the real relation/6317800 ring, average the curved arc vertices around (-6..-2, 1000..1004.5)
  const arcPts = ring.filter((p) => p[0] >= -6.5 && p[0] <= -1.5 && p[1] >= 999.8 && p[1] <= 1004.6);
  if (arcPts.length >= 4) {
    let sx = 0, sz = 0;
    for (const p of arcPts) { sx += p[0]; sz += p[1]; }
    cx = sx / arcPts.length + 0.45;
    cz = sz / arcPts.length + 0.65;
    radius = 2.55;
  }
  return { center: [cx, cz], radius, westDir: [-0.978, -0.208], northDir: [0.208, -0.978], glendonIdx };
}

/** Builds the signature curved corner tower with stacked semi-circular balconies and stepped gable. */
function addCurvedCornerTower(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  cx: number,
  cz: number,
  radius: number,
  westDir: XZ,
  northDir: XZ,
  detailed: boolean,
): void {
  const seg = detailed ? 14 : 8;
  // Arc faces WNW -> NNW (angles in atan2(z, x): west-ish ~ -2.95 rad to north-ish ~ -1.35 rad)
  const a0 = Math.atan2(westDir[1], westDir[0]) - 0.15;
  const a1 = Math.atan2(northDir[1], northDir[0]) + 0.2;
  const midAng = (a0 + a1) * 0.5;
  const towerYaw = Math.atan2(-northDir[1], northDir[0]);

  // Ground-floor tan stucco podium drum under the curved corner
  batch.cyl(cx, PODIUM_H * 0.5, cz, radius + 0.65, radius + 0.65, PODIUM_H, seg, COL.podium);
  batch.cyl(cx, PODIUM_H + 0.18, cz, radius + 0.85, radius + 0.85, 0.36, seg, COL.podiumTrim);

  // Recessed upper tower drum behind the balconies
  batch.cyl(cx, PODIUM_H + (GLENDON_CORNER_HEIGHT - PODIUM_H) * 0.5, cz, radius - 0.25, radius - 0.25, GLENDON_CORNER_HEIGHT - PODIUM_H, seg, COL.stucco);

  // Three stacked semi-circular projecting balconies (floors 2, 3 and 4)
  const balconyLevels = [PODIUM_H + 0.05, PODIUM_H + FLOOR_H + 0.05, PODIUM_H + FLOOR_H * 2 + 0.05];
  for (let bi = 0; bi < balconyLevels.length; bi++) {
    const by = balconyLevels[bi]!;
    // Curved cream stucco balcony belly slab
    batch.arcTube(cx, by + 0.48, cz, radius + 0.42, a0, a1, seg, 0.55, 0.96, COL.stucco);
    batch.arcTube(cx, by + 0.05, cz, radius + 0.25, a0, a1, seg, 0.95, 0.18, COL.stuccoShadow);
    // Curved dark wrought-iron railing above slab
    const railTop = by + 1.52;
    batch.arcTube(cx, railTop, cz, radius + 0.55, a0, a1, seg, 0.08, 0.08, COL.iron);
    if (detailed) {
      const posts = 10;
      for (let i = 0; i <= posts; i++) {
        const ang = a0 + ((a1 - a0) * i) / posts;
        batch.box(cx + Math.cos(ang) * (radius + 0.55), by + 1.24, cz + Math.sin(ang) * (radius + 0.55), 0.05, 0.56, 0.05, COL.iron);
      }
    }
    // Recessed sliding glass door + warm wood patio door behind each balcony
    const gx = cx + Math.cos(midAng) * (radius - 0.18);
    const gz = cz + Math.sin(midAng) * (radius - 0.18);
    const faceYaw = Math.atan2(-(Math.cos(midAng)), -Math.sin(midAng));
    batch.box(gx, by + 1.55, gz, 2.5, 2.2, 0.18, COL.wood, faceYaw);
    const isLit = bi === 0 || bi === 2;
    const target = isLit ? glowBatch : batch;
    target.box(
      cx + Math.cos(midAng) * (radius - 0.12),
      by + 1.55,
      cz + Math.sin(midAng) * (radius - 0.12),
      2.15, 1.95, 0.12,
      isLit ? 0xffe4b3 : COL.glassDay,
      faceYaw,
    );
  }

  // Top balcony sloped terracotta tile canopy / eyebrow roof right above the 3rd balcony
  const canopyY = PODIUM_H + FLOOR_H * 3 - 0.15;
  batch.box(
    cx + Math.cos(midAng) * (radius + 0.35),
    canopyY,
    cz + Math.sin(midAng) * (radius + 0.35),
    radius * 1.95, 0.22, 1.55,
    COL.terracotta,
    Math.atan2(-Math.cos(midAng), -Math.sin(midAng)),
    0.26,
    0,
  );

  // Stepped square attic cap above the curved bay with 3 small square attic windows + terracotta roof trim
  const atticBase = PARAPET_TOP - 0.2;
  const atticH = GLENDON_CORNER_HEIGHT - atticBase;
  const faceYaw = Math.atan2(-Math.cos(midAng), -Math.sin(midAng));
  batch.box(cx, atticBase + atticH * 0.5, cz, radius * 1.9, atticH, radius * 1.8, COL.stucco, faceYaw);
  // Three small square attic windows
  const nx = Math.cos(midAng), nz = Math.sin(midAng);
  const tx = -nz, tz = nx;
  for (let k = -1; k <= 1; k++) {
    const wx = cx + tx * (k * 1.15) + nx * (radius * 0.92);
    const wz = cz + tz * (k * 1.15) + nz * (radius * 0.92);
    batch.box(wx, atticBase + atticH * 0.52, wz, 0.55, 0.58, 0.16, COL.iron, faceYaw);
  }
  // Terracotta tile gable cap
  batch.box(cx, GLENDON_CORNER_HEIGHT + 0.18, cz, radius * 2.15, 0.36, radius * 2.05, COL.terracotta, faceYaw);
  void towerYaw;
}

/** Adds the Ministry of Coffee storefront, bronze fascia sign bar, fenced patio, and 4 yellow cafe umbrellas. */
function addCafeCorner(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  ring: XZ[],
  outerSign: number,
  detailed: boolean,
  groundAt: (x: number, z: number) => number,
): void {
  // Edges 18..19 are the Ministry of Coffee storefront on Glendon Ave
  const storeEdges = [18, 19].filter((i) => i < ring.length);
  for (const idx of storeEdges) {
    const a = ring[idx]!, b = ring[(idx + 1) % ring.length]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len < 2.2) continue;
    // Recessed storefront glass (front at 0.15) clearly proud of outer frame (front at 0.11)
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 1.7, 0.05, len - 0.5, 3.1, 0.12, COL.iron);
    wallBox(glowBatch, a, tx, tz, nx, nz, yaw, len * 0.5, 1.7, 0.12, len - 0.75, 2.8, 0.06, 0xffdfa3);
    // Mullion verticals clearly proud of glass (front at 0.20)
    const panes = Math.max(2, Math.floor(len / 1.4));
    for (let k = 1; k < panes; k++) {
      wallBox(batch, a, tx, tz, nx, nz, yaw, (len * k) / panes, 1.7, 0.16, 0.08, 3.0, 0.08, COL.iron);
    }
    // Bronze "MOC" sign accent band on the tan podium fascia above the storefront
    if (idx === 18) {
      wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 3.72, 0.18, Math.min(3.4, len * 0.65), 0.52, 0.12, COL.bronze);
      // Warm tan podium cornice overhang
      wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, PODIUM_H + 0.12, 0.24, len + 0.4, 0.26, 0.42, COL.podiumTrim);
    }
  }

  // Outdoor sidewalk patio with low wood-and-iron fence + 4 yellow umbrellas along edge 16 (seated on real terrain)
  const patioEdge = ring[16] && ring[17] ? 16 : 18;
  const pa = ring[patioEdge]!, pb = ring[(patioEdge + 1) % ring.length]!;
  const { len, tx, tz, nx, nz, yaw } = edgeBasis(pa, pb, outerSign);
  const patioDepth = 3.2;
  const patioStart = Math.max(0.5, len - 9.5);
  const patioEnd = len - 0.3;
  const patioLen = patioEnd - patioStart;
  if (patioLen > 3) {
    const sampleGround = (u: number, out: number): number => groundAt(pa[0] + tx * u + nx * out, pa[1] + tz * u + nz * out);
    const gStart = sampleGround(patioStart, patioDepth);
    const gEnd = sampleGround(patioEnd, patioDepth);
    const gMid = sampleGround((patioStart + patioEnd) * 0.5, patioDepth);
    const fenceBot = Math.min(gStart, gEnd, gMid) - 0.35;
    const fenceTop = Math.max(gStart, gEnd, gMid) + 0.88;
    const fenceH = fenceTop - fenceBot;
    const uMid = (patioStart + patioEnd) * 0.5;
    // Outer patio fence (extends into slope so it never floats) + warm wood top rail
    wallBox(batch, pa, tx, tz, nx, nz, yaw, uMid, fenceBot + fenceH * 0.5, patioDepth, patioLen, fenceH, 0.12, COL.iron);
    wallBox(batch, pa, tx, tz, nx, nz, yaw, uMid, fenceTop + 0.04, patioDepth, patioLen + 0.1, 0.1, 0.18, COL.wood);
    // Side returns of patio fence
    wallBox(batch, pa, tx, tz, nx, nz, yaw, patioStart, fenceBot + fenceH * 0.5, patioDepth * 0.5, 0.12, fenceH, patioDepth, COL.iron);
    wallBox(batch, pa, tx, tz, nx, nz, yaw, patioEnd, fenceBot + fenceH * 0.5, patioDepth * 0.5, 0.12, fenceH, patioDepth, COL.iron);

    // 4 yellow cafe umbrellas + tables, each seated on the sidewalk height at its exact (x, z)
    const count = detailed ? 4 : 2;
    for (let i = 0; i < count; i++) {
      const u = patioStart + ((i + 0.5) / count) * patioLen;
      const ux = pa[0] + tx * u + nx * (patioDepth * 0.56);
      const uz = pa[1] + tz * u + nz * (patioDepth * 0.56);
      const gy = groundAt(ux, uz);
      // Pole & table
      batch.cyl(ux, gy + 1.25, uz, 0.04, 0.04, 2.55, 6, COL.iron);
      batch.cyl(ux, gy + 0.74, uz, 0.46, 0.46, 0.07, 8, COL.wood);
      // Octagonal yellow umbrella canopy
      batch.cyl(ux, gy + 2.48, uz, 0.18, 1.28, 0.42, 8, i % 2 === 0 ? COL.umbrella : COL.umbrellaAlt);
    }

    // Potted greenery near the cafe entrance, seated on the real sidewalk height
    if (detailed) {
      for (const du of [patioEnd + 0.65, patioEnd + 1.35]) {
        const px = pa[0] + tx * du + nx * 1.1;
        const pz = pa[1] + tz * du + nz * 1.1;
        const gy = groundAt(px, pz);
        batch.cyl(px, gy + 0.28, pz, 0.28, 0.2, 0.72, 8, COL.pot);
        batch.sphere(px, gy + 0.92, pz, 0.48, COL.foliage, 1);
      }
    }
  }
}

/** Adds the ground-floor arched colonnade on the driveway wall (edge 26) and the parking garage wing (edges 27..32). */
function addDrivewayAndGarage(batch: GeoBatch, ring: XZ[], outerSign: number, detailed: boolean): void {
  // Edge 26: arched colonnade along the north side of the cafe podium
  if (ring.length > 26) {
    const a = ring[26]!, b = ring[27]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len > 4) {
      const arches = 4;
      for (let i = 0; i < arches; i++) {
        const u = ((i + 0.5) / arches) * len;
        addArchedOpening(batch, a, tx, tz, nx, nz, yaw, u, 0, Math.min(1.25, (len / arches) * 0.72), 3.35, 0.02, COL.garageDark, COL.terracotta, detailed ? 6 : 4);
      }
      wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, PODIUM_H + 0.12, 0.22, len + 0.3, 0.26, 0.36, COL.podiumTrim);
    }
  }

  // Edges 27 & 29: recessed parking garage entrance facade with wide arched vehicle bays, blue/gold trim & diamond cutouts
  for (const idx of [27, 29]) {
    if (ring.length <= idx + 1) continue;
    const a = ring[idx]!, b = ring[(idx + 1) % ring.length]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len < 3.5) continue;

    // Wide arched garage bay
    addArchedOpening(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 0, Math.min(3.4, len - 0.8), 3.7, 0.04, COL.garageDark, COL.terracotta, detailed ? 8 : 5);
    // Blue/gold parking arch sign strip on the wider north bay
    if (idx === 29) {
      wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 3.85, 0.2, Math.min(3.6, len - 0.6), 0.38, 0.12, COL.signBlue);
      wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 4.08, 0.22, Math.min(3.7, len - 0.5), 0.09, 0.14, COL.signGold);
    }
    // Sloped terracotta Mission-tile awning ledge above garage bays
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 4.95, 0.42, len + 0.2, 0.24, 0.95, COL.terracotta, 0.28);

    // Signature diamond breeze-block screen cutouts & upper loggia colonnade
    if (detailed) {
      // Single diamond cutout above the terracotta ledge
      const dCx = a[0] + tx * (len * 0.5) + nx * 0.08;
      const dCz = a[1] + tz * (len * 0.5) + nz * 0.08;
      batch.box(dCx, 6.2, dCz, 0.62, 0.62, 0.16, COL.garageDark, yaw, 0, Math.PI / 4);
      // 2x2 diamond breeze-block screen higher up
      for (const du of [-0.52, 0.52]) {
        for (const dy of [8.7, 9.75]) {
          const bx = a[0] + tx * (len * 0.5 + du) + nx * 0.08;
          const bz = a[1] + tz * (len * 0.5 + du) + nz * 0.08;
          batch.box(bx, dy, bz, 0.55, 0.55, 0.16, COL.garageDark, yaw, 0, Math.PI / 4);
        }
      }
      // Top-floor recessed loggia colonnade openings
      const bays = Math.max(2, Math.floor(len / 1.9));
      for (let k = 0; k < bays; k++) {
        const u = ((k + 0.5) / bays) * len;
        wallBox(batch, a, tx, tz, nx, nz, yaw, u, 13.6, 0.06, 1.1, 2.0, 0.18, COL.garageDark);
      }
    }
  }
}

/** Populates exterior walls with Mediterranean windows, Juliet balconies, string courses and terracotta eaves. */
function addExteriorFacades(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  ring: XZ[],
  outerSign: number,
  detailed: boolean,
): void {
  const skipSet = new Set([20, 21, 22, 23, 24, 25, 27, 28, 29, 30, 31]);
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len < 3.6) continue;

    // Terracotta barrel-tile eave cap along every substantial roof edge
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, PARAPET_TOP + 0.1, 0.24, len + 0.24, 0.28, 0.58, COL.terracotta, 0.18);
    // Horizontal stucco cornice band separating ground-floor podium from residential floors
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, PODIUM_H + 0.08, 0.14, len + 0.12, 0.24, 0.28, COL.podiumTrim);

    if (skipSet.has(i)) continue;

    // Upper residential floors (floors 2, 3, 4)
    const spacing = detailed ? 3.2 : 4.6;
    const bays = Math.max(1, Math.floor((len - 1.2) / spacing));
    const isGlendonSide = a[0] < 10 && b[0] < 10 && nx < -0.5;

    for (let fl = 0; fl < 3; fl++) {
      const sillY = PODIUM_H + fl * FLOOR_H + 0.85;
      const winH = fl === 2 ? 2.05 : 2.15;
      const winW = 1.22;
      for (let k = 0; k < bays; k++) {
        const u = ((k + 0.5) / bays) * len;
        const lit = hash01(i * 31 + fl * 7, k * 13) < 0.28;
        const juliet = detailed && (isGlendonSide || (k + fl) % 2 === 0);
        const arched = fl === 2 && (k % 2 === 0);
        addWindow(batch, glowBatch, a, tx, tz, nx, nz, yaw, u, sillY, winW, winH, juliet, arched, lit);
      }
    }

    // Ground-floor storefronts / arched retail openings on non-corner street edges
    if (i !== 18 && i !== 19 && i !== 26 && len >= 5.5) {
      const groundBays = Math.max(1, Math.floor((len - 1.4) / 4.2));
      for (let k = 0; k < groundBays; k++) {
        const u = ((k + 0.5) / groundBays) * len;
        if (isGlendonSide) {
          wallBox(batch, a, tx, tz, nx, nz, yaw, u, 1.8, 0.05, 2.5, 2.8, 0.10, COL.iron);
          wallBox(batch, a, tx, tz, nx, nz, yaw, u, 1.8, 0.11, 2.25, 2.55, 0.06, COL.glassDay);
        } else {
          addArchedOpening(batch, a, tx, tz, nx, nz, yaw, u, 0.2, 1.7, 3.0, 0.02, COL.glassDay, COL.podiumTrim, 4);
        }
      }
    }
  }
}

export function buildGlendon(input: LandmarkInput): TheaterModel {
  const raw = findGlendonBuilding(input.buildings);
  const b = usableBuilding(raw);
  const ring: XZ[] = b?.footprint ?? [
    [-12, 1028], [-6, 1002], [4, 1002], [6, 990], [2, 960], [88, 988], [72, 1078],
  ];
  const holes = b?.holes;
  const outerSign = ringArea(ring) >= 0 ? 1 : -1;
  const detailed = input.quality !== 'phone';

  const group = new THREE.Group();
  group.name = 'landmark:the-glendon';
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:the-glendon:low';

  const glow = new GlowSet();
  const mainBatch = new GeoBatch();
  const glowBatch = new GeoBatch();
  const lowBatch = new GeoBatch();

  // 1. Base massing: foundation skirt + warm tan ground podium + cream upper residential block + flat roof
  addHollowPrism(mainBatch, ring, holes, SKIRT_BOTTOM, PODIUM_H, COL.podium, COL.podium, true);
  addHollowPrism(mainBatch, ring, holes, PODIUM_H, PARAPET_TOP, COL.stucco, COL.roof, false);

  // Low-LOD stand-in
  addHollowPrism(lowBatch, ring, holes, SKIRT_BOTTOM, PODIUM_H, COL.podium, COL.podium, true);
  addHollowPrism(lowBatch, ring, holes, PODIUM_H, PARAPET_TOP, COL.stucco, COL.terracotta, false);

  // 2. Signature curved corner tower (stacked semi-circular balconies + stepped attic gable)
  const arc = findCornerArc(ring);
  addCurvedCornerTower(mainBatch, glowBatch, arc.center[0], arc.center[1], arc.radius, arc.westDir, arc.northDir, detailed);
  lowBatch.cyl(arc.center[0], GLENDON_CORNER_HEIGHT * 0.5, arc.center[1], arc.radius + 0.5, arc.radius + 0.5, GLENDON_CORNER_HEIGHT, 8, COL.stucco);

  const groundAt = input.groundAt ?? (() => 0);

  // 3. Ministry of Coffee storefront + outdoor sidewalk patio + yellow umbrellas
  addCafeCorner(mainBatch, glowBatch, ring, outerSign, detailed, groundAt);

  // 4. Driveway arched colonnade + recessed parking garage wing
  addDrivewayAndGarage(mainBatch, ring, outerSign, detailed);

  // 5. Mediterranean residential facades, Juliet balconies, terracotta eaves
  addExteriorFacades(mainBatch, glowBatch, ring, outerSign, detailed);

  // Build meshes with MeshStandardMaterial (HDR sky environment compatible)
  const matteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.04 });
  const mainMesh = new THREE.Mesh(mainBatch.build(), matteMat);
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  group.add(mainMesh);

  if (!glowBatch.empty) {
    const winMat = glow.material(0xffe4b3, 0xffd180, 0.06, 0.95);
    winMat.vertexColors = true;
    const glowMesh = new THREE.Mesh(glowBatch.build(), winMat);
    group.add(glowMesh);
  }

  const lowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const lowMesh = new THREE.Mesh(lowBatch.build(), lowMat);
  lowMesh.castShadow = true;
  lowMesh.receiveShadow = true;
  lowGroup.add(lowMesh);

  // Collision solids: main building footprint (preserving courtyard holes)
  const solids: LandmarkSolid[] = [
    { ring, holes, bottom: SKIRT_BOTTOM, top: PARAPET_TOP },
  ];

  // Plaque just outside the Ministry of Coffee corner on Glendon Ave
  const plaqueXZ = pushOutside(arc.center[0] + arc.westDir[0] * 4.2, arc.center[1] + arc.westDir[1] * 4.2, ring, 1.8);
  const plaque = {
    pos: [plaqueXZ[0], 0, plaqueXZ[1]] as [number, number, number],
    facing: yawToward(arc.westDir[0], arc.westDir[1]),
  };

  // Grapple points on the corner turret and main roof corners
  const bb = ringBBox(ring);
  const grapplePoints: [number, number, number][] = [
    [arc.center[0], GLENDON_CORNER_HEIGHT, arc.center[1]],
    [bb.minX + 3, PARAPET_TOP, bb.maxZ - 4],
    [bb.maxX - 4, PARAPET_TOP, bb.minZ + 6],
  ];

  const stats = { high: countStats(group), low: countStats(lowGroup) };
  glow.apply(0);

  let disposed = false;
  const model: TheaterModel = {
    id: 'the-glendon',
    name: 'The Glendon',
    group,
    lowGroup,
    lodDistance: 210,
    solids,
    grapplePoints,
    plaque,
    replaces: b ? [b.id] : [],
    height: GLENDON_CORNER_HEIGHT,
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
