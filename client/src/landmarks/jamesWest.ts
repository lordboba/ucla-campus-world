// JAMES WEST ALUMNI CENTER (325 Westwood Plaza, UCLA) — procedural exterior landmark.
// Two-story 1976 California Modernist pavilion next to Bruin Plaza and Pauley Pavilion:
//   - Crisp cantilevered white / off-white roof fascia with dark metal coping over a deep dark soffit
//   - Floor-to-ceiling dark bronze-tinted glass curtain walls on both stories with slim dark mullions
//   - Warm beige precast concrete spandrel band between floors carrying brass signage
//   - Asymmetric white second-floor balcony panel on the south/left half of the main east facade
//   - Sunken concrete-and-red-brick entry forecourt with flanking concrete planter walls, black
//     handrails, iron side gates, centered terracotta planter, and double dark-framed entry doors
//   - Curved southeast rotunda terrace and stepped north modernist wings following the OSM footprint.
//
// Pure TypeScript / Three.js (no Blender required). Supersedes the generated lidar slab
// (world/landmarks/gen/west_alumni_center.json, way/422876655) via PROCEDURAL_SUPERSEDES.
import * as THREE from 'three';
import type { Building, XZ } from '../../../shared/types.ts';
import type { LandmarkInput, LandmarkSolid } from './types.ts';
import { GeoBatch, canvasTexture, countStats, disposeTree, hash01, pushOutside, ringArea, ringBBox, yawToward } from './_rooms_util.ts';
import { GlowSet, pickBuilding, usableBuilding, type TheaterModel } from './_rooms_theater.ts';

export const JAMES_WEST_OSM_ID = 'way/422876655';
export const JAMES_WEST_HEIGHT = 8.7;
export const CTO_POS: XZ = [-150.5, 105.5];
export const CTO_NOTE = 'UCLA Central Ticket Office: home of Bruin football, basketball, and Royce Hall event tickets. Go Bruins!';
const JAMES_WEST_INSIDE_HINT: XZ = [-124.6, 86.8];
const NAME_RE = /west alumni/i;

// California Modernist palette matching 325 Westwood Plaza
const COL = {
  fascia: 0xeaeae3,      // crisp off-white upper cantilevered roof fascia
  fasciaSeam: 0xcfcfc6,  // subtle vertical architectural panel seam
  coping: 0x22262b,      // dark metal roof-edge trim
  soffit: 0x1b1e23,      // deep shadowed underside of overhang
  spandrel: 0xc9bfb0,    // warm beige/sandstone precast concrete mid-band & retaining walls
  spandrelDark: 0xb4a998,// concrete shadow/cap accent
  balconyWhite: 0xe6e4dc,// asymmetric white second-floor spandrel/balcony panel
  mullion: 0x1f2226,     // dark bronze/black curtain-wall mullions, frames, handrails, gates
  glassDay: 0x232d36,    // bronze-tinted reflective curtain-wall glazing
  roof: 0x8e8b84,        // flat roof membrane
  paving: 0xd0cbc0,      // light concrete forecourt slabs
  brick: 0x9b513e,       // red brick forecourt border strips
  pot: 0x9e5a3c,         // terracotta entry planter
  foliage: 0x356430,     // lush entry shrubs
  flower: 0xc83e2b,      // red blooms in center entry planter
  brass: 0xc5a358,       // gold/brass lettering bar on concrete spandrel
  wood: 0x9c7b56,        // warm wood plaza bench slats
};

const SKIRT_BOTTOM = -3.5;
const GROUND_TOP = 3.55;     // top of 1st-floor glazing
const SPANDREL_TOP = 4.42;   // top of beige precast concrete mid-band
const UPPER_TOP = 7.15;      // top of 2nd-floor glazing (under dark soffit)
const FASCIA_BOT = 7.22;     // bottom of cantilevered white fascia
const FASCIA_TOP = 8.55;     // top of cantilevered white fascia
const ROOF_TOP = JAMES_WEST_HEIGHT; // 8.7 m with dark metal coping

export function findJamesWestBuilding(buildings: Building[]): Building | undefined {
  return pickBuilding(buildings, JAMES_WEST_OSM_ID, NAME_RE, JAMES_WEST_INSIDE_HINT);
}

/** Outward unit normal and tangent of edge a -> b. */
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
): void {
  const cx = a[0] + tx * u + nx * out;
  const cz = a[1] + tz * u + nz * out;
  batch.box(cx, cy, cz, w, h, d, color, yaw, 0, 0);
}

