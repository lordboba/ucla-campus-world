// Geometry builder for the Royce / Powell landmark models. Pure array maths (no WebGL, no DOM):
// primitives are authored in the footprint's LOCAL frame (see _rp_frame.ts) and written out in
// ZONE coordinates into one non-indexed buffer per material bucket.
import * as THREE from 'three';
import type { FootprintFrame } from './_rp_frame.ts';

export type V3 = [number, number, number];
export type P2 = [number, number];

interface Bucket { p: number[]; n: number[]; uv: number[]; }

export interface ArchOpts {
  /** Number of evenly spaced openings. */
  count: number;
  /** Opening width (the arch radius is w / 2). */
  w: number;
  /** Sill and springing heights (absolute y). The crown is at spring + w / 2. */
  sill: number; spring: number;
  /** Arc segments. */
  segs: number;
  /** Recess depth of the reveal (ignored when flat). */
  depth?: number;
  /** Bucket of the panel closing the recess (glass / shadow); omit for an open arcade. */
  back?: string;
  /** Bucket of the reveal (default 'stone'). */
  reveal?: string;
  /** Margins at the two ends of the wall that stay solid. */
  m0?: number; m1?: number;
  /** Draw the opening as a flat decal on a plain wall (cheap LOD). */
  flat?: boolean;
  /** Width of a proud stone archivolt ring around the arch (0 = none). */
  trim?: number;
}

export class Geo {
  private buckets = new Map<string, Bucket>();
  private ox: number; private oz: number;
  private ax: number; private az: number;
  private nx: number; private nz: number;

  constructor(frame: FootprintFrame) {
    this.ox = frame.origin[0]; this.oz = frame.origin[1];
    this.ax = frame.along[0]; this.az = frame.along[1];
    this.nx = frame.out[0]; this.nz = frame.out[1];
  }

  private bucket(name: string): Bucket {
    let b = this.buckets.get(name);
    if (!b) { b = { p: [], n: [], uv: [] }; this.buckets.set(name, b); }
    return b;
  }

