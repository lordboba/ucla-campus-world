// Private helpers for the "landmarks-rooms" module (boelter3420.ts, foxTheater.ts, bruinTheater.ts).
// Geometry batching with vertex colours, polygon utilities, an original stroke typeface for sign
// lettering, guarded canvas textures (no-ops under node so the builders stay unit-testable) and the
// pure animation functions (panel lights, marquee chase).
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';

// ---------------------------------------------------------------- deterministic hashing

/** Integer hash -> [0,1). Pure and stable across platforms (32-bit integer maths only). */
export function hash01(a: number, b = 0): number {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth01(t: number): number { const c = t < 0 ? 0 : t > 1 ? 1 : t; return c * c * (3 - 2 * c); }

/**
 * Brightness (0.06..1) of indicator light `index` at `time` seconds: every light flips between
 * pseudo-random on/off states on its own period, with a short soft fade. Pure function of its inputs.
 */
export function panelLightLevel(index: number, time: number): number {
  if (!Number.isFinite(time)) time = 0;            // NaN / Infinity (bad clock) -> the t = 0 pattern, never NaN colours
  if (!Number.isFinite(index)) index = 0;
  const period = 0.35 + hash01(index, 11) * 1.4;
  const u = Math.max(0, time) / period + hash01(index, 23);
  const step = Math.floor(u);
  const frac = u - step;
  const duty = 0.35 + hash01(index, 37) * 0.3;
  const cur = hash01(index * 7919 + step, 53) < duty ? 1 : 0;
  const prev = hash01(index * 7919 + step - 1, 53) < duty ? 1 : 0;
  const v = prev + (cur - prev) * smooth01(frac / 0.3);
  return 0.06 + 0.94 * v;
}

/** Number of interleaved bulb groups in a marquee chase. */
export const CHASE_PHASES = 3;
/** Brightness (0.25..1) of marquee bulb group `phase` (0..CHASE_PHASES-1) at `time`; one group leads at a time. */
export function chaseLevel(phase: number, time: number, speed = 2.2): number {
  if (!Number.isFinite(time)) time = 0;
  const u = (((time * speed - phase) % CHASE_PHASES) + CHASE_PHASES) % CHASE_PHASES; // 0..3, 0 = just lit
  const v = u < 1 ? 1 - smooth01(u) * 0.35 : u < 2 ? 0.65 - smooth01(u - 1) * 0.4 : 0.25 + smooth01(u - 2) * 0.75;
  return v;
}

// ---------------------------------------------------------------- polygons (pure)

export function ringArea(ring: XZ[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInRing(x: number, z: number, ring: XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function distToRing(x: number, z: number, ring: XZ[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - a[0]) * dx + (z - a[1]) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    if (d < best) best = d;
  }
  return best;
}

export interface BBox2 { minX: number; maxX: number; minZ: number; maxZ: number; }
export function ringBBox(ring: XZ[]): BBox2 {
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const p of ring) {
    if (p[0] < b.minX) b.minX = p[0]; if (p[0] > b.maxX) b.maxX = p[0];
    if (p[1] < b.minZ) b.minZ = p[1]; if (p[1] > b.maxZ) b.maxZ = p[1];
  }
  return b;
}

/**
 * Cleans a footprint ring: drops non-finite vertices and consecutive duplicates (including a repeated
 * closing vertex). Returns null when what is left cannot be extruded (< 3 vertices or area < `minArea` m2).
 * Vertices are kept by reference, so the result is a subset of the input.
 */
export function sanitizeRing(ring: XZ[] | undefined, minArea = 1): XZ[] | null {
  if (!ring) return null;
  const out: XZ[] = [];
  for (const p of ring) {
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1e-6 && Math.abs(last[1] - p[1]) < 1e-6) continue;
    out.push(p);
  }
  while (out.length > 1 && Math.abs(out[0]![0] - out[out.length - 1]![0]) < 1e-6 && Math.abs(out[0]![1] - out[out.length - 1]![1]) < 1e-6) out.pop();
  if (out.length < 3 || !(Math.abs(ringArea(out)) >= minArea)) return null;
  return out;
}

/** (x, z) itself when it is at least `margin` outside `ring`; otherwise the nearest boundary point pushed `margin` outwards. */
export function pushOutside(x: number, z: number, ring: XZ[], margin: number): XZ {
  const inside = pointInRing(x, z, ring);
  if (!inside && distToRing(x, z, ring) >= margin) return [x, z];
  let best = Infinity, bx = x, bz = z, nx = 0, nz = 0;
  const sign = ringArea(ring) >= 0 ? 1 : -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-12) continue;
    let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = a[0] + dx * t, pz = a[1] + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) { best = d; bx = px; bz = pz; const l = Math.sqrt(l2); nx = (dz / l) * sign; nz = (-dx / l) * sign; }
  }
  // outward edge normal (same convention as GeoBatch.prism); verify and flip if the ring is self-touching there
  let ox = bx + nx * margin, oz = bz + nz * margin;
  if (pointInRing(ox, oz, ring)) { ox = bx - nx * margin; oz = bz - nz * margin; }
  return [ox, oz];
}