/** Offsets a polygon ring outward by `dist` metres along averaged edge normals (for the cantilevered roof overhang). */
function offsetRing(ring: XZ[], dist: number, outerSign: number): XZ[] {
  const n = ring.length;
  const out: XZ[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n]!;
    const cur = ring[i]!;
    const next = ring[(i + 1) % n]!;
    const e0 = edgeBasis(prev, cur, outerSign);
    const e1 = edgeBasis(cur, next, outerSign);
    let nx = e0.nx + e1.nx;
    let nz = e0.nz + e1.nz;
    const nl = Math.hypot(nx, nz);
    if (nl < 1e-4) {
      nx = e1.nx;
      nz = e1.nz;
    } else {
      nx /= nl;
      nz /= nl;
    }
    // Clamp miter scale so sharp corners stay crisp
    const dot = Math.max(0.55, nx * e1.nx + nz * e1.nz);
    const scale = Math.min(1.6, dist / dot);
    out.push([cur[0] + nx * scale, cur[1] + nz * scale]);
  }
  return out;
}

/** Builds a canvas-textured "Welcome to the Bruin Family" banner mesh (returns null under Node without DOM). */
function buildWelcomeBanner(a: XZ, tx: number, tz: number, nx: number, nz: number, u: number, cy: number, out: number, w: number, h: number): THREE.Mesh | null {
  const tex = canvasTexture(512, 96, (g) => {
    g.fillStyle = '#edf1f5';
    g.fillRect(0, 0, 512, 96);
    // Subtle UCLA blue left accent & gold bottom hairline
    const grad = g.createLinearGradient(0, 0, 130, 0);
    grad.addColorStop(0, '#2774ae');
    grad.addColorStop(1, '#dce6ef');
    g.fillStyle = grad;
    g.fillRect(0, 0, 125, 96);
    g.fillStyle = '#ffd100';
    g.fillRect(0, 88, 512, 8);
    g.fillStyle = '#1b5c96';
    g.font = 'bold 28px system-ui, -apple-system, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('Welcome to the Bruin Family', 310, 48);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72, metalness: 0.02 });
  const geo = new THREE.PlaneGeometry(w, h);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(a[0] + tx * u + nx * out, cy, a[1] + tz * u + nz * out);
  mesh.rotation.y = Math.atan2(nx, nz);
  return mesh;
}

/** Builds a canvas-textured UCLA Blue & Gold "CENTRAL TICKET OFFICE" sign above the ticket windows. */
function buildCtoSign(a: XZ, tx: number, tz: number, nx: number, nz: number, u: number, cy: number, out: number, w: number, h: number): THREE.Mesh | null {
  const tex = canvasTexture(512, 96, (g) => {
    g.fillStyle = '#1b5c96';
    g.fillRect(0, 0, 512, 96);
    g.fillStyle = '#ffd100';
    g.fillRect(0, 86, 512, 10);
    g.fillStyle = '#ffffff';
    g.font = 'bold 30px system-ui, -apple-system, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('UCLA CENTRAL TICKET OFFICE', 256, 44);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72, metalness: 0.05 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.position.set(a[0] + tx * u + nx * out, cy, a[1] + tz * u + nz * out);
  mesh.rotation.y = Math.atan2(nx, nz);
  return mesh;
}

/**
 * Builds the UCLA Central Ticket Office (CTO) along the southwest diagonal wing (edge 32):
 *   - 6 walk-up ticket windows with dark frames, warm glowing glass, stainless counter ledges, and speaker grilles
 *   - Overhanging canopy with warm downlights
 *   - Queue stanchion posts with UCLA blue belts and an athletics/events poster display case.
 */
function addCentralTicketOffice(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  ring: XZ[],
  outerSign: number,
  detailed: boolean,
  groundAt: (x: number, z: number) => number,
): { edge: ReturnType<typeof edgeBasis>; a: XZ } | null {
  if (ring.length <= 32) return null;
  const a = ring[32]!, b = ring[33]!;
  const e = edgeBasis(a, b, outerSign);
  const { len, tx, tz, nx, nz, yaw } = e;
  if (len < 8) return null;

  // Base concrete counter wall + projecting stainless/stone ticket counter ledge along the walk-up row
  const rowStart = 1.6, rowEnd = len - 1.6, rowLen = rowEnd - rowStart, rowMid = (rowStart + rowEnd) * 0.5;
  const midGy = groundAt(a[0] + tx * rowMid + nx * 0.6, a[1] + tz * rowMid + nz * 0.6);
  wallBox(batch, a, tx, tz, nx, nz, yaw, rowMid, midGy + 0.52, 0.14, rowLen, 1.15, 0.28, COL.spandrel);
  wallBox(batch, a, tx, tz, nx, nz, yaw, rowMid, midGy + 1.08, 0.34, rowLen + 0.16, 0.09, 0.52, COL.fascia);

  // 6 walk-up ticket windows (clean depth separation: frame at 0.06, glass at 0.12, counter divider mullions at 0.16)
  const windows = detailed ? 6 : 3;
  const winSpan = rowLen / windows;
  for (let i = 0; i < windows; i++) {
    const u = rowStart + (i + 0.5) * winSpan;
    const wy = midGy + 1.92;
    wallBox(batch, a, tx, tz, nx, nz, yaw, u, wy, 0.06, winSpan - 0.18, 1.56, 0.10, COL.mullion);
    wallBox(glowBatch, a, tx, tz, nx, nz, yaw, u, wy, 0.12, winSpan - 0.34, 1.38, 0.06, 0xffe4b3);
    // Small dark speaker/pass-through circle accent on each ticket pane
    if (detailed) {
      const sx = a[0] + tx * u + nx * 0.17;
      const sz = a[1] + tz * u + nz * 0.17;
      batch.box(sx, midGy + 1.52, sz, 0.16, 0.16, 0.04, COL.mullion, yaw);
    }
  }

  // Projecting sun-shade canopy over the ticket windows + warm under-canopy downlights
  wallBox(batch, a, tx, tz, nx, nz, yaw, rowMid, midGy + 3.25, 0.95, rowLen + 0.8, 0.22, 1.85, COL.mullion);
  wallBox(batch, a, tx, tz, nx, nz, yaw, rowMid, midGy + 3.38, 0.98, rowLen + 0.84, 0.12, 1.92, COL.fascia);
  if (detailed) {
    for (let i = 0; i < 4; i++) {
      const u = rowStart + ((i + 0.5) / 4) * rowLen;
      wallBox(glowBatch, a, tx, tz, nx, nz, yaw, u, midGy + 3.12, 0.95, 0.72, 0.05, 0.36, 0xfff0cc);
    }
    // Queue stanchion posts + UCLA blue retractable belts in front of the ticket windows
    const qOut = 2.4;
    const posts = 5;
    for (let i = 0; i < posts; i++) {
      const u = rowStart + (i / (posts - 1)) * rowLen;
      const px = a[0] + tx * u + nx * qOut;
      const pz = a[1] + tz * u + nz * qOut;
      const pGy = groundAt(px, pz);
      batch.cyl(px, pGy + 0.04, pz, 0.16, 0.18, 0.08, 8, COL.mullion);
      batch.cyl(px, pGy + 0.48, pz, 0.035, 0.035, 0.92, 6, COL.mullion);
      if (i < posts - 1) {
        const uNext = rowStart + ((i + 1) / (posts - 1)) * rowLen;
        const uM = (u + uNext) * 0.5;
        const mGy = groundAt(a[0] + tx * uM + nx * qOut, a[1] + tz * uM + nz * qOut);
        wallBox(batch, a, tx, tz, nx, nz, yaw, uM, mGy + 0.82, qOut, uNext - u, 0.06, 0.03, 0x2774ae);
      }
    }
    // Illuminated events poster case at the left end of the ticket row
    wallBox(batch, a, tx, tz, nx, nz, yaw, 0.85, midGy + 1.85, 0.12, 1.05, 1.45, 0.14, COL.mullion);
    wallBox(glowBatch, a, tx, tz, nx, nz, yaw, 0.85, midGy + 1.85, 0.20, 0.88, 1.26, 0.04, 0xd8ecff);
  }

  return { edge: e, a };
}

/** Builds a canvas-textured brass "JAMES WEST ALUMNI CENTER" plaque on the sandstone spandrel band. */
function buildSpandrelSign(a: XZ, tx: number, tz: number, nx: number, nz: number, u: number, cy: number, out: number, w: number, h: number): THREE.Mesh | null {
  const tex = canvasTexture(512, 64, (g) => {
    g.fillStyle = '#c9bfb0';
    g.fillRect(0, 0, 512, 64);
    g.fillStyle = '#5c4b2b';
    g.font = 'bold 22px system-ui, -apple-system, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('JAMES WEST ALUMNI CENTER', 256, 34);
  });
  if (!tex) return null;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.1 });
  const geo = new THREE.PlaneGeometry(w, h);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(a[0] + tx * u + nx * out, cy, a[1] + tz * u + nz * out);
  mesh.rotation.y = Math.atan2(nx, nz);
  return mesh;
}

/** Adds curtain-wall glazing, dark vertical mullions, concrete spandrel band and fascia details along every exterior wall. */
function addModernistFacades(
  batch: GeoBatch,
  glowBatch: GeoBatch,
  ring: XZ[],
  outerSign: number,
  northEdgeIdx: number,
  southEdgeIdx: number,
  detailed: boolean,
): void {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len < 1.2) continue;

    const isNorth = i === northEdgeIdx;
    const isSouth = i === southEdgeIdx;
    const isEntry = isNorth || isSouth;
    const isLong = len >= 3.2;

    // 1. Mid-floor sandstone precast concrete spandrel band (proud of recessed curtain-wall glass)
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, (GROUND_TOP + SPANDREL_TOP) * 0.5, 0.14, len + 0.12, SPANDREL_TOP - GROUND_TOP, 0.28, COL.spandrel);
    wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, SPANDREL_TOP + 0.04, 0.18, len + 0.14, 0.08, 0.34, COL.spandrelDark);

    // 2. Curtain-wall glazing bays on both stories (clean depth separation: glass front at 0.06, mullions at 0.12)
    if (isLong) {
      const bayW = isEntry ? 2.1 : detailed ? 2.4 : 3.2;
      const bays = Math.max(1, Math.round(len / bayW));
      const actualBay = len / bays;

      for (let k = 0; k < bays; k++) {
        const u = (k + 0.5) * actualBay;
        // Ground-floor glass (brighter warm lobby glow on north & south entrance facades)
        const litGround = isEntry || hash01(i * 19, k * 7) < 0.38;
        const gTarget = litGround ? glowBatch : batch;
        gTarget.box(
          a[0] + tx * u + nx * 0.03,
          GROUND_TOP * 0.5,
          a[1] + tz * u + nz * 0.03,
          actualBay - 0.12,
          GROUND_TOP - 0.16,
          0.06,
          litGround ? 0xffe2b0 : COL.glassDay,
          yaw,
        );

        // Upper-floor glass: asymmetric white balcony panel covers the lower half on one flank of each entrance
        const hasWhiteBalcony = (isNorth && u > len * 0.52) || (isSouth && u > len * 0.62);
        const upperGlassBot = hasWhiteBalcony ? SPANDREL_TOP + 1.15 : SPANDREL_TOP + 0.08;
        const upperGlassH = UPPER_TOP - upperGlassBot;
        const litUpper = (isEntry && !hasWhiteBalcony) || hash01(i * 41 + 3, k * 13) < 0.32;
        const uTarget = litUpper ? glowBatch : batch;
        uTarget.box(
          a[0] + tx * u + nx * 0.03,
          upperGlassBot + upperGlassH * 0.5,
          a[1] + tz * u + nz * 0.03,
          actualBay - 0.12,
          upperGlassH,
          0.06,
          litUpper ? 0xffe4b8 : COL.glassDay,
          yaw,
        );
      }

      // Slim dark vertical mullions between bays (front at 0.12, clearly proud of glass front at 0.06)
      for (let k = 0; k <= bays; k++) {
        const u = k * actualBay;
        wallBox(batch, a, tx, tz, nx, nz, yaw, u, GROUND_TOP * 0.5, 0.09, 0.09, GROUND_TOP, 0.08, COL.mullion);
        wallBox(batch, a, tx, tz, nx, nz, yaw, u, (SPANDREL_TOP + UPPER_TOP) * 0.5, 0.09, 0.09, UPPER_TOP - SPANDREL_TOP, 0.08, COL.mullion);
      }
      // Horizontal transom rail across upper glass
      wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, SPANDREL_TOP + 1.15, 0.10, len, 0.07, 0.08, COL.mullion);
      // Ground-floor dark sill/kickplate
      wallBox(batch, a, tx, tz, nx, nz, yaw, len * 0.5, 0.08, 0.09, len, 0.16, 0.1, COL.mullion);
    }

    // 3. Asymmetric white second-floor balcony/spandrel panel + warm soffit downlights on entry facades
    if (isNorth) {
      const panelLen = len * 0.48;
      const panelU = len - panelLen * 0.5;
      wallBox(batch, a, tx, tz, nx, nz, yaw, panelU, SPANDREL_TOP + 0.58, 0.22, panelLen, 1.16, 0.16, COL.balconyWhite);
      wallBox(batch, a, tx, tz, nx, nz, yaw, panelU, SPANDREL_TOP + 1.18, 0.24, panelLen + 0.04, 0.06, 0.2, COL.mullion);
    } else if (isSouth) {
      const panelLen = len * 0.36;
      const panelU = len - panelLen * 0.5;
      wallBox(batch, a, tx, tz, nx, nz, yaw, panelU, SPANDREL_TOP + 0.58, 0.22, panelLen, 1.16, 0.16, COL.balconyWhite);
      wallBox(batch, a, tx, tz, nx, nz, yaw, panelU, SPANDREL_TOP + 1.18, 0.24, panelLen + 0.04, 0.06, 0.2, COL.mullion);
    }
    if (isEntry && detailed) {
      for (let k = 0; k < 4; k++) {
        const lu = len * (0.14 + k * 0.16);
        wallBox(glowBatch, a, tx, tz, nx, nz, yaw, lu, FASCIA_BOT - 0.04, 0.65, 1.15, 0.06, 0.65, 0xfff0cc);
      }
    }
  }
}

