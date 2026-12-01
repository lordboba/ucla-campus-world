// Merged-geometry builder, lettering atlas, shared materials, flags and model assembly for the sports-venue
// landmarks. Everything here works without WebGL; only the atlas needs a DOM canvas and degrades to "no
// lettering" when `document` is missing (unit tests under node).
import * as THREE from 'three';
import type { XZ } from '../../../shared/types.ts';
import type { LandmarkModel, LandmarkSolid } from './types.ts';
import { Frame } from './_venue_math.ts';
// Lit materials are MeshStandardMaterial (rough, non-metallic), not Lambert: the lit exterior's rig lights shaded faces
// through the HDR sky (scene.environment), which Lambert ignores — Lambert surfaces in shadow render pure black there.

export type V3 = [number, number, number];
export interface UVRect { u0: number; v0: number; u1: number; v1: number; }

const LIN = new Map<number, V3>();
function srgbToLinear(c: number): number { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
/** 0xrrggbb (sRGB) -> linear working-space triple, cached. */
export function lin(hex: number): V3 {
  let v = LIN.get(hex);
  if (!v) {
    v = [srgbToLinear(((hex >> 16) & 255) / 255), srgbToLinear(((hex >> 8) & 255) / 255), srgbToLinear((hex & 255) / 255)];
    LIN.set(hex, v);
  }
  return v;
}
/** Mix two 0xrrggbb colours (t = 0 -> a). */
export function mixHex(a: number, b: number, t: number): number {
  const m = (sa: number, sb: number): number => Math.round(sa + (sb - sa) * t);
  return (m((a >> 16) & 255, (b >> 16) & 255) << 16) | (m((a >> 8) & 255, (b >> 8) & 255) << 8) | m(a & 255, b & 255);
}

/**
 * Accumulates flat-shaded, vertex-coloured primitives into one indexed BufferGeometry. All coordinates are
 * given in the current `frame` (local u, y, v) and stored in zone coordinates.
 */
export class GeomBuilder {
  frame: Frame | null = null;
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uvs: number[] = [];
  private idx: number[] = [];
  private n = 0;
  constructor(private readonly withUV = false) {}

  get triangles(): number { return this.idx.length / 3; }
  get vertices(): number { return this.n; }

  private tp(p: V3): V3 {
    const f = this.frame;
    return f ? [f.x(p[0], p[2]), p[1], f.z(p[0], p[2])] : p;
  }
  private vert(p: V3, nx: number, ny: number, nz: number, c: V3, u: number, v: number): number {
    this.pos.push(p[0], p[1], p[2]); this.nor.push(nx, ny, nz); this.col.push(c[0], c[1], c[2]);
    if (this.withUV) this.uvs.push(u, v);
    return this.n++;
  }

  tri(a: V3, b: V3, c: V3, color: number): void {
    const A = this.tp(a), B = this.tp(b), C = this.tp(c);
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const cl = lin(color);
    const i = this.vert(A, nx, ny, nz, cl, 0, 0); this.vert(B, nx, ny, nz, cl, 0, 0); this.vert(C, nx, ny, nz, cl, 0, 0);
    this.idx.push(i, i + 1, i + 2);
  }

  /** Quad a-b-c-d (a -> uv bottom-left, b bottom-right, c top-right, d top-left). */
  quad(a: V3, b: V3, c: V3, d: V3, color: number, uv?: UVRect): void {
    const A = this.tp(a), B = this.tp(b), C = this.tp(c), D = this.tp(d);
    const ux = C[0] - A[0], uy = C[1] - A[1], uz = C[2] - A[2], vx = D[0] - B[0], vy = D[1] - B[1], vz = D[2] - B[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const cl = lin(color);
    const u0 = uv ? uv.u0 : 0, v0 = uv ? uv.v0 : 0, u1 = uv ? uv.u1 : 1, v1 = uv ? uv.v1 : 1;
    const i = this.vert(A, nx, ny, nz, cl, u0, v0);
    this.vert(B, nx, ny, nz, cl, u1, v0); this.vert(C, nx, ny, nz, cl, u1, v1); this.vert(D, nx, ny, nz, cl, u0, v1);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** Horizontal rectangle centred at (cu, cv), size su x sv, rotated by `rot` inside the frame. */
  rect(cu: number, cv: number, y: number, su: number, sv: number, color: number, rot = 0, uv?: UVRect): void {
    const c = Math.cos(rot), s = Math.sin(rot), hu = su / 2, hv = sv / 2;
    const P = (lu: number, lv: number): V3 => [cu + lu * c - lv * s, y, cv + lu * s + lv * c];
    this.quad(P(-hu, hv), P(hu, hv), P(hu, -hv), P(-hu, -hv), color, uv);
  }

  /** Box with its base at y0; `rot` turns it about the vertical axis inside the frame. `bottom` adds the underside. */
  box(cu: number, y0: number, cv: number, su: number, sy: number, sv: number, color: number, rot = 0, bottom = false, topColor = color): void {
    const c = Math.cos(rot), s = Math.sin(rot), hu = su / 2, hv = sv / 2, y1 = y0 + sy;
    const P = (lu: number, y: number, lv: number): V3 => [cu + lu * c - lv * s, y, cv + lu * s + lv * c];
    const a0 = P(-hu, y0, hv), b0 = P(hu, y0, hv), c0 = P(hu, y0, -hv), d0 = P(-hu, y0, -hv);
    const a1 = P(-hu, y1, hv), b1 = P(hu, y1, hv), c1 = P(hu, y1, -hv), d1 = P(-hu, y1, -hv);
    this.quad(a0, b0, b1, a1, color); this.quad(b0, c0, c1, b1, color);
    this.quad(c0, d0, d1, c1, color); this.quad(d0, a0, a1, d1, color);
    this.quad(a1, b1, c1, d1, topColor);
    if (bottom) this.quad(d0, c0, b0, a0, color);
  }

  /** Square-section bar between two points (4 sides, no end caps). */
  beam(a: V3, b: V3, w: number, color: number): void {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    const tx = dx / len, ty = dy / len, tz = dz / len;
    // Any vector not parallel to the bar gives a stable perpendicular pair.
    let px = -tz, py = 0, pz = tx;
    if (Math.abs(ty) > 0.99) { px = 1; py = 0; pz = 0; }
    const pl = Math.hypot(px, py, pz); px /= pl; py /= pl; pz /= pl;
    const qx = ty * pz - tz * py, qy = tz * px - tx * pz, qz = tx * py - ty * px;
    const h = w / 2;
    const C = (o: V3, sp: number, sq: number): V3 => [o[0] + (px * sp + qx * sq) * h, o[1] + (py * sp + qy * sq) * h, o[2] + (pz * sp + qz * sq) * h];
    const s: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const s0 = s[i], s1 = s[(i + 1) % 4];
      this.quad(C(a, s0[0], s0[1]), C(a, s1[0], s1[1]), C(b, s1[0], s1[1]), C(b, s0[0], s0[1]), color);
    }
  }

  /**
   * Vertical panel centred at (cu, cv) facing the horizontal normal (nu, nv), `eps` in front of that point.
   * UVs are laid out so text reads correctly for a viewer standing in front of it.
   */
  panel(cu: number, cv: number, y0: number, y1: number, width: number, nu: number, nv: number, color: number, uv?: UVRect, eps = 0): void {
    const l = Math.hypot(nu, nv) || 1; nu /= l; nv /= l;
    const ru = nv, rv = -nu, h = width / 2; // viewer's right when looking at the panel
    const ou = cu + nu * eps, ov = cv + nv * eps;
    this.quad([ou - ru * h, y0, ov - rv * h], [ou + ru * h, y0, ov + rv * h], [ou + ru * h, y1, ov + rv * h], [ou - ru * h, y1, ov - rv * h], color, uv);
  }

  /** Vertical (optionally tapered) cylinder; `capTop` closes the top. */
  cyl(cu: number, cv: number, y0: number, y1: number, r0: number, r1: number, seg: number, color: number, capTop = true): void {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      this.quad([cu + c0 * r0, y0, cv + s0 * r0], [cu + c1 * r0, y0, cv + s1 * r0], [cu + c1 * r1, y1, cv + s1 * r1], [cu + c0 * r1, y1, cv + s0 * r1], color);
      if (capTop && r1 > 0) this.tri([cu, y1, cv], [cu + c0 * r1, y1, cv + s0 * r1], [cu + c1 * r1, y1, cv + s1 * r1], color);
    }
  }

  /** Flat disc (triangle fan) or annulus sector. */
  disc(cu: number, cv: number, y: number, r: number, seg: number, color: number, rInner = 0, a0 = 0, a1 = Math.PI * 2): void {
    for (let i = 0; i < seg; i++) {
      const p = a0 + ((a1 - a0) * i) / seg, q = a0 + ((a1 - a0) * (i + 1)) / seg;
      const cp = Math.cos(p), sp = Math.sin(p), cq = Math.cos(q), sq = Math.sin(q);
      if (rInner > 0) {
        this.quad([cu + cp * rInner, y, cv + sp * rInner], [cu + cp * r, y, cv + sp * r], [cu + cq * r, y, cv + sq * r], [cu + cq * rInner, y, cv + sq * rInner], color);
      } else this.tri([cu, y, cv], [cu + cp * r, y, cv + sp * r], [cu + cq * r, y, cv + sq * r], color);
    }
  }

  /** Flat polygon at height y (frame coordinates), triangulated with optional holes. */
  poly(ring: readonly XZ[], y: number, color: number, holes: readonly (readonly XZ[])[] = []): void {
    if (ring.length < 3) return;
    const contour = ring.map(p => new THREE.Vector2(p[0], p[1]));
    const hs = holes.map(h => h.map(p => new THREE.Vector2(p[0], p[1])));
    const faces = THREE.ShapeUtils.triangulateShape(contour, hs);
    const all: XZ[] = [...ring];
    for (const h of holes) all.push(...h);
    for (const f of faces) {
      const a = all[f[0]], b = all[f[1]], c = all[f[2]];
      this.tri([a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], color);
    }
  }

  /** Vertical wall along a polyline / ring. */
  wall(line: readonly XZ[], y0: number, y1: number, color: number, closed = true): void {
    const n = line.length, m = closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const a = line[i], b = line[(i + 1) % n];
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], color);
    }
  }

  /** Extruded ring: walls + flat top. */
  prism(ring: readonly XZ[], y0: number, y1: number, color: number, topColor = color, holes: readonly (readonly XZ[])[] = []): void {
    this.wall(ring, y0, y1, color);
    for (const h of holes) this.wall(h, y0, y1, color);
    this.poly(ring, y1, topColor, holes);
  }

  /** Flat strip of constant width following a polyline (lane lines, foul lines). */
  strip(line: readonly XZ[], y: number, width: number, color: number, closed = false): void {
    const n = line.length, m = closed ? n : n - 1, h = width / 2;
    for (let i = 0; i < m; i++) {
      const a = line[i], b = line[(i + 1) % n];
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
      if (l < 1e-6) continue;
      const nx = (-dz / l) * h, nz = (dx / l) * h;
      this.quad([a[0] - nx, y, a[1] - nz], [b[0] - nx, y, b[1] - nz], [b[0] + nx, y, b[1] + nz], [a[0] + nx, y, a[1] + nz], color);
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.withUV) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Lettering atlas: every sign, number and painted logo of one venue lives in ONE canvas texture.

type Painter = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void;

export interface TextStyle { color?: string; bg?: string; font?: string; stroke?: string; pad?: number; }

export class VenueAtlas {
  readonly size: number;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private px = 0; private py = 0; private rowH = 0;
  private tex: THREE.CanvasTexture | null = null;

  constructor(size = 1024) {
    this.size = size;
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      this.canvas = c;
      this.ctx = c.getContext('2d');
    }
  }

  /** True when a real canvas backs the atlas (browser); false under node. */
  get available(): boolean { return this.ctx !== null; }

  /** Reserve a w x h pixel cell (shelf packing, 2 px gutter), paint it, return its UV rectangle. */
  paint(w: number, h: number, fn: Painter): UVRect {
    w = Math.min(Math.ceil(w), this.size - 4); h = Math.ceil(h);
    if (this.px + w + 2 > this.size) { this.px = 0; this.py += this.rowH + 2; this.rowH = 0; }
    const x = this.px + 1, y = this.py + 1;
    this.px += w + 2; if (h > this.rowH) this.rowH = h;
    if (y + h > this.size) return { u0: 0, v0: 0, u1: 0, v1: 0 }; // atlas full: degenerate (invisible) cell
    const ctx = this.ctx;
    if (ctx) {
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      fn(ctx, x, y, w, h);
      ctx.restore();
    }
    const s = this.size;
    return { u0: x / s, u1: (x + w) / s, v0: 1 - (y + h) / s, v1: 1 - y / s };
  }

  /** A cell holding one line of text scaled to fit. Transparent background unless `bg` is given. */
  text(str: string, w: number, h: number, style: TextStyle = {}): UVRect {
    return this.paint(w, h, (ctx, x, y, cw, ch) => {
      if (style.bg) { ctx.fillStyle = style.bg; ctx.fillRect(x, y, cw, ch); }
      const pad = style.pad ?? Math.round(ch * 0.1);
      const fontPx = Math.max(6, ch - pad * 2);
      const face = style.font ?? '700 %px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
      ctx.font = face.replace('%', String(fontPx));
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(str).width || 1;
      const sx = Math.min(1, (cw - pad * 2) / tw);
      ctx.translate(x + cw / 2, y + ch / 2 + fontPx * 0.04);
      ctx.scale(sx, 1);
      if (style.stroke) { ctx.lineWidth = Math.max(2, fontPx * 0.12); ctx.lineJoin = 'round'; ctx.strokeStyle = style.stroke; ctx.strokeText(str, 0, 0); }
      ctx.fillStyle = style.color ?? '#ffffff';
      ctx.fillText(str, 0, 0);
    });
  }

  texture(): THREE.CanvasTexture | null {
    if (!this.canvas) return null;
    if (!this.tex) {
      const t = new THREE.CanvasTexture(this.canvas);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      this.tex = t;
    }
    return this.tex;
  }
}

