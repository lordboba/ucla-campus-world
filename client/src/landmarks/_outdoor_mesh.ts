// Merged-geometry builder + shared procedural materials for the outdoor landmarks.
// Everything here works without a DOM or WebGL context (DataTexture, no canvas), so whole models
// can be constructed in node unit tests. Rendering only happens once a renderer draws the meshes.
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import { makeRng } from './_outdoor_util.ts';

type V3 = readonly [number, number, number];

/**
 * Accumulates flat-shaded, vertex-coloured triangles (non-indexed) with world-planar UVs so a tiling
 * texture keeps a constant real-world scale on every face. One builder == one draw call.
 */
export class OutdoorMesh {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];
  private c = new THREE.Color();
  private v = new THREE.Vector3();
  private n = new THREE.Vector3();
  /** Metres per texture repeat (u, v). */
  uvScaleU = 0.9;
  uvScaleV = 0.6;

  get triangleCount(): number { return this.pos.length / 9; }

  private push(x: number, y: number, z: number, nx: number, ny: number, nz: number, r: number, g: number, b: number): void {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(r, g, b);
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    // planar projection on the dominant axis
    if (ay >= ax && ay >= az) this.uv.push(x / this.uvScaleU, z / this.uvScaleV);
    else if (ax >= az) this.uv.push(z / this.uvScaleU, y / this.uvScaleV);
    else this.uv.push(x / this.uvScaleU, y / this.uvScaleV);
  }

  /** Flat triangle, counter-clockwise = front. */
  tri(a: V3, b: V3, c: V3, color: THREE.ColorRepresentation): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) return;
    nx /= l; ny /= l; nz /= l;
    const k = this.c.set(color);
    this.push(a[0], a[1], a[2], nx, ny, nz, k.r, k.g, k.b);
    this.push(b[0], b[1], b[2], nx, ny, nz, k.r, k.g, k.b);
    this.push(c[0], c[1], c[2], nx, ny, nz, k.r, k.g, k.b);
  }

  /** Quad a-b-c-d (counter-clockwise seen from the front). */
  quad(a: V3, b: V3, c: V3, d: V3, color: THREE.ColorRepresentation): void {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  /**
   * Box with its base centre at (x, y, z): size sx (along local +x), sy (up), sz, rotated about Y so
   * local +x points along (ux, uz) in the x/z plane. `bottomFace` false skips the hidden underside.
   */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, ux = 1, uz = 0, bottomFace = false, topColor?: THREE.ColorRepresentation): void {
    const vx = -uz, vz = ux; // local +z
    const hx = sx / 2, hz = sz / 2;
    const P = (lx: number, ly: number, lz: number): V3 => [x + ux * lx + vx * lz, y + ly, z + uz * lx + vz * lz];
    const a0 = P(-hx, 0, -hz), b0 = P(hx, 0, -hz), c0 = P(hx, 0, hz), d0 = P(-hx, 0, hz);
    const a1 = P(-hx, sy, -hz), b1 = P(hx, sy, -hz), c1 = P(hx, sy, hz), d1 = P(-hx, sy, hz);
    this.quad(d0, c0, c1, d1, color); // +z
    this.quad(b0, a0, a1, b1, color); // -z
    this.quad(c0, b0, b1, c1, color); // +x
    this.quad(a0, d0, d1, a1, color); // -x
    this.quad(d1, c1, b1, a1, topColor ?? color); // top
    if (bottomFace) this.quad(a0, b0, c0, d0, color);
  }

  /**
   * Vertical prism over a simple polygon ring (any winding) from y0 to y1; `top` adds a triangulated cap.
   * y0/y1 may be functions of (x, z) for walls that follow a slope.
   */
  prism(ring: ReadonlyArray<XZ>, y0: number | ((x: number, z: number) => number), y1: number | ((x: number, z: number) => number), color: THREE.ColorRepresentation, top = true, topColor?: THREE.ColorRepresentation): void {
    const n = ring.length;
    if (n < 3) return;
    let area = 0;
    for (let i = 0; i < n; i++) { const a = ring[i]!, b = ring[(i + 1) % n]!; area += a[0] * b[1] - b[0] * a[1]; }
    // In x/z with y up, a ring with positive shoelace area (x→z) is clockwise seen from above.
    const pts = area > 0 ? ring : [...ring].reverse();
    const f0 = typeof y0 === 'number' ? () => y0 : y0;
    const f1 = typeof y1 === 'number' ? () => y1 : y1;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!, b = pts[(i + 1) % n]!;
      this.quad([b[0], f0(b[0], b[1]), b[1]], [a[0], f0(a[0], a[1]), a[1]], [a[0], f1(a[0], a[1]), a[1]], [b[0], f1(b[0], b[1]), b[1]], color);
    }
    if (top) {
      const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const t of tris) {
        const a = pts[t[0]!]!, b = pts[t[1]!]!, c = pts[t[2]!]!;
        const A: V3 = [a[0], f1(a[0], a[1]), a[1]], B: V3 = [b[0], f1(b[0], b[1]), b[1]], C: V3 = [c[0], f1(c[0], c[1]), c[1]];
        // make it face up regardless of the triangulator's winding
        const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
        if (ny >= 0) this.tri(A, B, C, topColor ?? color); else this.tri(A, C, B, topColor ?? color);
      }
    }
  }

  /**
   * Append a three.js geometry transformed by `matrix`. Smooth normals are kept when `smooth` is true,
   * otherwise faces are flat-shaded. `colorFn` may tint per vertex (receives the transformed position).
   * The source geometry is NOT disposed.
   */
  add(geo: THREE.BufferGeometry, matrix: THREE.Matrix4 | null, color: THREE.ColorRepresentation, smooth = false, colorFn?: (p: THREE.Vector3, out: THREE.Color) => void): void {
    const p = geo.getAttribute('position');
    const nAttr = geo.getAttribute('normal');
    const idx = geo.getIndex();
    const count = idx ? idx.count : p.count;
    const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
    const tmp: [number, number, number][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const flip = matrix ? matrix.determinant() < 0 : false;
    const base = this.c.clone().set(color);
    for (let i = 0; i + 2 < count; i += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx.getX(i + k) : i + k;
        this.v.fromBufferAttribute(p, vi);
        if (matrix) this.v.applyMatrix4(matrix);
        const t = tmp[k]!;
        t[0] = this.v.x; t[1] = this.v.y; t[2] = this.v.z;
      }
      if (flip) { const s = tmp[1]!; tmp[1] = tmp[2]!; tmp[2] = s; }
      if (!smooth || !nAttr) {
        if (!colorFn) { this.tri(tmp[0]!, tmp[1]!, tmp[2]!, base); continue; }
        const a = tmp[0]!, b = tmp[1]!, c = tmp[2]!;
        this.v.set((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3);
        const out = this.c.copy(base);
        colorFn(this.v, out);
        this.tri(a, b, c, out.clone());
        continue;
      }
      const order = flip ? [0, 2, 1] : [0, 1, 2];
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx.getX(i + order[k]!) : i + order[k]!;
        this.n.fromBufferAttribute(nAttr, vi);
        if (nm) this.n.applyMatrix3(nm).normalize();
        const t = flip ? tmp[k]! : tmp[k]!;
        const out = this.c.copy(base);
        if (colorFn) { this.v.set(t[0], t[1], t[2]); colorFn(this.v, out); }
        this.push(t[0], t[1], t[2], this.n.x, this.n.y, this.n.z, out.r, out.g, out.b);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    this.pos = []; this.nor = []; this.col = []; this.uv = [];
    return g;
  }
}

// ---------------------------------------------------------------- textures / materials

function dataTexture(size: number, fill: (x: number, y: number, out: [number, number, number]) => void): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const px: [number, number, number] = [0, 0, 0];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    fill(x, y, px);
    const o = (y * size + x) * 4;
    data[o] = px[0]; data[o + 1] = px[1]; data[o + 2] = px[2]; data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/**
 * Greyscale running-bond brick tile (4 bricks x 8 courses per repeat) meant to be multiplied by a
 * brick-red vertex colour; mortar joints are lighter/greyer.
 */
export function makeBrickTexture(): THREE.DataTexture {
  const S = 64, bw = 16, bh = 8;
  const rnd = makeRng(9127);
  const tone: number[] = [];
  for (let i = 0; i < 64; i++) tone.push(0.82 + rnd() * 0.18);
  const noise: number[] = [];
  for (let i = 0; i < S * S; i++) noise.push(rnd());
  return dataTexture(S, (x, y, out) => {
    const course = Math.floor(y / bh);
    const xo = (x + (course % 2) * (bw / 2)) % S;
    const brick = Math.floor(xo / bw) + course * 4;
    const mortar = y % bh === 0 || xo % bw === 0;
    const n = noise[y * S + x]!;
    if (mortar) { out[0] = 226; out[1] = 222; out[2] = 214; return; }
    const t = tone[brick % 64]! * (0.94 + n * 0.06);
    out[0] = Math.round(255 * t); out[1] = Math.round(250 * t * (0.96 + 0.04 * tone[(brick * 7) % 64]!)); out[2] = Math.round(246 * t);
  });
}

/** Soft mottled noise tile (stone, concrete, bronze patina) multiplied by the vertex colour. */
export function makeMottleTexture(seed = 311, contrast = 0.22): THREE.DataTexture {
  const S = 64, G = 8;
  const rnd = makeRng(seed);
  const grid: number[] = [];
  for (let i = 0; i < G * G; i++) grid.push(rnd());
  const fine: number[] = [];
  for (let i = 0; i < S * S; i++) fine.push(rnd());
  const at = (gx: number, gy: number): number => grid[((gy % G + G) % G) * G + ((gx % G + G) % G)]!;
  return dataTexture(S, (x, y, out) => {
    const fx = (x / S) * G, fy = (y / S) * G;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const v = (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
    const t = 1 - contrast + contrast * (0.7 * v + 0.3 * fine[y * S + x]!);
    const c = Math.round(255 * t);
    out[0] = c; out[1] = c; out[2] = c;
  });
}

export function texturedMaterial(map: THREE.Texture | null, roughness = 0.9, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness, metalness });
}