/** Builds a sunken concrete-and-brick entry forecourt with double doors, planter walls, handrails and terracotta planter. */
function addEntryForecourt(
  batch: GeoBatch,
  ring: XZ[],
  outerSign: number,
  edgeIdx: number,
  entryUFrac: number,
  detailed: boolean,
  groundAt: (x: number, z: number) => number,
): void {
  const a = ring[edgeIdx]!, b = ring[(edgeIdx + 1) % ring.length]!;
  const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
  const entryU = len * entryUFrac;

  // Two pairs of double dark-framed entry doors
  const doorOffset = Math.min(2.3, len * 0.18);
  for (const du of [-doorOffset, doorOffset]) {
    const u = entryU + du;
    if (u < 1.2 || u > len - 1.2) continue;
    wallBox(batch, a, tx, tz, nx, nz, yaw, u, 1.25, 0.14, 2.05, 2.5, 0.12, COL.mullion);
    wallBox(batch, a, tx, tz, nx, nz, yaw, u, 1.25, 0.18, 0.08, 2.45, 0.08, COL.mullion);
    wallBox(batch, a, tx, tz, nx, nz, yaw, u - 0.14, 1.1, 0.22, 0.05, 0.36, 0.06, COL.fascia);
    wallBox(batch, a, tx, tz, nx, nz, yaw, u + 0.14, 1.1, 0.22, 0.05, 0.36, 0.06, COL.fascia);
  }

  // Centered terracotta planter pot with red-flowering shrub between the two sets of doors
  const potX = a[0] + tx * entryU + nx * 1.15;
  const potZ = a[1] + tz * entryU + nz * 1.15;
  const potGy = groundAt(potX, potZ);
  batch.cyl(potX, potGy + 0.34, potZ, 0.38, 0.28, 0.68, 10, COL.pot);
  batch.sphere(potX, potGy + 0.96, potZ, 0.56, COL.foliage, 1);
  if (detailed) {
    for (let k = 0; k < 5; k++) {
      const ang = (k / 5) * Math.PI * 2;
      batch.sphere(potX + Math.cos(ang) * 0.36, potGy + 1.05 + (k % 2) * 0.12, potZ + Math.sin(ang) * 0.36, 0.12, COL.flower, 0);
    }
  }

  // Compact concrete patio with red-brick borders, seated cleanly on local ground
  const courtW = Math.min(10.5, len * 0.78);
  const courtD = 5.4;
  const gx = a[0] + tx * entryU + nx * (courtD * 0.5);
  const gz = a[1] + tz * entryU + nz * (courtD * 0.5);
  const courtGy = groundAt(gx, gz);
  wallBox(batch, a, tx, tz, nx, nz, yaw, entryU, courtGy - 0.02, courtD * 0.5, courtW, 0.14, courtD, COL.paving);
  wallBox(batch, a, tx, tz, nx, nz, yaw, entryU, courtGy + 0.04, courtD * 0.5, 0.55, 0.06, courtD - 0.2, COL.brick);
  wallBox(batch, a, tx, tz, nx, nz, yaw, entryU, courtGy + 0.04, courtD - 0.25, courtW, 0.06, 0.45, COL.brick);

  // Flanking beige precast concrete planter / retaining walls + iron side gates
  for (const side of [-1, 1]) {
    const wallU = entryU + side * (courtW * 0.5 + 0.3);
    const wx = a[0] + tx * wallU + nx * (courtD * 0.5);
    const wz = a[1] + tz * wallU + nz * (courtD * 0.5);
    const wGy = groundAt(wx, wz);
    const wallBot = wGy - 0.6;
    const wallTop = wGy + 1.1;
    const wallH = wallTop - wallBot;
    wallBox(batch, a, tx, tz, nx, nz, yaw, wallU, wallBot + wallH * 0.5, courtD * 0.5, 0.38, wallH, courtD * 0.85, COL.spandrel);
    wallBox(batch, a, tx, tz, nx, nz, yaw, wallU, wallTop + 0.04, courtD * 0.5, 0.44, 0.08, courtD * 0.88, COL.spandrelDark);
    wallBox(batch, a, tx, tz, nx, nz, yaw, wallU, wGy + 0.85, 0.9, 0.08, 1.7, 1.5, COL.mullion);
    if (detailed) {
      const sx = a[0] + tx * (wallU + side * 0.95) + nx * 2.8;
      const sz = a[1] + tz * (wallU + side * 0.95) + nz * 2.8;
      const sGy = groundAt(sx, sz);
      batch.sphere(sx, sGy + 0.68, sz, 0.72, COL.foliage, 1);
    }
  }
}