/** Original stylised rose: a spiral of overlapping petals with two leaves (no relation to any real logo). */
export function paintRoseEmblem(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const cx = x + w / 2, cy = y + h * 0.46, r = Math.min(w, h) * 0.36;
  ctx.fillStyle = '#2f7d3c';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(cx + s * r * 0.95, cy + r * 0.85, r * 0.62, r * 0.26, s * -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#1f5c2b';
  ctx.fillRect(cx - r * 0.07, cy + r * 0.7, r * 0.14, r * 0.75);
  const shades = ['#8e1226', '#b3182f', '#cf2a3f', '#e0475a', '#b3182f', '#8e1226'];
  for (let i = 0; i < 6; i++) {
    const k = 1 - i / 6.5, a = i * 2.4;
    ctx.fillStyle = shades[i];
    ctx.beginPath();
    ctx.ellipse(cx + Math.cos(a) * r * 0.16 * k, cy + Math.sin(a) * r * 0.16 * k, r * k, r * k * 0.86, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#5c0a18'; ctx.lineWidth = Math.max(1.5, r * 0.07); ctx.lineCap = 'round';
  ctx.beginPath();
  for (let t = 0; t <= 1; t += 0.02) {
    const a = t * Math.PI * 4.5, rr = r * 0.08 + r * 0.72 * t;
    const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr * 0.9;
    if (t === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
}

// ---------------------------------------------------------------------------------------------------------
// Flags: one small dynamic mesh for all flags of a venue; update() rewrites vertex positions in place.

export interface FlagSpec { x: number; y: number; z: number; w: number; h: number; color: number; }

export class FlagSet {
  readonly mesh: THREE.Mesh;
  private readonly attr: THREE.BufferAttribute;
  private readonly specs: FlagSpec[];
  private static readonly SEG = 4;
  /** Wind direction in zone coordinates (unit vector); defaults to a breeze towards the east-southeast. */
  windX = 0.94; windZ = 0.34;

  constructor(specs: FlagSpec[], material: THREE.Material) {
    this.specs = specs;
    const S = FlagSet.SEG, per = (S + 1) * 2;
    const pos = new Float32Array(specs.length * per * 3);
    const col = new Float32Array(specs.length * per * 3);
    const nor = new Float32Array(specs.length * per * 3);
    const idx: number[] = [];
    specs.forEach((f, k) => {
      const c = lin(f.color), base = k * per;
      for (let i = 0; i <= S; i++) for (let j = 0; j < 2; j++) {
        const o = (base + i * 2 + j) * 3;
        const shade = j === 0 ? 0.82 : 1;
        col[o] = c[0] * shade; col[o + 1] = c[1] * shade; col[o + 2] = c[2] * shade;
        nor[o] = -0.34; nor[o + 1] = 0.3; nor[o + 2] = 0.9;
      }
      for (let i = 0; i < S; i++) { const a = base + i * 2; idx.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    });
    const g = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(pos, 3);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.attr);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'venue-flags';
    this.mesh.frustumCulled = false; // vertices move; the set is tiny
    this.update(0);
  }

  get triangles(): number { return this.specs.length * FlagSet.SEG * 2; }

  /** No allocations: safe to call every frame. */
  update(time: number): void {
    const S = FlagSet.SEG, a = this.attr.array as Float32Array, per = (S + 1) * 2;
    const wx = this.windX, wz = this.windZ;
    for (let k = 0; k < this.specs.length; k++) {
      const f = this.specs[k];
      for (let i = 0; i <= S; i++) {
        const t = i / S;
        const wave = Math.sin(time * 5.2 - t * 4.4 + k * 1.7) * f.w * 0.12 * t;
        const sag = t * t * f.h * 0.18 * (1 + 0.3 * Math.sin(time * 1.3 + k));
        const x = f.x + wx * f.w * t - wz * wave, z = f.z + wz * f.w * t + wx * wave;
        const o = (k * per + i * 2) * 3;
        a[o] = x; a[o + 1] = f.y - f.h - sag; a[o + 2] = z;
        a[o + 3] = x; a[o + 4] = f.y - sag; a[o + 5] = z;
      }
    }
    this.attr.needsUpdate = true;
  }

  dispose(): void { this.mesh.geometry.dispose(); }
}

// ---------------------------------------------------------------------------------------------------------
// Materials + model assembly.

export interface VenueBuilders {
  /** Opaque lit geometry (the bulk of the venue). */
  solid: GeomBuilder;
  // Three stacked "paint" layers for coplanar ground work. Each wins the depth test against the previous one
  // (and `decal` against the terrain the venue sits on) through an increasing polygon offset, so layers can
  // lie centimetres apart without z-fighting at a distance: decal < line < mark < sign.
  /** Layer 1: aprons, field surfaces, wall recesses. */
  decal: GeomBuilder;
  /** Layer 2: surfaces painted on layer 1 (track on apron, yard lines on turf). */
  line: GeomBuilder;
  /** Layer 3: thin markings on layer 2 (lane lines, runways). */
  mark: GeomBuilder;
  /** Translucent glass / netting. */
  glass: GeomBuilder;
  /** Textured quads sampling the lettering atlas. */
  sign: GeomBuilder;
  atlas: VenueAtlas;
}

export function makeBuilders(frame: Frame | null, atlasSize = 1024): VenueBuilders {
  const b: VenueBuilders = { solid: new GeomBuilder(), decal: new GeomBuilder(), line: new GeomBuilder(), mark: new GeomBuilder(), glass: new GeomBuilder(), sign: new GeomBuilder(true), atlas: new VenueAtlas(atlasSize) };
  b.solid.frame = b.decal.frame = b.line.frame = b.mark.frame = b.glass.frame = b.sign.frame = frame;
  return b;
}

export interface VenueParts {
  id: string;
  name: string;
  builders: VenueBuilders;
  low: GeomBuilder;
  lodDistance: number;
  solids: LandmarkSolid[];
  surfaceAt?: (x: number, z: number) => number | undefined;
  grapplePoints: [number, number, number][];
  plaque: { pos: [number, number, number]; facing: number };
  replaces: string[];
  flags?: FlagSpec[];
  /** Extra objects (already positioned in zone coordinates) to add to the detailed group. */
  extra?: THREE.Object3D[];
  extraDispose?: () => void;
}

export interface VenueStats { triangles: number; lowTriangles: number; drawCalls: number; }
export type VenueModel = LandmarkModel & { stats: VenueStats };

/** Turn filled builders into a LandmarkModel: at most 7 meshes (every venue here uses <= 6) / materials for the detailed group, 1 for the low LOD. */
export function assembleVenue(p: VenueParts): VenueModel {
  const group = new THREE.Group(); group.name = p.id;
  const lowGroup = new THREE.Group(); lowGroup.name = `${p.id}-low`;
  const disposables: { dispose(): void }[] = [];
  let triangles = 0, drawCalls = 0;
  const b = p.builders;

  const solidMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
  disposables.push(solidMat);
  const add = (gb: GeomBuilder, mat: THREE.Material, name: string, order = 0): THREE.Mesh | null => {
    if (gb.triangles === 0) return null;
    const geo = gb.build();
    disposables.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.name = `${p.id}-${name}`; m.renderOrder = order; m.matrixAutoUpdate = false;
    group.add(m);
    triangles += gb.triangles; drawCalls++;
    return m;
  };
  add(b.solid, solidMat, 'solid');
  if (b.decal.triangles > 0) {
    const decalMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    disposables.push(decalMat);
    add(b.decal, decalMat, 'decal', 1);
  }
  if (b.line.triangles > 0) {
    const lineMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    disposables.push(lineMat);
    add(b.line, lineMat, 'line', 2);
  }
  if (b.mark.triangles > 0) {
    const markMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
    disposables.push(markMat);
    add(b.mark, markMat, 'mark', 3);
  }
  if (b.sign.triangles > 0) {
    const tex = b.atlas.texture();
    if (tex) {
      const signMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.22, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16 });
      disposables.push(signMat, tex);
      add(b.sign, signMat, 'sign', 4);
    }
  }
  if (b.glass.triangles > 0) {
    const glassMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false });
    glassMat.forceSinglePass = true;   // one draw call instead of three.js' back-then-front pair for double-sided transparency
    disposables.push(glassMat);
    add(b.glass, glassMat, 'glass', 5);
  }
  let flagSet: FlagSet | null = null;
  if (p.flags && p.flags.length > 0) {
    flagSet = new FlagSet(p.flags, solidMat);
    disposables.push(flagSet);
    group.add(flagSet.mesh);
    triangles += flagSet.triangles; drawCalls++;
  }
  for (const o of p.extra ?? []) { group.add(o); drawCalls++; }

  const lowMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
  const lowGeo = p.low.build();
  disposables.push(lowMat, lowGeo);
  const lowMesh = new THREE.Mesh(lowGeo, lowMat);
  lowMesh.name = `${p.id}-low-mesh`; lowMesh.matrixAutoUpdate = false;
  lowGroup.add(lowMesh);

  const fs = flagSet;
  let disposed = false;
  const model: VenueModel = {
    id: p.id, name: p.name, group, lowGroup, lodDistance: p.lodDistance,
    solids: p.solids, grapplePoints: p.grapplePoints, plaque: p.plaque, replaces: p.replaces,
    stats: { triangles, lowTriangles: p.low.triangles, drawCalls },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const d of disposables) d.dispose();
      p.extraDispose?.();
      group.removeFromParent(); lowGroup.removeFromParent();
      group.clear(); lowGroup.clear();
    },
  };
  if (p.surfaceAt) model.surfaceAt = p.surfaceAt;
  if (fs) model.update = (_dt: number, time: number): void => { fs.update(time); };
  return model;
}

