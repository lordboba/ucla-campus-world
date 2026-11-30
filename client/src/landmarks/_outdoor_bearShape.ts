// An ORIGINAL stylised low-poly grizzly, walking on all fours, assembled from lofted rings, tapered
// limbs and a few ellipsoids. Local frame: the bear faces +x, y up, z across; paws stand on y = 0.
// Not a copy of any existing sculpture: proportions are generic Ursus arctos (shoulder hump, dished
// face, small round ears, heavy plantigrade limbs) in a diagonal walking gait.
import * as THREE from 'three';
import type { QualityPreset } from '../../../shared/protocol-ext.ts';
import { OutdoorMesh, PAL } from './_outdoor_mesh.ts';
import { byQuality, hashString } from './_outdoor_util.ts';

/** Overall bronze dimensions in metres (the real statue is commonly described as about 10 ft long, 6 ft tall, 3 ft wide). */
export const BEAR_DIMENSIONS = { length: 3.05, height: 1.83, width: 1.0 } as const;

/** Authored nose-to-tail x extent of the unscaled model (tail tip, nose tip). */
export const BEAR_AUTHORED_X: readonly [number, number] = [-1.59, 1.915];

// body stations: x, centre y, half width, radius up, radius down, squareness (2 = ellipse, >2 = boxier)
const BODY: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [-1.50, 1.08, 0.05, 0.05, 0.05, 2.0],
  [-1.44, 1.06, 0.26, 0.28, 0.30, 2.2],
  [-1.28, 1.05, 0.40, 0.44, 0.46, 2.4],
  [-1.00, 1.06, 0.47, 0.52, 0.50, 2.5],   // rump
  [-0.62, 1.08, 0.48, 0.50, 0.50, 2.4],
  [-0.20, 1.09, 0.47, 0.48, 0.47, 2.3],   // belly / waist
  [0.18, 1.12, 0.47, 0.55, 0.49, 2.3],
  [0.50, 1.17, 0.46, 0.66, 0.52, 2.2],    // shoulder hump (top = 1.83)
  [0.76, 1.14, 0.42, 0.55, 0.50, 2.2],
  [0.98, 1.07, 0.36, 0.42, 0.44, 2.1],    // neck
  [1.16, 1.01, 0.33, 0.36, 0.37, 2.2],
  [1.32, 0.97, 0.32, 0.34, 0.32, 2.4],    // skull
  [1.46, 0.94, 0.28, 0.29, 0.28, 2.3],    // brow
  [1.56, 0.87, 0.17, 0.17, 0.19, 2.2],    // stop -> muzzle
  [1.74, 0.84, 0.14, 0.13, 0.15, 2.3],
  [1.84, 0.84, 0.11, 0.10, 0.11, 2.2],
  [1.87, 0.84, 0.03, 0.03, 0.03, 2.0],
];

// limb paths in the x/y plane: [x, y, fore-aft radius, lateral radius]
type LimbPt = readonly [number, number, number, number];
const FRONT_FORWARD: ReadonlyArray<LimbPt> = [[0.52, 1.22, 0.30, 0.20], [0.60, 0.80, 0.24, 0.19], [0.74, 0.42, 0.18, 0.16], [0.82, 0.16, 0.16, 0.15], [0.84, 0.02, 0.17, 0.16]];
const FRONT_BACK: ReadonlyArray<LimbPt> = [[0.50, 1.22, 0.30, 0.20], [0.44, 0.80, 0.24, 0.19], [0.30, 0.44, 0.18, 0.16], [0.16, 0.18, 0.16, 0.15], [0.12, 0.04, 0.16, 0.15]];
const HIND_FORWARD: ReadonlyArray<LimbPt> = [[-0.96, 1.14, 0.38, 0.22], [-0.80, 0.72, 0.28, 0.20], [-0.84, 0.40, 0.19, 0.16], [-0.90, 0.16, 0.16, 0.15], [-0.88, 0.02, 0.17, 0.16]];
const HIND_BACK: ReadonlyArray<LimbPt> = [[-1.00, 1.14, 0.38, 0.22], [-1.04, 0.72, 0.28, 0.20], [-1.22, 0.44, 0.19, 0.16], [-1.38, 0.20, 0.16, 0.15], [-1.40, 0.05, 0.16, 0.15]];