/** Adds a black wrought-iron picket fence section between (x0,z0) and (x1,z1) seated on local terrain. */
function addIronFence(
  batch: GeoBatch,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  height: number,
  detailed: boolean,
  groundAt: (x: number, z: number) => number,
): void {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.8) return;
  const yaw = Math.atan2(-dz, dx);
  const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
  const gy = groundAt(mx, mz);
  // Top & bottom horizontal iron rails
  batch.box(mx, gy + height, mz, len, 0.06, 0.06, COL.mullion, yaw);
  batch.box(mx, gy + 0.16, mz, len, 0.06, 0.06, COL.mullion, yaw);
  // End posts + vertical pickets
  const pickets = detailed ? Math.max(3, Math.round(len / 0.35)) : Math.max(2, Math.round(len / 0.8));
  for (let i = 0; i <= pickets; i++) {
    const t = i / pickets;
    const px = x0 + dx * t, pz = z0 + dz * t;
    const pGy = groundAt(px, pz);
    const isEnd = i === 0 || i === pickets;
    batch.box(px, pGy + height * 0.5, pz, isEnd ? 0.09 : 0.035, height + 0.25, isEnd ? 0.09 : 0.035, COL.mullion, yaw);
  }
}

/**
 * Adds the beige precast concrete courtyard walls, wrought-iron picket fences/gates, and furnished
 * outdoor patio terraces around the James West Alumni Center (Photos 1, 2, 3, and 4):
 *   - Southeast Founders' Patio enclosure along the rotunda & south wing
 *   - Northwest landscaped courtyard wall & iron gate beside the stepped north wing
 *   - Low red-brick-faced Westwood Plaza retaining wall along the east edge (Photo 4)
 *   - Concrete monument wall + wooden bench along the north plaza walk (Photo 3).
 */
