// Geometry helpers and the merge batch of signature interiors. Everything static
// is merged into one mesh per (material, storey) so a large hall costs a handful
// of draw calls; repeated small items (seats, chairs) use InstancedMesh instead.
// Vertex colours carry tint × a baked ambient-occlusion gradient.

import * as THREE from 'three';
import type { Vec2 } from '../geom.ts';
import type { MaterialKit } from './materials.ts';

/** Ambient-occlusion / bounce factor at a world position (1 = unshaded). */
export type AoFn = (x: number, y: number, z: number) => number;

const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Typical room AO: darker towards the floor and right under the ceiling. */
export function roomAo(y0: number, h: number): AoFn {
  return (_x, y) => { const r = y - y0; return (0.74 + 0.26 * smooth(0, 1.6, r)) * (1 - 0.1 * smooth(h - 1.2, h, r)); };
}

interface Bucket { mat: string; group: string; pos: number[]; nor: number[]; uv: number[]; col: number[] }

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color(), _nm = new THREE.Matrix3();

export class Batch {
  private buckets = new Map<string, Bucket>();
  /** Group tag (storey) of everything added next. */
  group = '';
  /** AO applied to everything added next (null = none). */
  ao: AoFn | null = null;

  constructor(readonly kit: MaterialKit) {}

  /**
   * Merge a geometry. uv are divided by uvScale (geometry uv in metres → texture repeats every uvScale m).
   * The geometry is disposed unless keep is set.
   */
  add(mat: string, geo: THREE.BufferGeometry, o: { m?: THREE.Matrix4; color?: THREE.ColorRepresentation; uvScale?: number; ao?: AoFn | null; keep?: boolean } = {}): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), uv = g.getAttribute('uv'), col = g.getAttribute('color');
    const key = `${mat}|${this.group}`;
    let b = this.buckets.get(key);
    if (!b) { b = { mat, group: this.group, pos: [], nor: [], uv: [], col: [] }; this.buckets.set(key, b); }
    const m = o.m, ao = o.ao === undefined ? this.ao : o.ao, k = 1 / (o.uvScale ?? 1);
    if (m) _nm.getNormalMatrix(m);
    const base = _c.set(o.color ?? '#ffffff'), br = base.r, bg = base.g, bb = base.b;
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i); if (m) _v.applyMatrix4(m);
      if (nor) { _n.fromBufferAttribute(nor, i); if (m) _n.applyMatrix3(_nm).normalize(); } else _n.set(0, 1, 0);
      b.pos.push(_v.x, _v.y, _v.z); b.nor.push(_n.x, _n.y, _n.z);
      b.uv.push(uv ? uv.getX(i) * k : 0, uv ? uv.getY(i) * k : 0);
      const a = ao ? ao(_v.x, _v.y, _v.z) : 1;
      const cr = col ? col.getX(i) : 1, cg = col ? col.getY(i) : 1, cb = col ? col.getZ(i) : 1;
      b.col.push(br * cr * a, bg * cg * a, bb * cb * a);
    }
    if (g !== geo) g.dispose();
    if (!o.keep) geo.dispose();
  }

  /** Box centred at (x, y, z), rotated rotY about the vertical axis. */
  box(mat: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, rotY = 0, uvScale = 1): void {
    this.add(mat, boxGeo(sx, sy, sz), { m: new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z), color, uvScale });
  }

  /** Square-section beam between two 3D points (ribs, rails, chains). */
  beam(mat: string, a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, color: THREE.ColorRepresentation): void {
    const d = new THREE.Vector3().subVectors(b, a), len = d.length();
    if (len < 1e-4) return;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize());
    const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    this.add(mat, boxGeo(w, h, len), { m, color });
  }

  /** One mesh per bucket, named "<material>|<group>". */
  build(root: THREE.Object3D): void {
    for (const b of this.buckets.values()) {
      if (!b.pos.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      g.computeBoundingSphere(); g.computeBoundingBox();
      const mesh = new THREE.Mesh(g, this.kit.get(b.mat));
      mesh.name = `${b.mat}|${b.group}`;
      root.add(mesh);
    }
    this.buckets.clear();
  }

  get triangles(): number { let n = 0; for (const b of this.buckets.values()) n += b.pos.length / 9; return n; }
}