export function rectRing(minX: number, minZ: number, maxX: number, maxZ: number): XZ[] {
  return [[minX, minZ], [minX, maxZ], [maxX, maxZ], [maxX, minZ]];
}

/** Rotated rectangle (centre, half sizes along local x / z, three.js rotation.y). */
export function orientedRectRing(cx: number, cz: number, hx: number, hz: number, rotY: number): XZ[] {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const out: XZ[] = [];
  for (const [lx, lz] of [[-hx, -hz], [-hx, hz], [hx, hz], [hx, -hz]] as const) {
    out.push([cx + lx * c + lz * s, cz - lx * s + lz * c]);
  }
  return out;
}

export function circleRing(cx: number, cz: number, r: number, n: number): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  return out;
}

/** Yaw (three.js rotation.y, 0 = facing north / -z) that faces along the direction (dx, dz). */
export function yawToward(dx: number, dz: number): number { return Math.atan2(-dx, -dz); }

// ---------------------------------------------------------------- geometry batching

const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

/** Accumulates transformed, vertex-coloured triangles and builds ONE non-indexed BufferGeometry. */
export class GeoBatch {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  /** Current transform applied to everything added. */
  readonly matrix = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];

  push(m: THREE.Matrix4): void { this.stack.push(this.matrix.clone()); this.matrix.multiply(m); }
  pop(): void { const m = this.stack.pop(); if (m) this.matrix.copy(m); }

  get triangles(): number { return this.pos.length / 9; }
  get empty(): boolean { return this.pos.length === 0; }

  /** Adds (and disposes) a geometry; `local` is applied before the batch transform. */
  addGeometry(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, local?: THREE.Matrix4): void {
    const src = g.index ? g.toNonIndexed() : g;
    if (local) src.applyMatrix4(local);
    src.applyMatrix4(this.matrix);
    if (!src.getAttribute('normal')) src.computeVertexNormals();
    const p = src.getAttribute('position'), n = src.getAttribute('normal');
    _c.set(color);
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(_c.r, _c.g, _c.b);
    }
    if (src !== g) src.dispose();
    g.dispose();
  }

  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, rotY = 0, rotX = 0, rotZ = 0): void {
    _m.compose(_v.set(cx, cy, cz), _q.setFromEuler(_e.set(rotX, rotY, rotZ, 'YXZ')), _s.set(1, 1, 1));
    this.addGeometry(new THREE.BoxGeometry(sx, sy, sz), color, _m);
  }

  /** Vertical cylinder / cone / n-gon prism centred at (cx, cy, cz). */
  cyl(cx: number, cy: number, cz: number, rTop: number, rBottom: number, h: number, seg: number, color: THREE.ColorRepresentation, rotY = 0, open = false): void {
    _m.compose(_v.set(cx, cy, cz), _q.setFromEuler(_e.set(0, rotY, 0)), _s.set(1, 1, 1));
    this.addGeometry(new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, open), color, _m);
  }

  sphere(cx: number, cy: number, cz: number, r: number, color: THREE.ColorRepresentation, detail = 1): void {
    _m.makeTranslation(cx, cy, cz);
    this.addGeometry(new THREE.IcosahedronGeometry(r, detail), color, _m);
  }

  /** Single quad a-b-c-d (any winding); the face is oriented towards `nx,ny,nz`. */
  quad(a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number, color: THREE.ColorRepresentation): void {
    const g = new THREE.BufferGeometry();
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
    const wx = c[0]! - a[0]!, wy = c[1]! - a[1]!, wz = c[2]! - a[2]!;
    const fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx;
    const flip = fx * nx + fy * ny + fz * nz < 0;
    const order = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    const arr: number[] = [];
    for (const p of order) arr.push(p[0]!, p[1]!, p[2]!);
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    g.computeVertexNormals();
    this.addGeometry(g, color);
  }

  /** Vertical prism over a polygon ring (any winding): outward walls + top cap (skipped with `noTop`) + optional bottom cap. */
  prism(ring: XZ[], bottom: number, top: number, sideColor: THREE.ColorRepresentation, topColor: THREE.ColorRepresentation = sideColor, bottomCap = false, noTop = false): void {
    const sign = ringArea(ring) >= 0 ? 1 : -1;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      if (dx * dx + dz * dz < 1e-8) continue;
      this.quad([a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], top, b[1]], [a[0], top, a[1]], dz * sign, 0, -dx * sign, sideColor);
    }
    const contour = ring.map((p) => new THREE.Vector2(p[0], p[1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const capPos: number[] = [];
    const botPos: number[] = [];
    for (const t of tris) {
      const a = ring[t[0]!]!, b = ring[t[1]!]!, c = ring[t[2]!]!;
      // orient +y
      const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
      const o = up ? [a, b, c] : [a, c, b];
      if (!noTop) for (const p of o) capPos.push(p[0], top, p[1]);
      if (bottomCap) for (const p of [o[0]!, o[2]!, o[1]!]) botPos.push(p[0], bottom, p[1]);
    }
    if (capPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
      g.computeVertexNormals();
      this.addGeometry(g, topColor);
    }
    if (botPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(botPos, 3));
      g.computeVertexNormals();
      this.addGeometry(g, sideColor);
    }
  }

  /** Horizontal arc "tube" (square section) around (cx, cz): chain of short boxes. Angles in the xz plane (atan2(z, x)). */
  arcTube(cx: number, cy: number, cz: number, radius: number, a0: number, a1: number, seg: number, w: number, h: number, color: THREE.ColorRepresentation): void {
    for (let i = 0; i < seg; i++) {
      const u0 = a0 + ((a1 - a0) * i) / seg, u1 = a0 + ((a1 - a0) * (i + 1)) / seg;
      const um = (u0 + u1) / 2;
      const chord = 2 * radius * Math.sin(Math.abs(u1 - u0) / 2) + w * 0.6;
      const tx = -Math.sin(um), tz = Math.cos(um);
      this.box(cx + Math.cos(um) * radius, cy, cz + Math.sin(um) * radius, chord, h, w, color, Math.atan2(-tz, tx));
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ---------------------------------------------------------------- original stroke typeface

type Stroke = [number, number, number, number];
/** Glyphs on a 4 (wide) x 6 (tall) grid, drawn as thick straight strokes with chamfered bowls. Original design. */
const GLYPHS: Record<string, Stroke[]> = {
  F: [[0, 0, 0, 6], [0, 6, 4, 6], [0, 3.2, 3, 3.2]],
  O: [[1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 5], [4, 5, 3, 6], [3, 6, 1, 6], [1, 6, 0, 5], [0, 5, 0, 1], [0, 1, 1, 0]],
  X: [[0, 0, 4, 6], [0, 6, 4, 0]],
  B: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 3.8, 5.2], [3.8, 5.2, 3.8, 4], [3.8, 4, 3, 3.2], [3, 3.2, 0, 3.2], [3, 3.2, 4, 2.4], [4, 2.4, 4, 0.9], [4, 0.9, 3.1, 0], [3.1, 0, 0, 0]],
  R: [[0, 0, 0, 6], [0, 6, 3, 6], [3, 6, 4, 5], [4, 5, 4, 4.1], [4, 4.1, 3, 3.1], [3, 3.1, 0, 3.1], [1.8, 3.1, 4, 0]],
  U: [[0, 6, 0, 1], [0, 1, 1, 0], [1, 0, 3, 0], [3, 0, 4, 1], [4, 1, 4, 6]],
  I: [[2, 0, 2, 6], [0.8, 0, 3.2, 0], [0.8, 6, 3.2, 6]],
  N: [[0, 0, 0, 6], [0, 6, 4, 0], [4, 0, 4, 6]],
};
export const GLYPH_ASPECT = 4 / 6;
export function hasGlyph(ch: string): boolean { return ch in GLYPHS; }

/**
 * Adds one letter to `batch`, centred on the batch origin in its local XY plane (x right, y up),
 * extruded `depth` along +z. `height` is the cap height in metres.
 */
export function addGlyph(batch: GeoBatch, ch: string, height: number, depth: number, color: THREE.ColorRepresentation, weight = 0.9): void {
  const strokes = GLYPHS[ch];
  if (!strokes) return;
  const s = height / 6;
  const th = weight * s;
  for (const [x0, y0, x1, y1] of strokes) {
    const ax = (x0 - 2) * s, ay = (y0 - 3) * s, bx = (x1 - 2) * s, by = (y1 - 3) * s;
    const len = Math.hypot(bx - ax, by - ay);
    const straight = Math.abs(bx - ax) < 1e-6 || Math.abs(by - ay) < 1e-6;      // diagonals get mitre-ish short caps
    batch.box((ax + bx) / 2, (ay + by) / 2, depth / 2, len + th * (straight ? 1 : 0.25), th, depth, color, 0, 0, Math.atan2(by - ay, bx - ax));
  }
}

/** Matrix whose columns are the given basis vectors + origin (for placing sign planes). */
export function basisMatrix(xAxis: [number, number, number], yAxis: [number, number, number], zAxis: [number, number, number], o: [number, number, number]): THREE.Matrix4 {
  return new THREE.Matrix4().set(
    xAxis[0], yAxis[0], zAxis[0], o[0],
    xAxis[1], yAxis[1], zAxis[1], o[1],
    xAxis[2], yAxis[2], zAxis[2], o[2],
    0, 0, 0, 1,
  );
}

// ---------------------------------------------------------------- guarded canvas textures

export function canMakeCanvas(): boolean { return typeof document !== 'undefined' && typeof document.createElement === 'function'; }

/** Canvas texture drawn by `draw`; null when there is no DOM (unit tests) — callers fall back to flat colour. */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture | null {
  if (!canMakeCanvas()) return null;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  if (!g) return null;
  draw(g, w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Redraw an existing canvas texture in place. */
export function redrawTexture(tex: THREE.CanvasTexture, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): void {
  const cv = tex.image as HTMLCanvasElement;
  const g = cv.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, cv.width, cv.height);
  draw(g, cv.width, cv.height);
  tex.needsUpdate = true;
}

/** Word-wrap `text` into lines of at most `maxWidth` px using the context's current font. */
export function wrapText(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const trial = line ? line + ' ' + word : word;
      if (line && g.measureText(trial).width > maxWidth) { out.push(line); line = word; } else line = trial;
    }
    out.push(line);
  }
  return out;
}