function addPatioEnclosuresAndBench(
  batch: GeoBatch,
  ring: XZ[],
  outerSign: number,
  detailed: boolean,
  groundAt: (x: number, z: number) => number,
): void {
  // 1. Concrete wall segment helper (extends -0.6 m below ground so it never floats on slopes)
  const addWallSeg = (x0: number, z0: number, x1: number, z1: number, h: number, thick: number, color: number, capColor: number): void => {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.8) return;
    const yaw = Math.atan2(-dz, dx);
    const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
    const gMin = Math.min(groundAt(x0, z0), groundAt(mx, mz), groundAt(x1, z1));
    const gMax = Math.max(groundAt(x0, z0), groundAt(mx, mz), groundAt(x1, z1));
    const bot = gMin - 0.6;
    const top = gMax + h;
    batch.box(mx, (bot + top) * 0.5, mz, len + 0.08, top - bot, thick, color, yaw);
    batch.box(mx, top + 0.05, mz, len + 0.14, 0.10, thick + 0.08, capColor, yaw);
  };

  // 2. Southeast outdoor patio enclosure (wrapping around the curved rotunda terrace at x ~ -96..-112, z ~ 84..104)
  addWallSeg(-93.4, 83.6, -93.4, 98.5, 1.95, 0.36, COL.spandrel, COL.spandrelDark);
  addIronFence(batch, -93.4, 98.5, -101.0, 102.5, 1.85, detailed, groundAt);
  addWallSeg(-101.0, 102.5, -111.8, 102.5, 1.95, 0.36, COL.spandrel, COL.spandrelDark);
  // Patio paving & outdoor tables inside the enclosed SE courtyard
  const seGy = groundAt(-99.5, 96.5);
  batch.box(-102.5, seGy - 0.02, 95.5, 14.0, 0.14, 11.0, COL.paving);
  if (detailed) {
    for (const [tx, tz] of [[-96.2, 88.2], [-96.2, 93.0], [-107.0, 97.5]] as XZ[]) {
      const gy = groundAt(tx, tz);
      batch.cyl(tx, gy + 0.38, tz, 0.05, 0.05, 0.76, 6, COL.mullion);
      batch.cyl(tx, gy + 0.76, tz, 0.56, 0.56, 0.07, 10, COL.fascia);
      for (let c = 0; c < 3; c++) {
        const ang = (c / 3) * Math.PI * 2;
        batch.box(tx + Math.cos(ang) * 0.82, gy + 0.44, tz + Math.sin(ang) * 0.82, 0.38, 0.07, 0.38, COL.mullion, -ang);
      }
    }
  }

  // 3. Northwest garden patio enclosure along the stepped north wing (edges 2..5, x ~ -157..-123, z ~ 64..84)
  addWallSeg(-123.0, 64.0, -135.0, 64.0, 1.9, 0.36, COL.spandrel, COL.spandrelDark);
  addIronFence(batch, -135.0, 64.0, -142.5, 64.0, 1.8, detailed, groundAt);
  addWallSeg(-142.5, 64.0, -142.5, 73.0, 1.9, 0.36, COL.spandrel, COL.spandrelDark);
  addWallSeg(-142.5, 73.0, -157.4, 73.0, 1.9, 0.36, COL.spandrel, COL.spandrelDark);
  addIronFence(batch, -157.4, 73.0, -157.4, 84.2, 1.8, detailed, groundAt);
  // Patio tables inside the NW garden terrace
  if (detailed) {
    for (const [tx, tz] of [[-131.5, 68.5], [-148.5, 78.5]] as XZ[]) {
      const gy = groundAt(tx, tz);
      batch.box(tx, gy - 0.02, tz, 4.5, 0.12, 4.5, COL.paving);
      batch.cyl(tx, gy + 0.38, tz, 0.05, 0.05, 0.76, 6, COL.mullion);
      batch.cyl(tx, gy + 0.76, tz, 0.56, 0.56, 0.07, 10, COL.fascia);
    }
  }

  // 4. Low red-brick-faced Westwood Plaza retaining wall along the east perimeter (Photo 4)
  addWallSeg(-87.2, 62.0, -87.2, 86.0, 0.85, 0.52, COL.brick, COL.spandrel);

  // 5. Iconic wooden bench against the beige concrete plaza wall (Photo 3) on the north-east Bruin Plaza walk
  if (ring.length > 6) {
    const a = ring[6]!, b = ring[7]!;
    const { len, tx, tz, nx, nz, yaw } = edgeBasis(a, b, outerSign);
    if (len >= 10) {
      const u = len * 0.72;
      const bx = a[0] + tx * u + nx * 3.6;
      const bz = a[1] + tz * u + nz * 3.6;
      const gy = groundAt(bx, bz);
      wallBox(batch, a, tx, tz, nx, nz, yaw, u, gy + 0.72, 3.0, 3.6, 1.75, 0.35, COL.spandrel);
      wallBox(batch, a, tx, tz, nx, nz, yaw, u, gy + 0.46, 3.6, 2.2, 0.09, 0.52, COL.wood);
      wallBox(batch, a, tx, tz, nx, nz, yaw, u, gy + 0.86, 3.36, 2.2, 0.48, 0.08, COL.wood);
      for (const du of [-0.95, 0.95]) {
        wallBox(batch, a, tx, tz, nx, nz, yaw, u + du, gy + 0.24, 3.6, 0.09, 0.52, 0.48, COL.wood);
      }
    }
  }
}