// ------------------------------------------------------------------ primitives
/** Box with uv in metres on every face. */
export function boxGeo(sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const x = sx / 2, y = sy / 2, z = sz / 2, P: number[] = [], N: number[] = [], U: number[] = [];
  const face = (o: number[][], n: number[], uu: number, vv: number): void => {
    const [a, b, c, d] = o;
    for (const [p, uv] of [[a, [0, 0]], [b, [uu, 0]], [c, [uu, vv]], [a, [0, 0]], [c, [uu, vv]], [d, [0, vv]]] as [number[], number[]][]) { P.push(...p); N.push(...n); U.push(...uv); }
  };
  face([[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]], [0, 0, 1], sx, sy);
  face([[x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z]], [0, 0, -1], sx, sy);
  face([[x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]], [1, 0, 0], sz, sy);
  face([[-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]], [-1, 0, 0], sz, sy);
  face([[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]], [0, 1, 0], sx, sz);
  face([[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]], [0, -1, 0], sx, sz);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  return g;
}

/** Horizontal polygon (plan points) at height y; up = normal +y (floors) else -y (ceilings). uv = plan metres. */
export function polyGeo(pts: readonly Vec2[], y: number, up = true, holes: readonly (readonly Vec2[])[] = []): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], up ? -p[1] : p[1])));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], up ? -p[1] : p[1]))));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(up ? -Math.PI / 2 : Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

/** Quad strip between two rings of plan points at heights (floor AO bands, tier risers). Colours per ring. */
export function bandGeo(outer: readonly Vec2[], inner: readonly Vec2[], yo: number, yi: number, co: number, ci: number, closed = true): THREE.BufferGeometry {
  const P: number[] = [], C: number[] = [], U: number[] = [];
  const n = outer.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % n;
    const a = [outer[i][0], yo, outer[i][1]], b = [outer[j][0], yo, outer[j][1]], c = [inner[j][0], yi, inner[j][1]], d = [inner[i][0], yi, inner[i][1]];
    for (const [p, k] of [[a, co], [c, ci], [b, co], [a, co], [d, ci], [c, ci]] as [number[], number][]) { P.push(...p); C.push(k, k, k); U.push(p[0], -p[2]); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.computeVertexNormals();
  return g;
}

/** Parametric surface (u, v in [0,1]) → indexed grid with smooth normals; uv = (u * uLen, v * vLen). */
export function surfaceGeo(nu: number, nv: number, fn: (u: number, v: number, out: THREE.Vector3) => void, uLen = 1, vLen = 1): THREE.BufferGeometry {
  const P: number[] = [], U: number[] = [], I: number[] = [], t = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { fn(i / nu, j / nv, t); P.push(t.x, t.y, t.z); U.push((i / nu) * uLen, (j / nv) * vLen); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    I.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ opening outlines and walls
export interface Hole { s0: number; s1: number; bottom: number; top: number; shape: 'flat' | 'round' | 'pointed' }

/** Outline points of an opening's head from (s0, spring) to (s1, spring) (exclusive of the jambs). */
function headPoints(h: Hole, top: number, steps = 10): THREE.Vector2[] {
  const w = h.s1 - h.s0, out: THREE.Vector2[] = [];
  if (h.shape === 'flat') return [new THREE.Vector2(h.s0, top), new THREE.Vector2(h.s1, top)];
  const rise = h.shape === 'round' ? w / 2 : w * 0.75, spring = top - rise;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let x: number, y: number;
    if (h.shape === 'round') { const a = Math.PI - Math.PI * t; x = h.s0 + w / 2 + (w / 2) * Math.cos(a); y = spring + (w / 2) * Math.sin(a); }
    else {
      // pointed (equilateral-ish): two arcs of radius w centred on the opposite springing points
      const side = t <= 0.5 ? 0 : 1, tt = side === 0 ? t * 2 : (1 - t) * 2;
      const ang = (Math.PI / 3) * tt, r = w;
      x = side === 0 ? h.s1 - r * Math.cos(ang) : h.s0 + r * Math.cos(ang);
      y = spring + r * Math.sin(ang) * (rise / (w * Math.sin(Math.PI / 3)));
    }
    out.push(new THREE.Vector2(x, y));
  }
  return out;
}

/** Spring height of a hole's head (where the jambs end). */
export const springOf = (h: Hole): number => h.shape === 'flat' ? h.top : h.top - (h.shape === 'round' ? (h.s1 - h.s0) / 2 : (h.s1 - h.s0) * 0.75);

/** Closed outline of an opening (for glass panes and frames), in (s, height), from (s0, bottom) round to (s1, bottom). */
export function holeOutline(h: Hole): THREE.Vector2[] {
  if (h.shape === 'flat') return [new THREE.Vector2(h.s0, h.bottom), new THREE.Vector2(h.s0, h.top), new THREE.Vector2(h.s1, h.top), new THREE.Vector2(h.s1, h.bottom)];
  const head = headPoints(h, h.top);
  return springOf(h) > h.bottom + 0.01 ? [new THREE.Vector2(h.s0, h.bottom), ...head, new THREE.Vector2(h.s1, h.bottom)] : head;
}

/**
 * A straight wall piece `len` long, `height` high, `depth` thick (extruded along +z of the returned
 * geometry, x along the wall, y up). Holes touching the bottom become notches (doors), the rest holes.
 */
export function wallGeo(len: number, height: number, depth: number, holes: Hole[]): THREE.BufferGeometry {
  // an opening at least as tall as the piece splits it into separate pieces (no sliver above the opening)
  const full = holes.filter((h) => h.bottom <= 0.02 && h.top >= height - 0.08).sort((a, b) => a.s0 - b.s0);
  if (full.length) {
    const parts: THREE.BufferGeometry[] = [];
    let x = 0;
    for (const f of [...full, { s0: len, s1: len } as Hole]) {
      const a = x, b = Math.min(len, f.s0);
      if (b - a > 0.03) {
        const g = wallGeo(b - a, height, depth, holes.filter((h) => !full.includes(h) && h.s0 >= a && h.s1 <= b).map((h) => ({ ...h, s0: h.s0 - a, s1: h.s1 - a })));
        g.translate(a, 0, 0); parts.push(g);
      }
      x = Math.max(x, f.s1);
    }
    return concatGeo(parts);
  }
  // an opening taller than the wall piece becomes a flat-topped notch (never an inverted arch)
  const hs = holes.map((h) => (h.top > height - 0.08 ? { ...h, top: height - 0.08, shape: 'flat' as const } : { ...h })).map((h) => ({ ...h, s0: Math.max(0.02, h.s0), s1: Math.min(len - 0.02, h.s1) }))
    .filter((h) => h.s1 - h.s0 > 0.05 && h.top - h.bottom > 0.05).sort((a, b) => a.s0 - b.s0);
  const notches: Hole[] = [], inner: Hole[] = [];
  for (const h of hs) {
    if (h.bottom > 0.02) { inner.push(h); continue; }
    const last = notches[notches.length - 1];
    if (last && h.s0 < last.s1 + 0.05) { last.s1 = Math.max(last.s1, h.s1); last.top = Math.max(last.top, h.top); last.shape = 'flat'; } else notches.push({ ...h, bottom: 0 });
  }
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (const n of notches) {
    shape.lineTo(n.s0, 0);
    for (const p of holeOutline(n).slice(1, -1)) shape.lineTo(p.x, p.y);
    shape.lineTo(n.s1, 0);
  }
  shape.lineTo(len, 0); shape.lineTo(len, height); shape.lineTo(0, height); shape.closePath();
  for (const h of inner) {
    const path = new THREE.Path(holeOutline(h).reverse());
    shape.holes.push(path);
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1, steps: 1 });
  return g;
}

/** Matrix taking wall-local (x along a→b, y up, z inward) to world, floor at y0. */
export function edgeMatrix(a: Vec2, b: Vec2, y0: number): THREE.Matrix4 {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
  // inward normal of a counter-clockwise outline: (-uz, ux)
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(ux, 0, uz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-uz, 0, ux)).setPosition(a[0], y0, a[1]);
}

/** Flat ring (frame / architrave) around an opening: outline offset by `w`, extruded `d`. */
export function frameGeo(h: Hole, w: number, d: number): THREE.BufferGeometry {
  const outer: Hole = { ...h, s0: h.s0 - w, s1: h.s1 + w, top: h.top + w };
  const o = holeOutline(outer), i = holeOutline(h);
  const shape = new THREE.Shape([...o, ...i.reverse()]);
  return new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 1 });
}

/** Sutherland–Hodgman clip of a polygon by the half-plane dot(p - o, n) >= 0. */
export function clipHalf(pts: readonly Vec2[], ox: number, oz: number, nx: number, nz: number): Vec2[] {
  const out: Vec2[] = [], f = (p: Vec2): number => (p[0] - ox) * nx + (p[1] - oz) * nz;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

/** Concatenate non-indexed geometries with the same attributes (position, normal, uv). */
export function concatGeo(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const arrs: number[] = [];
    let size = name === 'uv' ? 2 : 3;
    for (const p of parts) {
      const g = p.index ? p.toNonIndexed() : p, a = g.getAttribute(name);
      if (a) { size = a.itemSize; for (let i = 0; i < a.count * a.itemSize; i++) arrs.push((a.array as ArrayLike<number>)[i]); }
      if (g !== p) g.dispose();
    }
    out.setAttribute(name, new THREE.Float32BufferAttribute(arrs, size));
  }
  for (const p of parts) p.dispose();
  return out;
}