function superRing(n: number, k: number, e: number): [number, number] {
  // angle 0 = top, increasing toward +z
  const a = (k / n) * Math.PI * 2;
  const c = Math.cos(a), s = Math.sin(a);
  const p = 2 / e;
  return [Math.sign(s) * Math.pow(Math.abs(s), p), Math.sign(c) * Math.pow(Math.abs(c), p)];
}

function loftBody(n: number): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (const [x, yc, w, up, dn, e] of BODY) {
    for (let k = 0; k < n; k++) {
      const [sz, sy] = superRing(n, k, e);
      pos.push(x, yc + sy * (sy >= 0 ? up : dn), sz * w);
    }
  }
  for (let i = 0; i + 1 < BODY.length; i++) for (let k = 0; k < n; k++) {
    const a = i * n + k, b = i * n + ((k + 1) % n), c = (i + 1) * n + k, d = (i + 1) * n + ((k + 1) % n);
    idx.push(a, b, c, b, d, c);
  }
  // end caps
  const first = pos.length / 3; pos.push(BODY[0]![0] - 0.02, BODY[0]![1], 0);
  const last = pos.length / 3; const L = BODY[BODY.length - 1]!; pos.push(L[0] + 0.02, L[1], 0);
  const lb = (BODY.length - 1) * n;
  for (let k = 0; k < n; k++) { idx.push(first, (k + 1) % n, k); idx.push(last, lb + k, lb + ((k + 1) % n)); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function loftLimb(path: ReadonlyArray<LimbPt>, z: number, n: number): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!, prev = path[Math.max(0, i - 1)]!, next = path[Math.min(path.length - 1, i + 1)]!;
    let tx = next[0] - prev[0], ty = next[1] - prev[1];
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    // in-plane normal (points forward for a limb going straight down)
    const nx = -ty, ny = tx;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const c = Math.cos(a) * p[2], s = Math.sin(a) * p[3];
      pos.push(p[0] + nx * c, p[1] + ny * c, z + s);
    }
  }
  for (let i = 0; i + 1 < path.length; i++) for (let k = 0; k < n; k++) {
    const a = i * n + k, b = i * n + ((k + 1) % n), c = (i + 1) * n + k, d = (i + 1) * n + ((k + 1) % n);
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface BearBuildResult { triangles: number; }

/**
 * Append the bear to `mesh`, transformed by `matrix` (local frame described above).
 * `smooth` false gives the faceted low-poly bronze look.
 */
export function addBear(mesh: OutdoorMesh, quality: QualityPreset, matrix: THREE.Matrix4): BearBuildResult {
  const before = mesh.triangleCount;
  const n = byQuality(quality, 8, 10, 14);
  const ln = byQuality(quality, 6, 7, 9);
  const dark = new THREE.Color(PAL.bronzeDark), mid = new THREE.Color(PAL.bronze), hi = new THREE.Color(0xb98244), pat = new THREE.Color(PAL.patina);
  const inv = new THREE.Matrix4().copy(matrix).invert();
  const lp = new THREE.Vector3();
  // bronze with darker undersides, a little green patina in the hollows and rubbed-bright high points
  const tint = (p: THREE.Vector3, out: THREE.Color): void => {
    lp.copy(p).applyMatrix4(inv);
    const h = Math.min(1, Math.max(0, lp.y / 1.8));
    out.copy(dark).lerp(mid, 0.25 + 0.75 * h);
    const cell = hashString(`${Math.round(lp.x * 5)}|${Math.round(lp.y * 5)}|${Math.round(lp.z * 5)}`) / 4294967296;
    if (cell > 0.72 && h < 0.75) out.lerp(pat, (cell - 0.72) * 0.9);
    if (lp.y > 1.55 || (lp.x > 1.5 && lp.y > 0.86)) out.lerp(hi, 0.45);
    out.multiplyScalar(0.92 + cell * 0.16);
  };
  const m = new THREE.Matrix4(), s = new THREE.Matrix4();
  const addGeo = (g: THREE.BufferGeometry, local: THREE.Matrix4 | null, smooth = false, color: number = PAL.bronze, plain = false): void => {
    m.copy(matrix);
    if (local) m.multiply(local);
    mesh.add(g, m, color, smooth, plain ? undefined : tint);
    g.dispose();
  };
  const ellipsoid = (x: number, y: number, z: number, rx: number, ry: number, rz: number, detail = 1, rotZ = 0, color: number = PAL.bronze, plain = false): void => {
    const g = new THREE.IcosahedronGeometry(1, quality === 'phone' ? Math.min(detail, 1) : detail);
    s.makeRotationZ(rotZ).scale(new THREE.Vector3(rx, ry, rz)).setPosition(x, y, z);
    addGeo(g, s, false, color, plain);
  };

  addGeo(loftBody(n), null);
  // limbs: diagonal walking gait (left fore + right hind forward)
  const zf = 0.27, zh = 0.28;
  addGeo(loftLimb(FRONT_FORWARD, zf, ln), null);
  addGeo(loftLimb(FRONT_BACK, -zf, ln), null);
  addGeo(loftLimb(HIND_FORWARD, -zh, ln), null);
  addGeo(loftLimb(HIND_BACK, zh, ln), null);
  // shoulders and haunches bulk the limb roots into the body
  for (const side of [1, -1]) {
    ellipsoid(0.52, 1.22, side * 0.33, 0.34, 0.44, 0.19, 1, -0.15);
    ellipsoid(-0.98, 1.10, side * 0.32, 0.44, 0.48, 0.21, 1, 0.2);
  }
  // paws: broad, flat, toes forward
  const paw = (x: number, y: number, z: number, len: number, tilt = 0): void => {
    ellipsoid(x, y, z, len, 0.085, 0.18, 1, tilt);
    if (quality !== 'phone') for (const k of [-1, 0, 1]) ellipsoid(x + len * 0.86 * Math.cos(tilt), y - 0.02 + len * 0.86 * Math.sin(tilt), z + k * 0.1, 0.07, 0.05, 0.05, 0, tilt);
  };
  paw(0.94, 0.085, zf, 0.25);
  paw(0.20, 0.13, -zf, 0.22, -0.25);
  paw(-0.76, 0.085, -zh, 0.28);
  paw(-1.31, 0.14, zh, 0.24, -0.3);
  // head details
  for (const side of [1, -1]) {
    ellipsoid(1.25, 1.31, side * 0.24, 0.07, 0.115, 0.105, 1, -0.25);             // ears
    ellipsoid(1.50, 1.02, side * 0.2, 0.03, 0.035, 0.03, 0, 0, PAL.bronzeDark, true); // eyes
    ellipsoid(1.43, 0.84, side * 0.21, 0.16, 0.17, 0.1, 1, 0.3);                   // cheeks / jaw
  }
  ellipsoid(1.86, 0.88, 0, 0.055, 0.05, 0.075, 1, 0, 0x3a2412, true);              // nose
  ellipsoid(1.70, 0.745, 0, 0.15, 0.05, 0.1, 1, 0.08);                             // lower jaw
  ellipsoid(-1.50, 1.20, 0, 0.09, 0.1, 0.1, 0);                                    // tail
  return { triangles: mesh.triangleCount - before };
}

/** Very cheap boxy stand-in for the far LOD. */
export function addBearLow(mesh: OutdoorMesh, matrix: THREE.Matrix4): void {
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number): void => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    mesh.add(g, new THREE.Matrix4().copy(matrix).multiply(new THREE.Matrix4().makeTranslation(x, y, z)), PAL.bronze);
    g.dispose();
  };
  box(-0.4, 1.12, 0, 2.2, 0.95, 0.9);
  box(0.55, 1.35, 0, 0.7, 0.9, 0.85);
  box(1.4, 0.98, 0, 0.75, 0.6, 0.56);
  for (const [x, z] of [[0.7, 0.27], [0.3, -0.27], [-0.85, -0.28], [-1.2, 0.28]] as const) box(x, 0.38, z, 0.34, 0.76, 0.32);
}