  /** One triangle. `hint`: approximate outward direction used to fix the winding. `uvs`: explicit UVs (else planar, in metres). */
  tri(mat: string, a: V3, b: V3, c: V3, hint?: V3, uvs?: [P2, P2, P2]): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    nx /= len; ny /= len; nz /= len;
    let uvA = uvs?.[0], uvB = uvs?.[1], uvC = uvs?.[2];
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      const t = b; b = c; c = t;
      const tu = uvB; uvB = uvC; uvC = tu;
      nx = -nx; ny = -ny; nz = -nz;
    }
    const bk = this.bucket(mat);
    // planar UV basis: t = up x n (horizontal), bt = n x t
    let tx = nz, tz = -nx;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-4) { tx = 1; tz = 0; } else { tx /= tl; tz /= tl; }
    const bx = ny * tz, by = nz * tx - nx * tz, bz = -ny * tx;
    const wnx = nx * this.ax + nz * this.nx, wnz = nx * this.az + nz * this.nz;
    const pts = [a, b, c];
    const ex = [uvA, uvB, uvC];
    for (let i = 0; i < 3; i++) {
      const q = pts[i];
      bk.p.push(this.ox + q[0] * this.ax + q[2] * this.nx, q[1], this.oz + q[0] * this.az + q[2] * this.nz);
      bk.n.push(wnx, ny, wnz);
      const e = ex[i];
      if (e) bk.uv.push(e[0], e[1]);
      else bk.uv.push(q[0] * tx + q[2] * tz, q[0] * bx + q[1] * by + q[2] * bz);
    }
  }

  quad(mat: string, a: V3, b: V3, c: V3, d: V3, hint?: V3, uvs?: [P2, P2, P2, P2]): void {
    this.tri(mat, a, b, c, hint, uvs ? [uvs[0], uvs[1], uvs[2]] : undefined);
    this.tri(mat, a, c, d, hint, uvs ? [uvs[0], uvs[2], uvs[3]] : undefined);
  }

  /** Vertical wall quad from p0 to p1 (outward normal = (-dz, dx)), optionally pushed `proud` metres outward. */
  wall(mat: string, p0: P2, p1: P2, y0: number, y1: number, proud = 0): void {
    if (y1 <= y0) return;
    const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
    const l = Math.hypot(dx, dz); if (l < 1e-6) return;
    const ox = (-dz / l) * proud, oz = (dx / l) * proud;
    this.quad(mat, [p0[0] + ox, y0, p0[1] + oz], [p1[0] + ox, y0, p1[1] + oz], [p1[0] + ox, y1, p1[1] + oz], [p0[0] + ox, y1, p0[1] + oz], [-dz, 0, dx]);
  }

  /** Proud strip with UVs stretched so a square texture tile repeats a whole number of times (corbel tables). */
  band(mat: string, p0: P2, p1: P2, y0: number, y1: number, proud = 0.06): void {
    const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
    const l = Math.hypot(dx, dz); if (l < 1e-6) return;
    const ox = (-dz / l) * proud, oz = (dx / l) * proud;
    const reps = Math.max(1, Math.round(l / (y1 - y0)));
    this.quad(mat, [p0[0] + ox, y0, p0[1] + oz], [p1[0] + ox, y0, p1[1] + oz], [p1[0] + ox, y1, p1[1] + oz], [p0[0] + ox, y1, p0[1] + oz],
      [-dz, 0, dx], [[0, 0], [reps, 0], [reps, 1], [0, 1]]);
  }

  /** Walls of a closed ring (ordered so that outward = (-dz, dx)). */
  prism(mat: string, ring: P2[], y0: number, y1: number): void {
    for (let i = 0; i < ring.length; i++) this.wall(mat, ring[i], ring[(i + 1) % ring.length], y0, y1);
  }

  /** Horizontal cap of a convex ring, facing up (or down). */
  cap(mat: string, ring: P2[], y: number, up = true): void {
    let cx = 0, cz = 0;
    for (const p of ring) { cx += p[0]; cz += p[1]; }
    cx /= ring.length; cz /= ring.length;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      this.tri(mat, [cx, y, cz], [a[0], y, a[1]], [b[0], y, b[1]], [0, up ? 1 : -1, 0]);
    }
  }

  /** Cone / pyramid from a ring at y0 to an apex. */
  cone(mat: string, ring: P2[], y0: number, apex: V3): void {
    let cx = 0, cz = 0;
    for (const p of ring) { cx += p[0]; cz += p[1]; }
    cx /= ring.length; cz /= ring.length;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const mx = (a[0] + b[0]) / 2 - cx, mz = (a[1] + b[1]) / 2 - cz;
      this.tri(mat, [a[0], y0, a[1]], [b[0], y0, b[1]], apex, [mx, 1, mz]);
    }
  }

  /** Axis-aligned box. `skip` lists faces to omit: any of 'x' (+x), 'X' (-x), 'z' (+z), 'Z' (-z), 't' (top), 'b' (bottom). Bottom is omitted by default. */
  box(mat: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, skip = 'b'): void {
    const ring = rectRing(x0, x1, z0, z1);
    if (!skip.includes('z')) this.wall(mat, ring[0], ring[1], y0, y1);
    if (!skip.includes('x')) this.wall(mat, ring[1], ring[2], y0, y1);
    if (!skip.includes('Z')) this.wall(mat, ring[2], ring[3], y0, y1);
    if (!skip.includes('X')) this.wall(mat, ring[3], ring[0], y0, y1);
    if (!skip.includes('t')) this.quad(mat, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
    if (!skip.includes('b')) this.quad(mat, [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], [0, -1, 0]);
  }

  /**
   * Gabled roof over a rectangle. axis 'x': ridge runs along X; 'z': ridge runs along Z.
   * `ends`: draw the gable-end wall triangle at the low / high end of the ridge axis (in `wallMat`).
   */
  gable(tileMat: string, wallMat: string, x0: number, x1: number, z0: number, z1: number, eave: number, ridge: number,
    axis: 'x' | 'z', ends: [boolean, boolean] = [true, true], overhang = 0.45): void {
    // u = ridge axis, w = across
    const u0 = axis === 'x' ? x0 : z0, u1 = axis === 'x' ? x1 : z1;
    const w0 = axis === 'x' ? z0 : x0, w1 = axis === 'x' ? z1 : x1;
    const wm = (w0 + w1) / 2, half = (w1 - w0) / 2;
    const slope = (ridge - eave) / half;
    const ye = eave - overhang * slope;
    const P = (u: number, y: number, w: number): V3 => (axis === 'x' ? [u, y, w] : [w, y, u]);
    const ua = u0 - (ends[0] ? overhang : 0), ub = u1 + (ends[1] ? overhang : 0);
    for (const sgn of [-1, 1]) {
      const we = wm + sgn * (half + overhang);
      const hint = P(0, 1, sgn * slope);
      this.quad(tileMat, P(ua, ye, we), P(ub, ye, we), P(ub, ridge, wm), P(ua, ridge, wm), hint);
    }
    if (ends[0]) this.tri(wallMat, P(u0, eave, w0), P(u0, eave, w1), P(u0, ridge, wm), P(-1, 0, 0));
    if (ends[1]) this.tri(wallMat, P(u1, eave, w0), P(u1, eave, w1), P(u1, ridge, wm), P(1, 0, 0));
  }

  /**
   * Wall from p0 to p1 between y0 and y1 pierced by `count` round-arched openings.
   * Deep mode cuts real holes with reveals (and an optional back panel); flat mode draws decals.
   */
  archWall(mat: string, p0: P2, p1: P2, y0: number, y1: number, o: ArchOpts): void {
    const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
    const L = Math.hypot(dx, dz);
    if (L < 1e-6 || y1 <= y0) return;
    const ex = dx / L, ez = dz / L;          // along
    const qx = -ez, qz = ex;                 // outward
    const hint: V3 = [qx, 0, qz];
    const m0 = o.m0 ?? 0, m1 = o.m1 ?? 0;
    const span = L - m0 - m1;
    const bw = span / o.count;
    const w = Math.min(o.w, bw - 0.25);
    const r = w / 2;
    const segs = Math.max(2, o.segs);
    const spring = Math.min(o.spring, y1 - r - 0.1);
    const sill = Math.max(o.sill, y0);
    // point at distance s along the wall, height y, inset t behind the wall face
    const P = (s: number, y: number, t = 0): V3 => [p0[0] + ex * s - qx * t, y, p0[1] + ez * s - qz * t];
    const revealMat = o.reveal ?? 'stone';

    if (o.flat || w <= 0.2) {
      this.quad(mat, P(0, y0), P(L, y0), P(L, y1), P(0, y1), hint);
      if (!o.back || w <= 0.2) return;
      const t = -0.04;
      for (let i = 0; i < o.count; i++) {
        const cx = m0 + bw * (i + 0.5);
        this.quad(o.back, P(cx - r, sill, t), P(cx + r, sill, t), P(cx + r, spring, t), P(cx - r, spring, t), hint);
        for (let k = 0; k < segs; k++) {
          const a0 = Math.PI * (1 - k / segs), a1 = Math.PI * (1 - (k + 1) / segs);
          this.tri(o.back, P(cx, spring, t), P(cx + r * Math.cos(a0), spring + r * Math.sin(a0), t), P(cx + r * Math.cos(a1), spring + r * Math.sin(a1), t), hint);
        }
      }
      return;
    }

    const depth = o.depth ?? 0.3;
    if (m0 > 0) this.quad(mat, P(0, y0), P(m0, y0), P(m0, y1), P(0, y1), hint);
    if (m1 > 0) this.quad(mat, P(L - m1, y0), P(L, y0), P(L, y1), P(L - m1, y1), hint);
    for (let i = 0; i < o.count; i++) {
      const b0 = m0 + bw * i, b1 = b0 + bw, cx = (b0 + b1) / 2;
      const o0 = cx - r, o1 = cx + r;
      if (sill > y0) this.quad(mat, P(b0, y0), P(b1, y0), P(b1, sill), P(b0, sill), hint);
      this.quad(mat, P(b0, sill), P(o0, sill), P(o0, y1), P(b0, y1), hint);
      this.quad(mat, P(o1, sill), P(b1, sill), P(b1, y1), P(o1, y1), hint);
      // jambs + sill reveal
      const inL: V3 = [ex, 0, ez], inR: V3 = [-ex, 0, -ez];
      this.quad(revealMat, P(o0, sill), P(o0, sill, depth), P(o0, spring, depth), P(o0, spring), inL);
      this.quad(revealMat, P(o1, sill), P(o1, sill, depth), P(o1, spring, depth), P(o1, spring), inR);
      if (sill > y0 + 1e-3) this.quad(revealMat, P(o0, sill), P(o1, sill), P(o1, sill, depth), P(o0, sill, depth), [0, 1, 0]);
      for (let k = 0; k < segs; k++) {
        const a0 = Math.PI * (1 - k / segs), a1 = Math.PI * (1 - (k + 1) / segs);
        const s0 = cx + r * Math.cos(a0), h0 = spring + r * Math.sin(a0);
        const s1 = cx + r * Math.cos(a1), h1 = spring + r * Math.sin(a1);
        // wall above the arc
        this.quad(mat, P(s0, h0), P(s1, h1), P(s1, y1), P(s0, y1), hint);
        // intrados
        const am = (a0 + a1) / 2;
        const inx = -Math.cos(am), iny = -Math.sin(am);
        this.quad(revealMat, P(s0, h0), P(s1, h1), P(s1, h1, depth), P(s0, h0, depth), [ex * inx, iny, ez * inx]);
        if (o.trim) {
          const R = r + o.trim, t = -0.07;
          this.quad('stone', P(s0, h0, t), P(s1, h1, t),
            P(cx + R * Math.cos(a1), spring + R * Math.sin(a1), t), P(cx + R * Math.cos(a0), spring + R * Math.sin(a0), t), hint);
        }
      }
      if (o.back) this.quad(o.back, P(o0, sill, depth), P(o1, sill, depth), P(o1, spring + r, depth), P(o0, spring + r, depth), hint);
    }
  }

  /** Round (rose) window on the wall p0->p1: glass disc with a proud stone ring and spokes. Centre at distance s along the wall. */
  rose(p0: P2, p1: P2, s: number, y: number, r: number, segs: number, spokes: number): void {
    const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
    const L = Math.hypot(dx, dz);
    const ex = dx / L, ez = dz / L, qx = -ez, qz = ex;
    const hint: V3 = [qx, 0, qz];
    const P = (a: number, rad: number, t: number): V3 => {
      const d = s + rad * Math.cos(a);
      return [p0[0] + ex * d + qx * t, y + rad * Math.sin(a), p0[1] + ez * d + qz * t];
    };
    const ring = r * 0.2;
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
      this.tri('glass', P(0, 0, 0.05), P(a0, r, 0.05), P(a1, r, 0.05), hint);
      this.quad('stone', P(a0, r, 0.1), P(a1, r, 0.1), P(a1, r + ring, 0.1), P(a0, r + ring, 0.1), hint);
    }
    const sw = 0.045;
    for (let k = 0; k < spokes; k++) {
      const a = (k / spokes) * Math.PI * 2;
      this.quad('stone', P(a - sw, r, 0.08), P(a + sw, r, 0.08), P(a + sw * 4, r * 0.25, 0.08), P(a - sw * 4, r * 0.25, 0.08), hint);
    }
    if (spokes > 0) {
      const n = Math.max(6, spokes);
      for (let k = 0; k < n; k++) {
        const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
        this.tri('stone', P(0, 0, 0.09), P(a0, r * 0.27, 0.09), P(a1, r * 0.27, 0.09), hint);
      }
    }
  }

  triangleCount(): number {
    let n = 0;
    for (const b of this.buckets.values()) n += b.p.length / 9;
    return n;
  }

  /** One BufferGeometry per non-empty bucket. */
  geometries(): Map<string, THREE.BufferGeometry> {
    const out = new Map<string, THREE.BufferGeometry>();
    for (const [name, b] of this.buckets) {
      if (!b.p.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.p), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(b.n), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(b.uv), 2));
      g.computeBoundingBox(); g.computeBoundingSphere();
      out.set(name, g);
    }
    return out;
  }

  /** Everything merged into a single vertex-coloured geometry (bucket name -> colour). Used for the far LOD. */
  mergedColored(colors: Record<string, number>): THREE.BufferGeometry {
    let n = 0;
    for (const b of this.buckets.values()) n += b.p.length;
    const pos = new Float32Array(n), nor = new Float32Array(n), col = new Float32Array(n);
    let o = 0;
    const c = new THREE.Color();
    for (const [name, b] of this.buckets) {
      c.setHex(colors[name] ?? 0x999999, THREE.SRGBColorSpace);
      pos.set(b.p, o); nor.set(b.n, o);
      for (let i = 0; i < b.p.length; i += 3) { col[o + i] = c.r; col[o + i + 1] = c.g; col[o + i + 2] = c.b; }
      o += b.p.length;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

/** Rectangle ring ordered front(+z) -> +x -> back -> -x so that prism()/wall() normals point outward. */
export function rectRing(x0: number, x1: number, z0: number, z1: number): P2[] {
  return [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
}

/** Regular n-gon ring (same ordering convention). rot = 0 puts a VERTEX at +z; rot = PI/n puts a flat face at +z. */
export function ngonRing(cx: number, cz: number, r: number, n: number, rot = 0): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    out.push([cx + r * Math.sin(a), cz + r * Math.cos(a)]);
  }
  return out;
}