/** A thin rectangular collision prism between two points (walls, fences). */
export function wallSolid(a: XZ, b: XZ, thickness: number, bottom: number, top: number): LandmarkSolid {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, h = thickness / 2;
  const nx = (-dz / l) * h, nz = (dx / l) * h;
  return { ring: [[a[0] - nx, a[1] - nz], [b[0] - nx, b[1] - nz], [b[0] + nx, b[1] + nz], [a[0] + nx, a[1] + nz]], bottom, top };
}

/** Axis-free rectangular collision prism centred at (x, z) with half extents along the given unit axis. */
export function boxSolid(frame: Frame | null, cu: number, cv: number, su: number, sv: number, bottom: number, top: number, rot = 0): LandmarkSolid {
  const c = Math.cos(rot), s = Math.sin(rot), hu = su / 2, hv = sv / 2;
  const P = (lu: number, lv: number): XZ => {
    const u = cu + lu * c - lv * s, v = cv + lu * s + lv * c;
    return frame ? frame.toZone(u, v) : [u, v];
  };
  return { ring: [P(-hu, -hv), P(hu, -hv), P(hu, hv), P(-hu, hv)], bottom, top };
}

/** Light tower: tapered pole + lamp bank facing (fu, fv). Returns the grapple point at its top (frame coords). */
export function lightTower(sb: GeomBuilder, u: number, v: number, y0: number, height: number, faceU: number, faceV: number, seg: number): V3 {
  const top = y0 + height;
  sb.cyl(u, v, y0, top, 0.55, 0.28, seg, 0x8d9299, false);
  const l = Math.hypot(faceU, faceV) || 1, fu = faceU / l, fv = faceV / l;
  const rot = Math.atan2(fv, fu) + Math.PI / 2; // box long axis perpendicular to the facing direction
  sb.box(u + fu * 0.5, top - 3.4, v + fv * 0.5, 7, 3.4, 0.7, 0x4b5057, rot, true);
  // lamp face: pale emissive-looking panel just in front of the bank
  const c = Math.cos(rot), s = Math.sin(rot);
  const P = (lu: number, y: number): V3 => [u + fu * 0.9 + lu * c, y, v + fv * 0.9 + lu * s];
  sb.quad(P(-3.2, top - 3.1), P(3.2, top - 3.1), P(3.2, top - 0.3), P(-3.2, top - 0.3), 0xfff6d0);
  return [u, top, v];
}