/** Shared palette (sRGB hex). */
export const PAL = {
  brick: 0xa8523a,
  brickDark: 0x8f4532,
  brickLight: 0xb96a4c,
  concrete: 0xcfc8b8,
  concreteDark: 0xa9a393,
  grass: 0x6a9a48,
  grassDark: 0x62903f,
  iron: 0x2b2d2f,
  lampGlass: 0xfff1c9,
  bronze: 0x8a5a2e,
  bronzeDark: 0x5b3a1e,
  patina: 0x5f8a72,
  steel: 0xb9c0c6,
  stone: 0xb8b0a0,
  stoneDark: 0x8d8678,
  plaque: 0x3a2a1a,
} as const;

/** Resource tracker so every landmark can dispose exactly what it created. */
export class Disposables {
  private items: { dispose(): void }[] = [];
  add<T extends { dispose(): void }>(item: T): T { this.items.push(item); return item; }
  dispose(): void {
    for (const it of this.items) it.dispose();
    this.items.length = 0;
  }
}

/** Simple tapered limb between two points (used by the bear, lamps and spouts). */
export function limbMatrix(a: THREE.Vector3, b: THREE.Vector3, out = new THREE.Matrix4()): { matrix: THREE.Matrix4; length: number } {
  const dir = new THREE.Vector3().subVectors(b, a);
  const length = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  out.compose(mid, q, new THREE.Vector3(1, 1, 1));
  return { matrix: out, length };
}