// ---------------------------------------------------------------- disposal / stats

/** Disposes every geometry, material and texture under `root` (shared ones only once). */
export function disposeTree(root: THREE.Object3D): void {
  const seen = new Set<{ dispose(): void }>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    // (every THREE.Sprite shares one module-level geometry inside three: never dispose that one)
    if (m.geometry && !(o as THREE.Sprite).isSprite && !seen.has(m.geometry)) { seen.add(m.geometry); m.geometry.dispose(); }
    const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      const map = (mat as THREE.MeshBasicMaterial).map;
      if (map && !seen.has(map)) { seen.add(map); map.dispose(); }
      mat.dispose();
    }
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
  });
}

export interface ModelStats { drawCalls: number; triangles: number; }
/** Draw calls and triangles of everything renderable under `root` (instances counted). */
export function countStats(root: THREE.Object3D): ModelStats {
  let drawCalls = 0, triangles = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh && !(o as THREE.Sprite).isSprite) return;
    drawCalls++;
    if (!m.geometry) return;
    const idx = m.geometry.index;
    const tri = (idx ? idx.count : m.geometry.getAttribute('position')?.count ?? 0) / 3;
    const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1;
    triangles += tri * inst;
  });
  return { drawCalls, triangles: Math.round(triangles) };
}