export function buildJamesWest(input: LandmarkInput): TheaterModel {
  const raw = findJamesWestBuilding(input.buildings);
  const b = usableBuilding(raw);
  const ring: XZ[] = b?.footprint ?? [
    [-123, 64], [-93.5, 64], [-93.5, 84], [-112, 93], [-144, 100], [-157, 84],
  ];
  const outerSign = ringArea(ring) >= 0 ? 1 : -1;
  const detailed = input.quality !== 'phone';
  const groundAt = input.groundAt ?? (() => 0);

  // Locate the real north entrance edge (longest edge facing -z, Edge 6: [-122.9,63.9]->[-93.6,63.8])
  // and the real south entrance edge facing the road (longest edge facing +z, Edge 30: [-130.1,100.4]->[-144.2,100.5])
  let northEdgeIdx = 0, southEdgeIdx = 0;
  let bestNorth = -Infinity, bestSouth = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const e = edgeBasis(ring[i]!, ring[(i + 1) % ring.length]!, outerSign);
    if (-e.nz * e.len > bestNorth) { bestNorth = -e.nz * e.len; northEdgeIdx = i; }
    if (e.nz * e.len > bestSouth) { bestSouth = e.nz * e.len; southEdgeIdx = i; }
  }

  const group = new THREE.Group();
  group.name = 'landmark:james-west-alumni-center';
  const lowGroup = new THREE.Group();
  lowGroup.name = 'landmark:james-west-alumni-center:low';

  const glow = new GlowSet();
  const mainBatch = new GeoBatch();
  const glowBatch = new GeoBatch();
  const lowBatch = new GeoBatch();

  // 1. Core building prism (dark bronze glass body + foundation skirt)
  mainBatch.prism(ring, SKIRT_BOTTOM, UPPER_TOP, COL.glassDay, COL.soffit, false, true);
  // 2. Cantilevered white/off-white modernist roof overhang (+1.1 m outward) with dark soffit & metal coping
  const roofRing = offsetRing(ring, 1.1, outerSign);
  mainBatch.prism(roofRing, FASCIA_BOT, FASCIA_TOP, COL.fascia, COL.roof, true, false);
  mainBatch.prism(roofRing, FASCIA_BOT - 0.12, FASCIA_BOT, COL.soffit, COL.soffit, true, true);
  mainBatch.prism(roofRing, FASCIA_TOP, ROOF_TOP, COL.coping, COL.roof, false, false);

  // Low-LOD stand-in
  lowBatch.prism(ring, SKIRT_BOTTOM, UPPER_TOP, COL.glassDay, COL.roof, false, true);
  lowBatch.prism(ring, GROUND_TOP, SPANDREL_TOP, COL.spandrel, COL.spandrel, false, true);
  lowBatch.prism(roofRing, FASCIA_BOT, ROOF_TOP, COL.fascia, COL.roof, true, false);

  // 3. Modernist curtain walls, sandstone spandrel band, mullions, and asymmetric white 2nd-floor panels
  addModernistFacades(mainBatch, glowBatch, ring, outerSign, northEdgeIdx, southEdgeIdx, detailed);

  // 4. Both real entrances:
  //    - North entrance (Edge 6, x ~ -117.5, facing Bruin Plaza)
  //    - South entrance (Edge 30, x ~ -136.3, facing the road / Westwood Plaza)
  addEntryForecourt(mainBatch, ring, outerSign, northEdgeIdx, 0.24, detailed, groundAt);
  addEntryForecourt(mainBatch, ring, outerSign, southEdgeIdx, 0.45, detailed, groundAt);

  // 5. Concrete courtyard patio walls, wrought-iron fences/gates, plaza brick wall, and wooden bench
  addPatioEnclosuresAndBench(mainBatch, ring, outerSign, detailed, groundAt);

  // 6. UCLA Central Ticket Office (CTO) walk-up windows, canopy & queue stanchions on SW wing
  const cto = addCentralTicketOffice(mainBatch, glowBatch, ring, outerSign, detailed, groundAt);

  // Build batched meshes with MeshStandardMaterial (HDR sky environment compatible)
  const matteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.06 });
  const mainMesh = new THREE.Mesh(mainBatch.build(), matteMat);
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  group.add(mainMesh);

  if (!glowBatch.empty) {
    const winMat = glow.material(0xffe4b3, 0xffd180, 0.08, 0.92);
    winMat.vertexColors = true;
    const glowMesh = new THREE.Mesh(glowBatch.build(), winMat);
    group.add(glowMesh);
  }

  // Canvas signage:
  //   - South entrance (facing the road): "Welcome to the Bruin Family" banner + "JAMES WEST ALUMNI CENTER" spandrel sign
  //   - North entrance (facing Bruin Plaza): "JAMES WEST ALUMNI CENTER" spandrel sign
  const sa = ring[southEdgeIdx]!, sb = ring[(southEdgeIdx + 1) % ring.length]!;
  const se = edgeBasis(sa, sb, outerSign);
  const southBanner = buildWelcomeBanner(sa, se.tx, se.tz, se.nx, se.nz, se.len * 0.45, (FASCIA_BOT + FASCIA_TOP) * 0.5, 1.18, Math.min(9.5, se.len * 0.68), 1.16);
  if (southBanner) group.add(southBanner);
  const southSign = buildSpandrelSign(sa, se.tx, se.tz, se.nx, se.nz, se.len * 0.45, (GROUND_TOP + SPANDREL_TOP) * 0.5, 0.32, Math.min(6.4, se.len * 0.48), 0.72);
  if (southSign) group.add(southSign);

  const na = ring[northEdgeIdx]!, nb = ring[(northEdgeIdx + 1) % ring.length]!;
  const ne = edgeBasis(na, nb, outerSign);
  const northSign = buildSpandrelSign(na, ne.tx, ne.tz, ne.nx, ne.nz, ne.len * 0.24, (GROUND_TOP + SPANDREL_TOP) * 0.5, 0.32, Math.min(6.4, ne.len * 0.3), 0.72);
  if (northSign) group.add(northSign);

  if (cto) {
    const ctoSign = buildCtoSign(cto.a, cto.edge.tx, cto.edge.tz, cto.edge.nx, cto.edge.nz, cto.edge.len * 0.5, (GROUND_TOP + SPANDREL_TOP) * 0.5, 0.34, Math.min(7.4, cto.edge.len * 0.56), 0.92);
    if (ctoSign) group.add(ctoSign);
  }

  const lowMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const lowMesh = new THREE.Mesh(lowBatch.build(), lowMat);
  lowMesh.castShadow = true;
  lowMesh.receiveShadow = true;
  lowGroup.add(lowMesh);

  // Collision solids: main building footprint
  const solids: LandmarkSolid[] = [
    { ring, bottom: SKIRT_BOTTOM, top: ROOF_TOP },
  ];

  // Plaque outside the south road-facing entrance
  const plaqueRaw: XZ = [sa[0] + se.tx * (se.len * 0.45) + se.nx * 6.8, sa[1] + se.tz * (se.len * 0.45) + se.nz * 6.8];
  const plaqueXZ = pushOutside(plaqueRaw[0], plaqueRaw[1], ring, 2.0);
  const plaque = {
    pos: [plaqueXZ[0], 0, plaqueXZ[1]] as [number, number, number],
    facing: yawToward(se.nx, se.nz),
  };

  // Grapple points on the cantilevered modernist roof corners
  const bb = ringBBox(ring);
  const grapplePoints: [number, number, number][] = [
    [sa[0] + se.nx * 0.8, ROOF_TOP, sa[1] + se.nz * 0.8],
    [na[0] + ne.nx * 0.8, ROOF_TOP, na[1] + ne.nz * 0.8],
    [bb.maxX - 2, ROOF_TOP, bb.minZ + 3],
  ];

  const stats = { high: countStats(group), low: countStats(lowGroup) };
  glow.apply(0);

  let disposed = false;
  const model: TheaterModel = {
    id: 'james-west-alumni-center',
    name: 'James West Alumni Center',
    group,
    lowGroup,
    lodDistance: 210,
    solids,
    grapplePoints,
    plaque,
    replaces: b ? [b.id] : [],
    height: ROOF_TOP,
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
